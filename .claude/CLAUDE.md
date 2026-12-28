# CLAUDE.md

Guidance for Claude Code working in this repository.

## What this repo is

`cyberine-devguard` (display name Cyberine DevGuard): a Claude Code plugin whose PreToolUse hook asks before Write, Edit or NotebookEdit touch a file in another git repository that the session was not given. It is a port of a personal Go hook (`crossrepo.go`). Design record and every settled decision: `docs/DECISIONS.md`. Read it before changing behaviour.

## Commands

- Tests: none in the tree since 0.14.0 (D49, owner choice: the directory scans every shipped file and flagged test fixtures). The last suite, unit and live probes, is at tag `cyberine-devguard--v0.13.1`; restore it with `git checkout cyberine-devguard--v0.13.1 -- tests` and run `node tests/run.mjs`.
- Validate the plugin: `claude plugin validate . --strict` and `claude plugin validate .claude-plugin/plugin.json --strict`. This file sits in `.claude/` because a root `CLAUDE.md` makes strict validation fail.
- Explain a verdict: `node scripts/devguard.mjs explain <path> [--cwd <dir>] [--root <dir>] [--transcript <file>]`.

## Layout

- `scripts/devguard.mjs`: entry, subcommands `hook`, `skill-shell`, `directory-added`, `prompt-submit`, `session-start`, `explain`, `status`, `denials`, `worktrees`. It only imports the engine, so an engine that fails to load still answers ask.
- `scripts/lib/`: `decide.mjs` (pure decision), `transcript.mjs` (bounded tail reader), `config.mjs` (userConfig plus tightening-only repo file), `git.mjs` (git without a shell), `allowances.mjs` (Claude Code's own folders), `sources.mjs` (allowed dirs from settings, `/add-dir` records and `--add-dir`; the transcript is opt-in), `paths.mjs`, `output.mjs` (mode to hook JSON; under bypassPermissions a cross-repo write is deny-once and every other ask is deny), `constants.mjs`.
- `scripts/lib/dangerguard.mjs` (data-destroying Bash commands, D34; under `assist` it judges the real loss through `scripts/lib/assist.mjs`, D104; a port of the Go `bash-guard`, cases in `tests/fixtures/bashguard-cases.mjs` at tag `cyberine-devguard--v0.13.1`), `scripts/lib/cachedir.mjs` (the `CACHEDIR.TAG` probe danger_guard uses to let a tagged cache directory be deleted, D41).
- `scripts/lib/listdelete.mjs` (follows a `find` or `fd` file list to the `rm` that uses it, D100).
- `scripts/lib/reparse.mjs` (rm text in a quoted string that Claude Code parses again because the command has a group or `bash -c`; denied in every mode with a write-it-to-a-file hint, D88).
- `scripts/lib/newer.mjs` (adds the installed newer version to a stop message of an older running copy, D103).
- `scripts/lib/powershell.mjs` (small PowerShell reader: writes the Bash command each clear case equals for the existing checks, plus write targets, D92).
- `scripts/lib/prompts.mjs` (hashed words of the latest user prompt under bypassPermissions, matched against a settings-file write, D54).
- `scripts/lib/bashguard.mjs` (Bash parsing: `git worktree add` D25, obvious write shapes D28), `scripts/lib/mcpfs.mjs` (filesystem MCP schemas, D29), `scripts/lib/worktrees.mjs` (the report-only `worktrees` command, D27), `scripts/lib/denials.mjs` (log pruning and the report-only `denials` command, D77).
- `plugins/cyberine-worktree/`: the second, self-contained plugin (WorktreeCreate hook, D26). It may import only node builtins; it has its own version.
- `hooks/hooks.json`: exec-form `node ${CLAUDE_PLUGIN_ROOT}/scripts/devguard.mjs hook`, matchers `Write|Edit|NotebookEdit`, `Bash|PowerShell` and the filesystem MCP write tools, plus UserPromptSubmit `prompt-submit` (D54), PostToolUse on `AskUserQuestion` `picker-answer` (D60), SessionStart `session-start` (surfaces a missing or old node, prunes records) and DirectoryAdded `directory-added` (records `/add-dir` per session). `hooks/skill-shell.json` (listed in `plugin.json` `hooks`) holds PreSkillShellCommand `skill-shell` on its own, because older Claude Code drops a whole hooks file that names an unknown event (D82).
- `docs/`: `DECISIONS.md`, `DECISION-LOG.md` (the `decisions.jsonl` format other tools read), `LIVE-MATRIX.md`, `FAILURE-MODES.md`, `SECURITY-REVIEW.md`, `PARITY.md`, `CLEANUP.md`. README claims trace to these or to tests.

## Constraints

- Zero dependencies, Node >= 18, readable ESM, every file under 256 KiB (directory rule). No top-level `bin/`, no lockfile, no binaries.
- The hook never emits `allow`; same-repo and allowed writes emit nothing. Internal errors emit `ask`. Under bypassPermissions, where Claude Code lets some asks through (measured, `docs/LIVE-MATRIX.md`), a cross-repository or other-worktree write in `ask` mode is deny-once: the first write per session and repository is denied and a retry within 10 minutes passes (D35; `bypass_strict` keeps it denied). A settings-file write there passes when the same turn's user prompt, or the label of an `AskUserQuestion` option the user picked (D60), names the file or key and is otherwise deny-once (D54, `assist` only); a write that sets the hub grant key `CYBERINE_DEVGUARD_HUB_SUBMODULES` without the prompt naming it stays denied (D59). Every other ask there is sent as deny: guard files, transcripts, `protect` paths, misplaced worktrees and internal errors. danger_guard denies visible loss in every mode (D34); under `assist` a loss it cannot judge is deny-once and anything else passes (D104).
- Every git call goes through `scripts/lib/git.mjs` (no shell, `GIT_*` stripped, fsmonitor off).
- Never read the session transcript unless `read_transcript` is on (directory policy: no reading chat history).
- `.claude/cyberine-devguard.json` may only tighten. Never add a code path that lets anything a clone can ship (a tracked file, the project `settings.json`) widen a repository's scope. The user's own ignored, untracked `settings.local.json` is the user's layer, not the repository's (D24, D59).
- Bump `version` in `.claude-plugin/plugin.json`, `package.json` and `VERSION` in `scripts/lib/constants.mjs` together; nothing checks this automatically since D49, so compare all three before a release.
