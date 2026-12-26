# The decisions.jsonl format

`decisions.jsonl` in the plugin data directory is read by `/cyberine-devguard:denials` and by other tools on the same machine; the Cyberine CLI reads it to explain a denial and to group repeated ones. Treat it as an interface: a renamed field or a reworded reason breaks a reader without an error.

One JSON object per line, appended by `logGuard` and `logDecision` in `scripts/lib/cli.mjs`. What is logged at each `log_level` is described in the README.

| field | value |
|---|---|
| `time` | ISO 8601 time of the verdict |
| `session` | Claude Code session id, empty when the hook input has none |
| `tool` | tool name; `skill:<name>` for a skill's shell line |
| `guard` | `danger`, `live`, `program`, `error`, or `scope` for a write into another repository |
| `verdict` | `deny`, `ask`, `warn` or `passed` |
| `reason` | the reason shown to Claude, secrets masked, `$HOME` as `~`, cut at 300 characters; for `scope` at level `stops` every backticked span is `...` |
| `version` | plugin version that wrote the line |
| `repo` | top level of the session's repository, `$HOME` as `~` |
| `fix` | declarations that the full reason names, when there are any |
| `target` | file path, for file tools and, at level `all`, for `scope` |
| `why`, `once`, `promptNamed` | `scope` only: the verdict code, whether this was a deny-once, and whether the user's prompt named the target (`null` when unknown) |

## Before you change it

- Add fields; do not rename or remove them.
- Readers match on the words of `reason` and on its backticked spans, so a reworded reason groups as a new kind of denial. Say so in the release notes.
- `once` is derived from a reason that starts with `HELD_OPENING` in `scripts/lib/output.mjs` (`On hold:`; `Default: NO.` up to 0.24.0, still found in older lines). `logDecision` tests the same constant.
