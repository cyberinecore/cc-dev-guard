# Cyberine DevGuard

![Cyberine DevGuard: the session repository inside a boundary, a write to another repository paused at the edge](assets/banner.png)

A Claude Code plugin that keeps a session inside its own repository. When Claude is about to write a file in a different git repository that the session was not given, through Write, Edit, NotebookEdit, an obvious Bash write or a filesystem MCP tool, Cyberine DevGuard stops and asks you first. Writes inside the session's repository and its worktrees, its allowed directories (`--add-dir`, `/add-dir`, `permissions.additionalDirectories`), paths the other repository gitignores, non-git directories, and Claude Code's own memory and plan folders pass without a prompt.

It also keeps git worktrees where you can find them. `/cyberine-devguard:worktrees` reports the stray, prunable and merged worktrees you already have, and the optional companion plugin `cyberine-worktree` routes every worktree Claude Code creates to `<main repository>/.claude/worktrees/<name>`.

It also guards the machine you are working on. A `pkill node` or `pkill -f cat` that would stop other projects' servers, your editor, your apps and Claude Code itself is denied, and so are `killall Dock`, `kill -1` and `shutdown`. A tmux command on a session the agent did not create, a change to macOS system settings, `/etc/hosts`, launch agents or cron, a change to a physical phone, and an `rsync --delete` to a remote are held first (see [The running machine](#the-running-machine)).

It exists because an agent that `cd`s into a neighbouring checkout, follows a symlink, or resolves `../other-repo/file` can edit a project nobody asked it to touch, and the permission prompt does not say "this is a different repository".

## Install

In Claude Code:

```
/plugin marketplace add cyberinecore/cc-dev-guard
/plugin install cyberine-devguard@cyberine-devguard
```

From a shell:

```bash
claude plugin marketplace add cyberinecore/cc-dev-guard
claude plugin install cyberine-devguard@cyberine-devguard
```

