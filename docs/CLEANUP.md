# Cleanup after a batch run

What a session can remove after a run (worktrees, dev stacks, scratch, processes) under the default profile `assist`, measured on the 0.27.0 hook under bypassPermissions on 2026-12-29. Under `strict` most of the first list stops; see the README.

## Passes as-is

- `rm -rf` of anything inside the session's repository except `.env*`, `.local`, `.claude` and `.git`, of anything created within the last 24 hours, of caches and temp folders, and of a path held in a variable.
- `git worktree remove <path>`, with or without `--force`, and `rm -rf` of a worktree, when the worktree has no uncommitted work. Then `git worktree prune`.
- `git branch -d` and `git branch -D` of a branch that is not protected.
- `git reset --hard`, `git restore .` and `git clean -fd` in a repository with nothing to lose, or after `git stash -u`.
- `docker compose down` without `-v`, `docker system prune` without `--volumes`, `docker stop|rm <name>`.
- `kill <pid>`, and kills by a specific name or port.
- Repository scripts (`bun <script>`, `bash <script>`): the guard does not read script bodies, so the script must enforce its own scope.

## Held once

The same command passes when it is run again within 10 minutes. A session that knows the target may go reruns it and need not ask the owner.

- `rm -rf` outside the repository, or inside `.local/`, of files older than a day.
- A worktree with a `.env*` file, a `.local/` folder, a nested repository, or commits that only its detached HEAD holds. Files identical to the ones in the main checkout do not count.
- `docker compose down -v`, `docker volume rm`, `docker rm -v`.
- tmux commands on a session this one did not create.

## Denied in every mode

- A worktree removal that would drop uncommitted work: commit it or stash it first, then the same command passes.
- `docker volume prune -a`, `docker system prune --volumes`, `docker stop|kill|rm` over every container without `--filter`, `pkill node` and other kills that reach the whole machine.

## Declarations that exist

- `CYBERINE_DEVGUARD_REGENERABLE_PATHS` in the env block of the repository's gitignored, untracked `.claude/settings.local.json`. Paths are relative to the repository root and comma-separated; `*` matches inside one folder name, and `**` is rejected. A session may write the key only when the owner's prompt in the same turn names the key or the file.
- `allow_commands` exact-command entries, set by the owner only, in /config under the cyberine-devguard options. It applies in every repository.

## Seeing what was stopped

`/cyberine-devguard:denials` lists the stops recorded in the last 30 days by repository and kind. It reads `decisions.jsonl`, which `log_level` = `stops` (the default) fills.

## Recurring command

`/cyberine-devguard:worktrees` reports stray, prunable and merged worktrees and prints the commands that remove them. It changes nothing.