One line, both plugins (the second is optional, see [Worktrees](#worktrees)):

```bash
claude plugin marketplace add cyberinecore/cc-dev-guard && claude plugin install cyberine-devguard@cyberine-devguard && claude plugin install cyberine-worktree@cyberine-devguard
```

Install from this GitHub marketplace to get current versions. The Anthropic plugin directory still lists 0.11.0, because it accepts plugins with command hooks only from Verified organizations.

Cyberine DevGuard needs Claude Code 2.1.219 or later and Node.js 18 or later on the `PATH` that Claude Code runs hooks with. It has no dependencies and installs nothing. Older Claude Code lacks what the plugin relies on: exec-form hooks (2.1.139) and the `DirectoryAdded` hook event (2.1.219); on such a version the guard does not run.

## What happens on a write

For every Write, Edit and NotebookEdit, for each obvious write in a Bash command, and for the write tools of the reference filesystem MCP server, the hook resolves the target path (following symlinks in the part that exists) and compares the target's git repository with the session's.

- The session's repository is the one Claude Code was started in (`CLAUDE_PROJECT_DIR`). A later `cd` does not move it; a `--worktree` session counts its main checkout as the same repository. Every worktree of one repository is one scope unless you turn on `isolate_worktrees`.
- The hook never answers `allow` and never approves a tool call: it either stays silent, so Claude Code's normal permission rules decide, or it answers `ask` (`deny` in `deny-once` mode and under `bypassPermissions`, where a retry you asked for passes; see below).
- Passes without a word: the same repository (worktrees included), a directory that is not inside any git repository, a path the other repository ignores (`allow_ignored`, default on), an allowed directory of the session, and Claude Code's own folders (`~/.claude/projects/*/memory/`, `~/.claude/plans/`, an `autoMemoryDirectory` from user settings or from a gitignored `.claude/settings.local.json`, the session scratchpad and a background job's `tmp/`).
- Everything else is a crossing. What happens then depends on the mode. The reason names the fix: `/add-dir <directory>` for this session, or the `extra_allowed_dirs` option for every session.
- Always asked about, even inside the session's repository: `.claude/cyberine-devguard.json`, Claude Code settings files (`.claude/settings.json`, `.claude/settings.local.json`, `~/.claude/settings.json`), session transcripts, Cyberine DevGuard's own data directory, and paths a repository protects with `protect`. Each of these can widen what the session may write.
- A session started outside any git repository is not guarded.

The allowed directories come from three places, read fresh on every crossing: `permissions.additionalDirectories` in the managed, user, project and local settings files; directories added with `/add-dir`, which Cyberine DevGuard records through Claude Code's `DirectoryAdded` hook event for that session only; and the `--add-dir` arguments of the running `claude` process (read from `/proc` on Linux and `ps` on macOS; relative ones are resolved against the directory Claude Code was started in). Cyberine DevGuard never opens the session transcript unless you turn on `read_transcript`: then it reads only the environment snapshot Claude Code writes there, backwards in fixed chunks and at most 256 MiB, which also reflects directories removed during the session, and falls back to the three sources when the snapshot cannot be read.

## Modes

Set with the `mode` option (`/config`, or the plugin's configuration dialog).

| mode | a crossing |
|---|---|
| `ask` (default) | Claude Code asks you, with the target, both repositories and the allowed directories in the prompt. In a headless run (`claude -p`) nobody can answer, so the write does not run and Claude is told why. |
| `deny-once` | Denied the first time per session and repository, with a message telling Claude to retry only if you named the target; a retry within 10 minutes passes. This is how the original hook behaved. |
| `warn` | Never blocks; shows a notice. |
| `off` | Does nothing. |

Under `bypassPermissions` no prompt reaches you, and Claude Code lets an `ask` through for paths it treats as sensitive (folders such as `.claude/`, `.git/`, `.vscode/`, `.idea/`, `.husky/`, and files such as `.bashrc`, `.gitmodules`, `.mcp.json`; measured on 2.1.283 and 2.1.287), so Cyberine DevGuard never answers `ask` there. A write to another repository is handled like `deny-once`: the first one per session and repository is denied with a note telling Claude to retry only if you named that target in this turn, and a retry within 10 minutes passes. So you can still say in chat "write the fix into ../other-repo" and Claude can do it. Turn on `bypass_strict` to deny every such write instead, as before 0.5.0. A write to a Claude Code settings file passes when the prompt you typed in that turn names the file or a key the change sets ("change CLAUDE_CODE_SUBAGENT_MODEL to sonnet"); a message from another Claude session or a background subagent's result does not count as your prompt (D57). Otherwise it is denied once, so a change you agreed to with a bare "ok" goes through on Claude's retry; `profile` `strict` or `bypass_strict` keep it denied (see [Profiles](#profiles)). Writes to Cyberine DevGuard's own configuration, transcripts and `protect` paths, a misplaced `git worktree add`, and data-destroying commands stay denied on every retry; the reason tells Claude to hand the change to you as a `!` command. To allow a directory for the whole session, add it with `/add-dir`. See `docs/LIVE-MATRIX.md` for every measured row.

## Configuration

Plugin options, yours only (stored in your user settings by Claude Code):

| option | default | meaning |
|---|---|---|
| `profile` | `assist` | `assist` or `strict`; see [Profiles](#profiles) |
| `mode` | `ask` | `ask`, `deny-once`, `warn` or `off`; covers writes to another repository only |
| `extra_allowed_dirs` | none | absolute directories every session may write to |
| `hub_repos` | none | absolute paths of repositories whose own git submodules count as part of them (both the absorbed and the old in-tree `.git` layouts); a hub can instead carry `"env": {"CYBERINE_DEVGUARD_HUB_SUBMODULES": "true"}` in its own gitignored, untracked `.claude/settings.local.json` (D59) |
| `regenerable_paths` | none | absolute paths inside a repository whose ignored files can be made again (build output, logs), for example `/path/to/repo/packages/*/dist-types` (`*` matches within one folder name), or relative ones in the repository's own `.claude/settings.local.json` (see below); ignored files at or below one do not count as lost work when a worktree of that repository is removed with `git worktree remove`, and a recursive `rm` (or `find ... -delete`) of an absolute path at or below one passes when git reports it ignored and tracks nothing inside it |
| `allow_ignored` | `true` | let writes to paths the other repository gitignores pass |
| `allow_ignored_nested_repos` | `true` | let writes into a git repository nested inside the session repository under a path the session repository gitignores pass (an agent's scratch repository in `.local/tmp/`); off: ask like any other repository |
| `log_level` | `stops` | `off`, `stops` or `all`. `stops`: append each `danger_guard`, `live_guard` or internal-error stop (time, session id, tool, guard, verdict, the reason shown to Claude with secret-looking values masked and `$HOME` shortened to `~`, the repository and the declaration the reason names; the command itself is not stored) to `decisions.jsonl` in the plugin data directory, and each denied write into another repository without its paths (tool, verdict, whether it was a deny-once, and whether the user's own prompt of that turn named the target, from the hashed prompt words kept under bypassPermissions). `all`: also every write into another repository, passed ones included, with its path. Lines older than 30 days are dropped and the file stays under 2 MiB; nothing is sent anywhere. `/cyberine-devguard:denials` summarises it by repository and kind |
| `log_decisions` | unset | the switch from before 0.22.1, kept so a value you set still holds: `true` means `log_level` `all`, `false` means `off`; `log_level` wins when both are set |
| `bash_guard` | `true` | read each Bash command for obvious writes (see [Bash and MCP writes](#bash-and-mcp-writes)) and treat each target like a file-tool write |
| `isolate_worktrees` | `false` | ask before a session started in a linked worktree writes into the main checkout or another worktree of the same repository (file tools, Bash writes, MCP writes) |
| `worktree_guard` | `true` | under `profile` `strict`, ask before a Bash `git worktree add` whose path lies outside the repository's `.claude/worktrees/`; the default profile lets it through |
| `danger_guard` | `true` | stop Bash commands that destroy data: under `profile` `assist` only when the loss is visible, under `strict` by pattern (see [Data-destroying commands](#data-destroying-commands)) |
| `live_guard` | `true` | deny process kills and power commands that reach far beyond the session, and hold commands that change the user's running machine (see [The running machine](#the-running-machine)) |
| `live_guard_desktop` | `false` | with `live_guard`, also ask before `pbcopy`, `say`, `afplay`, `cliclick`, `open` without `-g`, and AppleScript keystrokes, dialogs, volume, clipboard or `activate` |
| `relaunch_limit` | `10` | with `live_guard`, ask before this session launches or brings the same app to the front more than this many times within 60 minutes (denied under `bypassPermissions`); `0` turns it off |
| `relaunch_exempt_apps` | none | with `live_guard`, app names or bundle ids that `relaunch_limit` does not count (`Safari`, `com.apple.Safari`; compared without case against the name given to `open -a`, the `.app` folder name, or the bundle id given to `open -b` or AppleScript, so list each spelling you use); a repository file or `settings.json` env block that lists it is ignored with a warning |
| `allow_commands` | none | exact commands that `danger_guard` and `live_guard` let through in every permission mode, for example `rsync -a --delete ./out/ backup:/srv/out/` (see [Allowed commands](#allowed-commands)); `/config` only |
| `session_hint` | `true` | at session start, hand Claude two or three sentences on what the guards stop and what "On hold" means; off, or with both guards off, nothing is added |
| `protected_branches` | `main`, `master`, `production`, `prod`, `development`, `develop`, `dev`, `release`, `staging` | branches a force-push to is denied |
| `deny_aws_s3_deletes` | `true` | also deny `aws s3 rm`/`rb` and `aws s3api delete-*` |
| `bypass_strict` | `false` | under `bypassPermissions`, deny every write to another repository instead of letting a retry through |
| `allow_danger_env` | none | name of a second variable that lifts `danger_guard` when set to `1`, besides `CY_ALLOW_DANGER` |
| `read_transcript` | `false` | take the allowed directories from the environment snapshot in the session transcript instead of settings, `/add-dir` and `--add-dir`, and allow the directory a `/cd` moved the session to; the only setting that makes Cyberine DevGuard open the transcript |

A repository can add `.claude/cyberine-devguard.json`, which may only make the guard stricter:

```json
{
  "mode": "ask",
  "allowIgnored": false,
  "protect": ["infra/prod", "migrations"]
}
```

- `mode` can only be raised (`off` < `warn` < `deny-once` < `ask`), never set to `off`.
- `allowIgnored` and `allowIgnoredNestedRepos` can only be turned off.
- `worktreeGuard`, `bashGuard`, `isolateWorktrees`, `dangerGuard`, `denyAwsS3Deletes`, `bypassStrict`, `liveGuard` and `liveGuardDesktop` can only be turned on.
- `relaunchLimit` can only be lowered, to a whole number of at least 1.
- `protectedBranches` adds branch names to the user's list; it cannot remove one.
- `protect` lists paths relative to the repository; writes under them ask.
- Anything that would widen scope (`extraAllowedDirs`, `hubRepos`, `allowDangerEnv`, `allowCommands`, `relaunchExemptApps`, unknown keys) is ignored with a warning shown in Cyberine DevGuard's next prompt and in `/cyberine-devguard:status`. The same tighten-only rule applies to Cyberine DevGuard options that a repository sets through the `env` block of its `.claude/settings.json`, and of a `.claude/settings.local.json` that git tracks or does not ignore.

A `.claude/settings.local.json` that git ignores and has never tracked is your own file, not the repository's: a clone cannot ship it. Every option above except `allow_danger_env` and `allow_commands` can be set there for that one repository, as `"env": {"CYBERINE_DEVGUARD_<OPTION IN CAPITALS>": "<value>"}`, and it wins over the value from `/config`. Lists are comma-separated, and `regenerable_paths` entries may be relative to the repository:

```json
{ "env": { "CYBERINE_DEVGUARD_REGENERABLE_PATHS": "packages/*/dist-types,site/.source" } }
```

The `CYBERINE_DEVGUARD_` names are read from this file only, so no other plugin sees them as its own option. The `CLAUDE_PLUGIN_OPTION_` spelling and the earlier option name `output_paths` (0.19.0 and 0.19.1) still work.

The file is read from the folder the session started in. A session started inside a linked git worktree also reads the main checkout's `.claude/settings.local.json` (the main checkout comes from git), under the same test applied to that file in the main checkout; an option set in both files takes the worktree's own value, `regenerable_paths` entries in the main checkout's file are relative to the main checkout, and the hub grant below is still read only from the session's own folder. `/cyberine-devguard:status` lists the options taken from it. Writing a Cyberine DevGuard option into any settings file asks you first; under `bypassPermissions` it passes only when your prompt names the file or the key, or you pick an option that names it. The hub grant `CYBERINE_DEVGUARD_HUB_SUBMODULES` lives in the same file (D59).

## Bash and MCP writes

Write, Edit and NotebookEdit are not the only way an agent writes. With `bash_guard` on (the default), the hook also reads each Bash command for obvious write shapes and judges every target exactly like a file-tool write, with the same allowances and the same answers:

- `>`, `>>`, `&>` and `>|` redirects (not `2>&1`-style descriptor copies, not `/dev/*`), `tee`, `sed -i`, `dd of=`;
- destinations of `cp`, `mv`, `install`, `ln` and `rsync` (the last operand, or `-t`), skipping remote `host:path` targets;
- `touch`, `mkdir`, `rm`, `rmdir` and `truncate` operands;
- `git` commands that change a repository (`add`, `commit`, `checkout`, `reset`, `merge`, `rebase`, `stash` and similar) run with `-C <dir>` or after a `cd` in the same command.

The parser follows quotes, `cd` within the command, subshells and heredocs (a heredoc body is data, not commands). A target built from a variable or command substitution is skipped rather than asked about, to keep the prompt for real crossings. This is best effort: a script, an alias, `sh -c`, `eval`, or a program that writes files on its own are not seen. A process started through Bash, such as another coding tool or a build script, writes wherever it likes.

Commands of the PowerShell tool go through the same guards, options and answers. A small reader finds the clear cases and hands their Bash equivalent to the existing checks: `Set-Content`, `Add-Content`, `Clear-Content`, `Out-File`, `Tee-Object`, `New-Item`, `Copy-Item`, `Move-Item`, `Rename-Item`, `Remove-Item` and `>`/`>>` are judged as writes, `Remove-Item -Recurse` as `rm -rf`, `Get-ChildItem -Recurse ... | Remove-Item` as `find ... -delete`, `Stop-Process -Name` and `taskkill /IM` as `killall`, and programs such as `git`, `docker` or `psql` as the same command in Bash. The loss check of `assist` reads Bash only, so PowerShell commands, and Windows, keep the pattern lists of `strict` with uncertain matches held once. What it reads and misses is in [Limits](#limits).

Write tools of the reference filesystem MCP server (`@modelcontextprotocol/server-filesystem`) are judged too: `write_file`, `edit_file` (not with `dryRun`), `create_directory`, and `move_file` (both the source and the destination). A tool is matched by its name and by that server's documented input schema, so a different server's tool with the same name but other arguments is left alone. Other MCP servers are not seen.

## Profiles

`profile` decides what the guards do with a command that only looks dangerous. `assist` (the default) looks at the disk and at git, and stops a command only when it can see what would be lost; ordinary cleanup passes without a word. `strict` stops by pattern, as versions up to 0.26 did, whether or not anything would be lost.

| | default, acceptEdits, plan | auto | bypassPermissions |
|---|---|---|---|
| `assist` (default): the guard sees work or data that would be lost | deny | deny | deny |
| `assist`: old data the guard cannot judge ("On hold") | ask | nothing: Claude Code's auto-mode classifier decides | denied once; the same command run again in the same directory within 10 minutes passes, and Claude is told it need not ask you |
| `assist`: a write to another repository, a `live_guard` hold | ask | nothing: the classifier decides | deny-once |
| `assist`: a write to a Claude Code settings file | ask | ask | passes when the prompt you typed in this turn names the file (`settings.json`) or a key the change sets; otherwise denied once, and the identical change retried within 10 minutes passes |
| `strict`: every pattern below | deny or ask | deny or ask | denied; settings files on every try |

In auto mode a hook `ask` is not handed to the classifier: Claude Code asks you directly, so `assist` emits nothing there and lets the classifier judge. Writes to settings files, `cyberine-devguard` configuration, transcripts, the folders Claude Code loads plugins and mods from (`~/.claude/dev-mods/` and `~/.claude/plugins/`, D58) and `protect` paths still ask in every profile, and are denied under bypassPermissions. A repository's `.claude/cyberine-devguard.json` may set `"profile": "strict"`, never `assist`.

## Data-destroying commands

With `danger_guard` on (the default), `assist` judges a Bash command by what it would really remove.

Denied in every permission mode, `bypassPermissions` included:

- a recursive delete of `/`, a system folder, a home folder or one of its main folders (`~/Documents`, `~/.ssh`, `~/.config`), a whole volume, a `.git` folder, the session's repository or a folder that holds it, a folder outside the session's repository that holds a git repository, and `.env*`, `.local`, `.claude` or `.claude/settings.local.json` themselves, by `rm` or by an unfiltered `find ... -delete`;
- `git reset --hard`, `git checkout -- .`, `git restore .` and `git clean -f` when git shows uncommitted work they would throw away (a clean repository passes, and so does a `git stash` in front), `git stash clear`, and `git worktree remove --force` or `rm -rf` of a worktree that holds uncommitted work;
- a force-push to a branch in `protected_branches` or with no branch named, and `git branch -D` of a protected branch;
- `DROP`, `TRUNCATE`, `DELETE` without `WHERE`, the database CLIs and ORM resets listed below (a SQLite file in a temp folder passes), `terraform destroy`, `kubectl delete` of a namespace or volume, `docker volume prune -a`, `docker system prune --volumes`, block devices, and `aws s3` deletes.

Held once, because the guard sees old data but not whether it still matters: a recursive delete outside the session's repository, or inside `.local/`, of files older than a day; a filtered `find ... -delete` in a main home folder; a worktree with a `.env*` file, a database or key file, a `.local/` folder, a nested repository or commits only its detached HEAD holds; `docker compose down -v`, `docker volume rm` and `docker rm -v`; and a delete on another host or in a container.

Everything else passes. That includes deletes inside the session's own repository, anything created within the last 24 hours, caches, a path that does not exist, a path the guard cannot read (a variable, `xargs`), `git branch -D` of any other branch (git prints the commit, so `git branch <name> <commit>` brings it back), and `docker system prune` without `--volumes`. The price is that a wrong variable in an `rm -rf` is not caught. Set `profile` to `strict` if you want that stop back.

### Patterns under `strict`

Under `strict` each of these is denied by its pattern, and the reason tells Claude to hand the exact command to you instead of rephrasing it. The way commands are read, described after the list, is the same in both profiles.

- recursive `rm` (`-r`, `-R`, `--recursive`; also `\rm`, `/bin/rm` and any other path to `rm`) of `/`, `~`, `.`, `..`, `*`, a `../` path, a target held in a shell variable (a variable assigned a literal path or `$(mktemp ...)` earlier in the same command is judged by that value when only `;` or `&&` join the assignment and the `rm`; a `mktemp` result counts as a temp folder; `${D:?}` and `${D:?message}` resolve like `$D`, and are the form to use, because Claude Code's own prompt asks before an unguarded `"$D"/*`), a `.git` directory anywhere, or any absolute or `~` path, except temp folders (`/tmp`, `/var/tmp`, the macOS `/var/folders/.../T/` folders, `$TMPDIR`, `$CLAUDE_JOB_DIR`, `~/.claude/jobs/`), paths inside a `.claude/worktrees/<name>/` folder, regenerable folders (`node_modules`, `dist`, `build`, `.build`, `.next`, `coverage`, `.venv` and similar), the package-manager and Xcode caches under `$HOME` (`Library/Developer/Xcode/DerivedData`, `.npm/_npx`, `.npm/_cacache`, `.bun/install/cache`, `Library/Caches/{pip,go-build,Homebrew,Yarn,ms-playwright}`, `.cache/puppeteer`) and any folder that carries a valid `CACHEDIR.TAG`, the cache marker cargo, SwiftPM, uv, tox, nox, ruff, pytest and mypy write (checked on the real path; never `$HOME`, `/` or inside `.git`), a path at or below one you declared in `regenerable_paths` when git reports it ignored, git tracks nothing inside it, its real path stays inside that repository and no nested repository sits inside it (any git error keeps the deny), plus any path below the nearest such folder inside the session repository or `$HOME` (`target/debug/bundle/...`, `<repo>/tmp/exp1`), never past a repository root; a regenerable name does not count for a folder directly in `$HOME`, inside `.git`, or at a repository root; an absolute path with a `..` segment gets none of these allowances. Targets are read with shell quoting (`"/a/dist precious"` is one path; an unterminated quote denies) and `.`/`..` are resolved first, so a relative target that resolves to `.` or above (`./src/..`, `a/../..`, `./*`) is denied. A variable set to a literal earlier in the same command (`S=$HOME/.claude/jobs/x/tmp && rm -rf $S`) is resolved and judged by its value; a substitution, a reassignment, a pipe, `||`, `&` or a subshell keeps the deny;
- writing a file named `CACHEDIR.TAG` (Write, Edit, NotebookEdit, filesystem MCP writes, or a Bash redirect into one, `cp`, `mv`, `ln`, `tee`, `touch` and similar naming one; `2>&1` or `2>/dev/null` after a command that only reads a tag passes), because a tag unlocks the delete above;
- `find <root> ... -delete` and `find <root> ... -exec rm` or `-exec unlink` (`-execdir` too), where the root is judged like a recursive `rm` target (a relative root such as `.` or `src` passes, `/`, `~`, a variable or an absolute path outside the temp and regenerable folders is denied); the same per-file delete written as a loop (`find <root> ... | while read f; do rm "$f"; done`, `for f in $(find <root> ...); do rm "$f"; done`, `while read ...; done < <(find <root> ...)`), as `find <root> ... | xargs rm` or as `rm $(find <root> ...)` gets the verdict of its root; recursive `rm` fed by `xargs`, because its targets come from stdin;
- `git reset --hard`, `git checkout -- .`, `git restore .`, `git clean -f`, `git stash clear`, and `git branch -D` (or `-d` with `--force`) of a branch in `protected_branches`;
- a force-push (`--force`, `-f`, `+branch`) to a branch in `protected_branches`, or with no branch named; `--force-with-lease` to an unprotected branch passes;
- `terraform destroy`, `kubectl delete` of a namespace, `pv`, `pvc`, a statefulset or `--all`, `docker system prune`, `docker volume rm`/`prune`, `docker compose down -v`, `docker rm -v`/`--volumes`;
- `DROP DATABASE`/`SCHEMA`/`TABLE` wherever they appear in the command, `TRUNCATE` written as a statement (`TRUNCATE TABLE x`, `truncate users;`, `psql -c 'truncate users'`; the word in prose such as "writes truncate in place" passes), and `DELETE FROM <table>` with no `WHERE` in the same statement (a `DELETE ... WHERE ...` passes, also when the `WHERE` sits on the next line of a heredoc);
- database CLIs: `dropdb`, `mysqladmin drop`, `redis-cli FLUSHALL`/`FLUSHDB`, and `dropDatabase()`, `.drop()`, `deleteMany({})` or `remove({})` handed to `mongo`/`mongosh`;
- ORM resets: `prisma migrate reset`, `prisma db push --force-reset`, `rails`/`rake db:drop`, `db:reset`, `db:schema:load`, `artisan migrate:fresh`, `artisan db:wipe`, `sequelize db:drop`, `typeorm schema:drop`;
- managed databases: `wrangler d1 delete`, `aws rds delete-db-instance`/`delete-db-cluster`, `aws dynamodb delete-table`, `az sql db delete`, `az cosmosdb ... delete`, `gcloud sql instances`/`databases delete`;
- block devices: `dd` with `of=/dev/<device>` (not `/dev/null`, `/dev/stdout` or a tty), `mkfs`, `mkfs.*` and `wipefs`;
- with `deny_aws_s3_deletes` (default on), `aws s3 rm`/`rb` and `aws s3api delete-bucket`/`delete-object`/`delete-objects`.

`echo` or `printf` text is read as a command when it is piped into anything but a known reader of stdin as data (`cat`, `grep`, `tee`, `wc`, `jq`, `gh`, `curl`, `git commit -F -` and similar): `printf 'drop table x' | wc -c` passes, while the same text piped into `psql`, `sh`, `bash -c`, `ssh`, `xargs` or `python3 -` is denied, and so is a chain whose last receiver is not a reader. Destructive text held in a plain `NAME="..."` assignment of the same command is data until the variable is used: `SEED="...DROP DATABASE..."; printf '%s' "$SEED" | tee seed.sql` passes, while `psql -c "$SEED"`, `bash -c "$SEED"`, `export SEED` or `${SEED:-x}` are judged with the text expanded or denied. A `python3 -` heredoc with a quoted delimiter is data when its body imports only a short list of standard modules and names no process, exec, delete or reflection call, so a script that writes a file holding `rm -rf` text passes; every other interpreter heredoc is still read. A `cat` or `tee` heredoc piped into readers only is data too.

The text of a command substitution (`$(...)`, backticks, `<(...)` and `>(...)` outside single quotes) is judged as a command of its own, because the shell runs it before the command around it, so `echo "$(rm -rf /abs)"` and `X=$(pkill -f node)` are caught even inside a `git commit -m` message. A variable that stands in command position is expanded from a literal assignment in the same command (`P="rm -rf"; $P /abs`). `printf` text piped into a non-reader is judged with its `%s` arguments filled in. `rm` right after a quote or `(`, Python's `shutil.rmtree('/abs')` (a non-literal argument asks) and `find ... -exec sh -c 'rm ...'` are judged like their shell forms. live_guard reads `echo` or `printf` text piped into a non-reader and command substitutions the same way. A `cd` earlier in the command moves the folder a relative recursive delete is judged from: inside the repository it keeps its relative verdict, outside it is judged as the absolute path, and a `cd` to a folder the guard cannot resolve asks.

The same checks run on the quoted text handed to `ssh`, `bash -c`, `sh -c`, `eval`, `xargs`, `sudo`, `env`, `timeout`, `docker exec`, `kubectl exec` and `*.sh` wrappers, three levels deep. Text-only commands (`echo`, `grep`, `git log`, `git commit -m` messages and similar), quoted arguments of `git`, `gh`, `glab`, `jira`, `linear`, `curl` and `cyberine`, and comment lines are not read, so mentioning a command does not trigger it. A denial says when it matched inside a heredoc body fed to an interpreter or inside a quoted string handed to a wrapper.

Under `strict`, some deletions are asked about instead, because they are often what you want but can lose work (under `bypassPermissions`, where no prompt reaches you, they are denied):

- `git worktree remove --force` (or `-f`) of any path, and a recursive `rm` of a `.claude/worktrees/<name>` folder or of `.claude/worktrees` itself; the reason points Claude at ExitWorktree, `claude rm <id>` or a plain `git worktree remove`, which refuses a worktree with uncommitted work;
- a plain `git worktree remove <path>` when that worktree holds ignored files (`.env`, `.local/`; build and cache folders such as `node_modules/`, paths you declared in `regenerable_paths`, and files identical to the one at the same path in the main checkout do not count) or commits that only its detached HEAD holds, and `git branch -D <branch>` (or `-d --force`) when the branch has commits that no remote has, counting a commit as on a remote when a remote branch holds a commit with the same patch (a cherry-pick; a squash merge is not recognised, so a squash-merged branch still asks). The guard asks git through the same shell-free calls it uses everywhere; if git fails or times out, it asks. A path built from a variable, substitution or glob (`.claude/worktrees/$name` in a loop) is checked against every linked worktree it can name, and passes when none of them would lose anything. Under `bypassPermissions`, where the ask becomes a deny, the removal passes when your prompt of that turn names the worktree (its folder name, when at least 8 characters long, or its path), or you pick an `AskUserQuestion` option whose label names it; `profile` `strict` and `bypass_strict` turn that off. These checks are skipped for a command inside a quoted string handed to `bash -c` or `ssh`.

To run such a command, run it yourself, or start the session with `CY_ALLOW_DANGER=1` in its environment (or the variable you named in `allow_danger_env`). A value set through the `env` block of a repository's `.claude/settings.json` or `.claude/settings.local.json` is ignored, so a cloned repository cannot lift the guard. A repository file can turn the guard on and add protected branches, never turn it off. Your own ignored, untracked `.claude/settings.local.json` can set `danger_guard` like any other option, but never the escape variable.

This is a pattern check on the command text, not a sandbox: a script file, an alias, or a program that deletes on its own is not seen. SQL read from a file (`mysql app < dump.sql`, `psql -f reset.sql`) and a delete written as code in `python -c` or `node -e` are not seen either (see [Limits](#limits)). It and the deny list of `live_guard` (see [The running machine](#the-running-machine)) are the parts of Cyberine DevGuard that deny outright, because `bypassPermissions` skips every prompt and settings `deny` rules are the only other gate.

## The running machine

With `live_guard` on (the default), Cyberine DevGuard also reads each Bash command for things that disrupt the machine you are using rather than destroy data: the agent works in one repository, but a process kill, a tmux command or a system setting reaches everything else you have open. The reported cases behind it: `pkill -f "cat"` closed every macOS app (its pattern matches `/Applications` paths; on the author's Mac it matched 214 processes), an unscoped `pkill` stopped a sibling project's dev server, `pkill node` stopped Claude Code and VS Code, and a session relaunched the user's app about 80 times in 45 minutes and moved the user's tmux client to another session.

Denied in every permission mode, like `danger_guard`, because they are always wrong for an agent:

- `pkill` or `killall` (also `pgrep` inside `kill $(...)`) of a common process name (`node`, `python`, `bun`, `cat`, `bash`, `git`, `claude`, `code`, `Google Chrome`, `Safari`, `Slack`, terminal apps, `tmux`, `docker` and similar), of a pattern of three characters or fewer, or of a bare wildcard; `pkill -f` matches the whole command line, so `pkill -f cat` reaches every path that contains `cat`;
- `pkill`/`killall` with a user or group and no name, `kill -1`, `kill 0`;
- `killall` of a macOS system process (`Dock`, `Finder`, `SystemUIServer`, `WindowServer`, `cfprefsd`, `loginwindow`, `ControlCenter`, `NotificationCenter`, `launchd`);
- `shutdown`, `reboot`, `halt`, `poweroff`, `systemctl poweroff`/`reboot`/`suspend`, `launchctl reboot`, and AppleScript that shuts down, restarts or logs out.

Held (asked about; under `bypassPermissions`: denied once, and a retry within 10 minutes passes; `bypass_strict` keeps it denied). The lines marked `strict` pass under `assist`:

- `strict`: other kills by name or pattern (`pkill -f "vite --port 4173"`, `killall MyApp`), kills by port or computed ids (`kill $(lsof -ti:3000)`, `lsof -ti:3000 | xargs kill`, `fuser -k`, `kill-port`), and process-group kills (`kill -- -<pgid>`). A kill by PID (`kill 4242`, `kill $SERVER_PID`, `kill "$(cat dev.pid)"`) passes;
- tmux on your server: `switch-client`, `attach` (not `-r`), `kill-server`, `detach-client`, `lock-*`, `kill-session -a`, and every command that types into, rearranges or closes a session (`send-keys`, `kill-session`, `kill-window`, `select-window`, `rename-session` and the rest) unless its target is a session this Claude Code session created with `tmux new-session -s <name>`, or it runs on its own server (`tmux -L <name>` or `-S <path>`). Session names are remembered per session in the plugin data directory, and a name held in a variable is followed when the same command assigns it;
- macOS settings: `defaults write`/`delete`/`import` to `com.apple.*` or the global domain, `networksetup -set*`, `scutil --set`, `pmset` (other than `-g`), `systemsetup -set*`, `tailscale down`/`up`/`logout`/`set`, `wg-quick`, `pfctl`, `ifconfig ... down`, `route add`/`delete`; writes to `/etc/hosts`;
- jobs that outlive the session: `launchctl load`/`bootstrap`/`bootout`/`enable` and similar (`start`, `stop`, `kill` and `kickstart` only under `strict`), `crontab` other than `-l`, `brew services start`/`stop`/`restart` (`strict`), `sfltool` (except the read-only `sfltool dumpbtm`), AppleScript `make login item`, and a write into a `LaunchAgents` or `LaunchDaemons` folder or a cron table (Bash, Write, Edit and filesystem MCP writes);
- physical devices: `adb install`/`uninstall`/`reboot`/`root`, `adb shell am force-stop`/`pm clear`, `xcrun devicectl` with `uninstall` or `--terminate-existing`, `ios-deploy --uninstall`. An emulator (`adb -e`, `-s emulator-*`) and `xcrun simctl` pass;
- `rsync --delete` (or `--remove-source-files`) to a remote `host:path` without `-n`/`--dry-run`; `systemctl stop`/`restart`/`disable` and similar (`strict`);
- `strict`: AppleScript that quits an app;
- an app launched or brought to the front (`open -a`, a `.app` path, AppleScript `activate`) more than `relaunch_limit` times in 60 minutes by one session. Under `bypassPermissions` this one is denied on every try, since the retries are the problem. Apps listed in `relaunch_exempt_apps` are not counted (the `open` focus ask of `live_guard_desktop` still applies to them).

With `live_guard_desktop` on, it also asks before `pbcopy`, `say`, `afplay`, `cliclick`, `terminal-notifier`, `open` without `-g`, and AppleScript that sends keystrokes or clicks, shows a dialog or notification, changes the volume or the clipboard, or calls `activate`.

The same wrappers are followed as for `danger_guard` (`sudo`, `env`, `nohup`, `timeout`, `bash -c`, `ssh <host> '...'`, `eval`, `xargs`), and text-only commands and `git commit -m` messages pass. `CY_ALLOW_DANGER=1` (or your `allow_danger_env` variable) lifts it, and `live_guard` set to `false` turns it off. Like `danger_guard`, it reads command text only: a script, a build tool or an app that kills or relaunches on its own is not seen, and an app relaunched by a dev server's file watcher is not counted.

## Allowed commands

`allow_commands` lists commands that `danger_guard` and `live_guard` let through in every permission mode, `bypassPermissions` included, for the one command you run all the time and the guard always stops, such as `rsync -a --delete ./out/ backup:/srv/out/`. Set it in `/config`, one entry per item.

- An entry is matched exactly, after trimming. An entry that ends in one `*` matches any command that starts with the text before it (`rsync -a --delete ./out/ backup:/srv/out/*`); there is no regex, and a `*` anywhere else makes the entry invalid. The part after the prefix must not hold `$(`, a backtick, `<` or `>` (a `2>&1` copy is fine).
- A command is split on `&&`, `||`, `;`, `|`, `&` and new lines outside quotes, and it passes only when every part matches an entry. A listed `rsync` chained with an unlisted `rm -rf` asks or is denied as before. An entry that chains commands is ignored with a warning.
- Only these two guards are lifted. The write guard for other repositories (`mode`, `bash_guard`) and the worktree guard still judge the same command.
- It is yours only: `/config` is the one place that sets it. A repository's `.claude/cyberine-devguard.json`, the `env` block of its `.claude/settings.json`, and even your own ignored `.claude/settings.local.json` (like `allow_danger_env`, an escape hatch belongs to the user's own settings, not a file in the repository) are ignored with a warning shown in the next prompt and in `/cyberine-devguard:status`. Writing the option into any settings file asks first, and under `bypassPermissions` is denied unless your prompt or a picked option names it.
- An entry cannot contain a comma, because the list is comma-separated.

## Worktrees

Agents tend to create extra git worktrees in scratch folders. When the folder goes, the worktree record stays, and a repository collects dozens of entries that point at nothing. Cyberine DevGuard handles this in three parts; nothing is banned, and nothing is ever deleted for you.

- **Bash guard** (in `cyberine-devguard`, option `worktree_guard`, only under `profile` `strict` since 0.27.0). Before a Bash command runs `git worktree add`, the hook reads the target path, following `git -C <dir>`, an earlier `cd` in the same command, and `~`. A path directly under the repository's main `.claude/worktrees/` passes. A path anywhere else asks, and so does one nested inside an existing worktree there, or one built from a variable. The ask points the agent at the Agent tool's `isolation: "worktree"` or `EnterWorktree`, or tells it to stay in the checkout and use a scratch directory. It becomes a deny under bypassPermissions. This is a guardrail, not a boundary: it reads the command text, so a script, an alias, `sh -c` or `eval` can hide the call. The Bash matcher costs about 13 ms per call over a bare node start when the command has no write shape, and about 47 ms when it writes, for the git lookups (measured on macOS, 2026-10-03).
- **Report** (`/cyberine-devguard:worktrees [dir]`, or `node <plugin dir>/scripts/devguard.mjs worktrees [dir...] [--no-gh]`). For each repository at or up to three levels under the directory, it lists worktrees whose directory is gone (prunable), worktrees outside `.claude/worktrees/`, and worktrees whose branch is merged. Merged branches are looked up with `gh pr view <branch> --json state,mergedAt,number` under your active `gh` account, because an ancestry check misses squash merges. Without `gh`, or with `--no-gh`, a branch counts only when the default branch already contains it, and such a branch is labelled "merged or empty". The report prints the cleanup commands and runs none of them.
- **Placement** (separate plugin `cyberine-worktree`, opt-in by installing it). A `WorktreeCreate` hook creates every worktree for the Agent tool's `isolation: "worktree"` and for `EnterWorktree`. Each goes to `<main repository>/.claude/worktrees/<name>` on branch `worktree/<name>`, with `git worktree add --no-track -B`, based on the spawning session's `HEAD`. The main repository is resolved even from inside a linked worktree, so a subagent spawned from a worktree lands beside it, not inside it. A submodule session keeps its worktrees under the submodule. Re-running for an existing worktree prints its path again. It is a separate plugin because Claude Code hands worktree creation entirely to such a hook: the hook cannot fall back to the built-in behaviour, which means `worktreeBaseRef` and the built-in branch naming no longer apply while it is installed.

```bash
claude plugin install cyberine-worktree@cyberine-devguard
```

Disable any other `WorktreeCreate` hook first: Claude Code runs every `WorktreeCreate` hook in parallel, and a second hook that picks a different path or branch leaves an orphan worktree. On Claude Code 2.1.311, `claude --worktree <name>` at launch runs this plugin's hook too (branch `worktree/<name>`); up to at least 2.1.287 it used the built-in creation (branch `worktree-<name>`), because plugin hooks loaded after that worktree was made.

## Commands

- `/cyberine-devguard:status [path]` prints the session repository, the allowed directories, the effective configuration and, for a path, the verdict and why.
- `/cyberine-devguard:worktrees [dir]` reports stray, prunable and merged git worktrees and changes nothing.
- `/cyberine-devguard:help` explains the modes and settings.
- Outside Claude Code: `node <plugin dir>/scripts/devguard.mjs explain <path> --root <session dir>`.

On Claude Code 2.1.332 and later the same proven matches, and the `live_guard` deny list, also stop the shell lines a skill or slash command runs as it loads (`` !`cmd` `` in its text), whether you typed the command or Claude called the Skill tool. Only outright denies apply there: Claude Code cannot ask on that path, so uncertain matches and writes to another repository pass. Older Claude Code versions skip this hook and run those lines unchecked. On 2.1.348 and later, when the prompt is piped into `claude -p`, Claude Code does not run a shell line that uses piped arguments beyond one plain word; this hook still checks the line first and denies it as usual, and if Claude then runs a line that was left over, it is an ordinary Bash tool call that the Bash hook checks (measured, `docs/LIVE-MATRIX.md`).

## Limits

- Guarded: the file tools, obvious Bash writes and `git worktree add` (best effort, see [Bash and MCP writes](#bash-and-mcp-writes) and [Worktrees](#worktrees)), and the reference filesystem MCP server. Not seen: writes hidden inside scripts or `sh -c`, files written by a process that Bash starts, other MCP servers, commands you type with `!`, and writes by another plugin's hooks module (Claude Mods), which runs before Cyberine DevGuard and can overrule it.
- The PowerShell tool (on by default on Windows for claude.ai and Console accounts, opt-in elsewhere with `CLAUDE_CODE_USE_POWERSHELL_TOOL=1` and `pwsh`) is read by a small reader, not a full parser. It follows quotes, backtick escapes, here-strings and comments, aliases, shortened parameters, comma-separated targets, `&`, script blocks, `$(...)`, `Set-Location`, `cmd /c`, `pwsh -Command`, `wsl`, and `Invoke-Expression` of a literal string. `$HOME`, `$env:USERPROFILE`, `$env:HOME`, `$PWD` and the temp variables are resolved; every other variable is unknown, also one assigned a literal earlier in the same command, so `Remove-Item -Recurse $dir` asks. `Clear-Disk`, `Format-Volume` and `format <drive>:` are denied. Not seen: .NET calls (`[IO.Directory]::Delete(...)`), splatted parameters (`Remove-Item @args`), aliases and functions defined elsewhere, script files, `Start-Process`, a `foreach (...)` loop that removes files one by one without `-Recurse`, registry and other non-file drives, service cmdlets (`Stop-Service`), and downloads (`-OutFile`). A command it does not recognise passes without a prompt. It is proven with hook payloads on Linux, not in a live Windows session.
- Commands of the Monitor tool reach the Bash hook only from Claude Code 2.1.314 (documented on the Claude Code hooks page); on older versions they are not seen.
- `claude accept-program <path>` (Claude Code 2.1.337 and later, which makes Claude Code run a moved or newly installed program such as git or bwrap) asks, and under `bypassPermissions` is held once unless your prompt names the exact path; `claude accept-program` with no path only lists and always passes. Only a direct `claude` command is read, not one inside `sh -c` or a script.
- A Bash command that holds `rm` on an unguarded variable path inside a quoted string, next to a `( ... )` group, a shell function, `{ ...; }`, a command substitution or `bash -c`, is denied in every mode with a hint to put that text in a file: Claude Code itself (2.1.336 and later) asks before such a command in every mode, `bypassPermissions` included, and no allow rule lifts that prompt.
- A git worktree is not a boundary by default: every worktree of a repository is the session's own repository, so a session in a worktree may write into the main checkout. Turn on `isolate_worktrees` to ask about that. Neither a worktree nor Cyberine DevGuard contains a child process started through Bash.
- Without `read_transcript`, a directory removed from the session during the session stays allowed until the session ends (settings edits apply at once), and `--add-dir` paths containing spaces are not recognized on macOS, where only `ps` output is available. With `read_transcript`, a directory added in the same step as a write is seen from the next step (the snapshot is written after the next tool result).
- With `claude --worktree`, a relative `--add-dir` is not recognized: Claude Code resolves it against the folder you launched from, but by the time the hook runs the process has moved into the worktree and that folder is no longer visible (measured on 2.1.332, `docs/LIVE-MATRIX.md`). Writes there ask; pass an absolute path instead.
- After `/cd`, the session repository stays the one the session started in. Claude Code fires no hook for `/cd` (measured, `docs/LIVE-MATRIX.md`), so with default settings every write in the new directory asks; with `read_transcript` on, the directory of the latest `/cd` is allowed (D38). A `cd` inside a Bash command never widens the scope. `/add-dir` works in either setting.
- A repository you trust can switch Cyberine DevGuard off: Claude Code passes the `env` block of a project's `.claude/settings.json` to hook processes, so a `PATH` without node or a `NODE_OPTIONS` preload stops the hook, and a committed `permissions.additionalDirectories` widens the allowed list. That is Claude Code's workspace-trust boundary; review a repository's `.claude/` before you trust it.
- Fail-open cases, measured in `docs/FAILURE-MODES.md`, apply to `danger_guard` too: if the hook cannot run, a data-destroying command is not stopped. Pair it with settings `deny` rules for the commands you never want, which hold in every mode, `bypassPermissions` included (measured on Claude Code 2.1.335, `docs/LIVE-MATRIX.md`). Fail-open cases: no `node` on the `PATH`, a missing or crashing entry script, output that is not JSON, and a hook that exceeds its timeout (10 s for shell commands, 15 s for the file tools) all let the write run. In a Code Mode session a hook that exceeds its timeout refuses the call instead; the other cases are the same there (Claude Code documentation, not measured). Cyberine DevGuard's SessionStart hook also runs `node`, so a missing node shows up at session start as a failed hook (`Executable not found in $PATH: "node"`), and a node older than 18 prints a notice. An internal error while deciding asks instead of failing open.
- `danger_guard` reads the command text only. SQL inside a file is not seen: `mysql app < reset.sql`, `psql -f drop.sql`, `sqlite3 app.db < wipe.sql` run whatever the file holds, so the guard cannot tell a seed from a wipe. A delete written as code in `python -c`, `node -e`, `ruby -e` or a REPL (`shutil.rmtree`, `fs.rmSync`, an ORM's `deleteMany`, a `DROP` built from string pieces) is not seen either; only SQL text and shell commands that appear verbatim inside the quoted program are. Pair the guard with settings `deny` rules or a database user without destructive privileges for those.
- A process that can already write to your session transcript or to Cyberine DevGuard's data directory can forge a grant (with `read_transcript` on, a `/cd` record too); file-tool writes and obvious Bash write shapes to both ask, but a write from inside a script or an interpreter (`python3 -c`, `node -e`) is not seen.
- With `CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS` set, Claude Code's own prompt before a dangerous `rm` is off, so `danger_guard` is the only layer before a recursive delete, apart from Claude Code's narrow built-in `rm` guard (home folder, whole disk and top-level system folders only, see the next bullet), and the session hint says so. Claude Code 2.1.312 does not pass this variable to hook processes (measured, `docs/LIVE-MATRIX.md`), so the notice shows only when the variable reaches the hook another way; `danger_guard` denies the same either way.
- Paths are compared after resolving symlinks and case on the existing part; a case or Unicode variant of a directory that does not exist yet is treated as different (a false ask, never a false pass).
- Claude Code has its own dangerous-`rm` prompt since 2.1.288, a second layer next to `danger_guard`: it asked before `rm -rf` of a `$(mktemp)` path under bypass (compat report for 2.1.287 to 2.1.289, item 2.1.288#54). From 2.1.311 the undocumented variable `CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS` lifts that prompt in bypassPermissions (see `docs/CC-CONTACT-POINTS.md`), which leaves `danger_guard` as the only layer for an `rm` of anything else. Separately, Claude Code puts a stand-in `rm` script (`rm-guard` folder in its config directory) first on `PATH` for Bash commands that refuses an `rm` of the home folder (or of everything or every folder directly inside it), the whole disk or a top-level system folder, even inside a script, and runs the next `rm` otherwise; its changelog places the home, disk and system-folder check in 2.1.347 and says it is not active on self-hosted runners or with a temporary config folder (the script itself is in every binary measured from 2.1.339). On Windows, 2.1.348 adds a check for an `rm` of the home folder typed directly in a Git Bash command, not one in a script, `bash -c` or PowerShell (changelog only, not measured). Neither check covers an ordinary project directory, so `danger_guard` stays the layer for those.
- Plugin hooks do not run on a machine that serves a cloud session as a self-hosted runner: Claude Code 2.1.288 added the message "This folder's hooks and plugin settings are not used while this computer serves a cloud session" (same compat report, `bin:2.1.288:cloud-folder-hooks-withheld`). A project-scoped install gives no guard there.
- When Cyberine DevGuard denies a shell line that a skill or slash command runs as it loads, `claude -p` still exits with status 0: the line is replaced by a "Not run" note and Claude goes on with the rest of the skill (measured on Claude Code 2.1.346 and 2.1.348, text and JSON output, `docs/LIVE-MATRIX.md`). The exit status 1 that Claude Code 2.1.346 added is for a shell line that runs and fails. A CI job cannot tell a deny from success by the exit status; read `decisions.jsonl` or the output.

## Platforms

Measured live on macOS; each row of `docs/LIVE-MATRIX.md` names its Claude Code version, the latest being 2.1.356. CI validates the plugin manifests on Linux and runs no tests. Windows is best-effort: no live Windows session has been measured.

Hooks run in Claude Code and Cowork; the claude.ai chat surface ignores hooks, so there only the two skills load.

## Network and data

- The hooks make no network requests and send nothing anywhere. See `PRIVACY.md`. The one exception is the worktree report you run yourself: it calls your installed `gh` to look up pull requests for worktree branches, and `--no-gh` turns that off. `gh` runs with only `PATH`, home, temp and gh config-directory variables.
- It does not read your conversation history. Under `bypassPermissions` with `profile` `assist` and `bypass_strict` off, its `UserPromptSubmit` hook receives the prompt you just typed, and its `PostToolUse` hook on `AskUserQuestion` receives the option you picked, and it keeps only one-way hashes of their words, to check within that turn whether you named a settings file or key being changed, or a worktree being removed (a picked option counts only by its label, never the question or description, and not when it declines); in every other mode it keeps nothing. With the default settings it never opens the session transcript; with `read_transcript` on it parses only the environment snapshot line (working directory and allowed directories) and the `/cd` record (the directory moved to), and keeps nothing else.
- It reads, on your machine: the hook event Claude Code passes on stdin, `permissions.additionalDirectories` and `autoMemoryDirectory` from Claude Code settings files, the `env` keys for Cyberine DevGuard's own options in the session repository's `.claude/settings.json`, `.claude/cyberine-devguard.json` files at or above the session directory, the command line of the running `claude` process (`/proc/<pid>/cmdline` or `ps`, only for `--add-dir`) and its start directory (`~/.claude/sessions/<pid>.json`), and git metadata through `git rev-parse`, `git check-ignore` and `git ls-files`. Git runs without a shell, with `GIT_*` variables removed and `core.fsmonitor` disabled.
- It writes only inside its plugin data directory (`~/.claude/plugins/data/<id>/`): `sessions/<session id>.json` (the directories added with `/add-dir` in that session, pruned after 7 days), `prompts/<hash of the session id>.json` (under `bypassPermissions` with `profile` `assist`: the id of your latest prompt and one-way hashes of its words, replaced on each prompt and pruned after 7 days), `markers/` (empty files for `deny-once` mode and for `deny-once` answers under `bypassPermissions`, pruned after 10 minutes), `live/<hash of the session id>.json` (with `live_guard`: names of tmux sessions this session created and the times it launched each app in the last 60 minutes, pruned after 7 days) and, unless logging is off, `decisions.jsonl` (see `log_level`; pruned to 30 days and 2 MiB at session start). Without a data directory, `deny-once` markers go to the system temp directory. Claude Code deletes the data directory when the plugin is uninstalled.
- It reads no credentials. From the environment it takes only these named variables, picked once at startup, and never sees the rest: `HOME`, `USERPROFILE`, `CLAUDE_CONFIG_DIR`, `CLAUDE_PROJECT_DIR`, `CLAUDE_PLUGIN_DATA`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_PID`, `CLAUDE_JOB_DIR`, `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE`, `CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS` (only to tell whether it is set) and its own `CLAUDE_PLUGIN_OPTION_*` settings. Git runs with only `PATH`, home, temp and locale variables.
- It changes no settings and stores no personal data beyond those file paths.

## Uninstall or migrate

- Uninstall: `claude plugin uninstall cyberine-worktree@cyberine-devguard` if installed, `claude plugin uninstall cyberine-devguard@cyberine-devguard` (add `--keep-data` to keep the decision log), then `claude plugin marketplace remove cyberine-devguard`.
- Disable for a while: `claude plugin disable cyberine-devguard@cyberine-devguard`, or set `mode` to `off`.
- Coming from a PreToolUse hook of your own that does the same job: install Cyberine DevGuard, confirm a crossing asks (`/cyberine-devguard:status <path in another repo>`), then remove your own hook entry from `settings.json`. While both are wired, Claude Code takes the stricter answer (measured: a second hook's deny beats Cyberine DevGuard's ask, `docs/LIVE-MATRIX.md`), so there is no unguarded window.

- Coming from a `WorktreeCreate` hook of your own: install `cyberine-worktree`, then remove your own `WorktreeCreate` entry from `settings.json` right away, since both run in parallel.

## Development

The repository ships no tests since 0.14.0. The last unit suite and live probes are at tag `cyberine-devguard--v0.13.1` (`git checkout cyberine-devguard--v0.13.1 -- tests`, then `node tests/run.mjs`). Design decisions and their evidence are in `docs/DECISIONS.md`, the adversarial review in `docs/SECURITY-REVIEW.md`.

## License

MIT, see `LICENSE`. Security reports: see `SECURITY.md`.
