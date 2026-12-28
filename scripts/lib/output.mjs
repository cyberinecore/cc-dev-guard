import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { ALLOWED_DIRS_SHOWN, LOCAL_OPTION_PREFIX, NAME, OPTION_PREFIX, REPO_CONFIG_FILE, RETRY_WINDOW_MS } from "./constants.mjs";
import { HUB_GRANT_KEY } from "./allowances.mjs";
import { OPTION_KEYS } from "./config.mjs";
import { isUncertainDanger } from "./dangerguard.mjs";

export const HELD_OPENING = "On hold:";

const pluginName = NAME;
const repoConfigFile = REPO_CONFIG_FILE;
const retryMinutes = RETRY_WINDOW_MS / 60000;

const ALWAYS_ASK = new Set(["config-file", "settings-file", "transcript", "devguard-data", "mod-dir", "protected", "invalid-path", "unresolvable"]);
export const GUARDED_FILE_WHYS = new Set(["config-file", "settings-file", "transcript", "devguard-data", "mod-dir", "protected"]);
const ALWAYS_ASK_FILES = new Set(["config-file", "settings-file", "transcript", "devguard-data", "mod-dir"]);

const isBypass = (input) => input?.permission_mode === "bypassPermissions";

export function defersToAuto(profile, input) {
  return profile !== "strict" && input?.permission_mode === "auto";
}

function decision(permissionDecision, reason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, permissionDecisionReason: reason } };
}

export function describeDirs(dirs) {
  if (!dirs || dirs.length === 0) return "none";
  const shown = dirs.slice(0, ALLOWED_DIRS_SHOWN).map((d) => `\`${d}\``);
  const extra = dirs.length - shown.length;
  return shown.join(", ") + (extra > 0 ? ` and ${extra} more` : "");
}

const APPROVE_SENTENCE = /\s*Approve only if [^.]*\./g;

function withoutApprove(text) {
  return text.replace(APPROVE_SENTENCE, "").trim();
}

function scopeText(v) {
  if (insideWorkingDir(v) && !(v.allowed && !v.allowed.ok)) {
    const note = v.allowed?.transcriptReason ? `; the transcript could not be read (${v.allowed.transcriptReason}), so the list comes from settings, /add-dir and --add-dir` : "";
    return `a separate repository inside this session's working directory \`${v.sessionRoot}\`, not covered by the session's repository \`${v.sessionTop}\` or its allowed directories (${describeDirs(v.allowed?.dirs)}${note})`;
  }
  const repo = v.sessionTop ? `\`${v.sessionTop}\`` : "this session's repository";
  if (v.allowed && !v.allowed.ok) return `outside this session's repository ${repo}, and the session's allowed directories could not be read (${v.allowed.reason})`;
  const note = v.allowed?.transcriptReason ? `; the transcript could not be read (${v.allowed.transcriptReason}), so the list comes from settings, /add-dir and --add-dir` : "";
  return `outside this session's repository ${repo} and its allowed directories (${describeDirs(v.allowed?.dirs)}${note})`;
}

function withWarnings(text, warnings) {
  return warnings && warnings.length ? `${text} Config warnings: ${warnings.join("; ")}.` : text;
}

function alwaysAskWhat(v) {
  switch (v.why) {
    case "config-file":
      return `${pluginName}: \`${v.target}\`${via(v)} is a ${pluginName} configuration file, and a change there changes what this guard allows.`;
    case "settings-file":
      return `${pluginName}: \`${v.target}\`${via(v)} is a Claude Code settings file, and a change there can widen what later sessions may do (hooks, permissions, additionalDirectories, env).`;
    case "transcript":
      return `${pluginName}: \`${v.target}\`${via(v)} is a Claude Code session transcript, which ${pluginName} reads to learn the session's allowed directories.`;
    case "devguard-data":
      return `${pluginName}: \`${v.target}\`${via(v)} is inside ${pluginName}'s own data directory, which records the directories this session added.`;
    case "mod-dir":
      return `${pluginName}: \`${v.target}\`${via(v)} is in a folder Claude Code loads plugins and mods from; code placed there can run without passing through any hook, so ${pluginName} could no longer see what it does.`;
    case "protected":
      return `${pluginName}: \`${v.target}\`${via(v)} is under a path this repository protects in .claude/${repoConfigFile}.`;
    default:
      return `${pluginName}: could not resolve the path \`${v.target}\`, so it could not check whether this write stays inside the session's scope.`;
  }
}

function alwaysAskApprove(v) {
  if (v.why === "protected") return "Approve only if you meant to change it.";
  if (ALWAYS_ASK_FILES.has(v.why)) return "Approve only if you asked for this change.";
  return "Approve only if you expected this write.";
}

function insideWorkingDir(v) {
  const root = v.sessionRoot || "";
  if (!v.targetTop || !root || v.targetTop === root) return false;
  const top = root.endsWith(sep) ? root : root + sep;
  return v.targetTop.startsWith(top);
}

function hubGrantMiss(v) {
  const rel = v.targetTop.slice(v.sessionTop.length).replace(/^[\\/]+/, "");
  const by = v.hubBy === "hub-submodule" ? `hub_repos lists \`${v.sessionTop}\`` : `${HUB_GRANT_KEY} is already "true" in this repository's \`.claude/settings.local.json\``;
  return `${by}, but that grant covers only submodules: \`${rel}\` is not a gitlink in the index of \`${v.sessionTop}\` (a plain clone, or listed in .gitmodules but never added with \`git submodule add\`). To allow it, register it as a submodule of \`${v.sessionTop}\` (\`git submodule add <url> ${rel}\`, or \`git add ${rel}\` for a clone already in place), or add \`${v.targetTop}\` to the ${pluginName} option extra_allowed_dirs (/config).`;
}

export function fixHint(v) {
  if (v.why !== "other-worktree" && v.hubBy && insideWorkingDir(v) && v.sessionTop && v.targetTop.startsWith(v.sessionTop)) return hubGrantMiss(v);
  if (v.why !== "other-worktree" && insideWorkingDir(v)) {
    return `To allow it, the user can open /config, find the ${pluginName} options, and add \`${v.sessionTop}\` to hub_repos, or set \`"env": {"${HUB_GRANT_KEY}": "true"}\` in this repository's gitignored \`.claude/settings.local.json\`, to cover this repository's submodules, or \`${v.targetTop}\` to extra_allowed_dirs to cover just this one; both last across sessions. \`/add-dir\` does not help here: for a folder inside the working directory, Claude Code 2.1.312 only loads its skills and grants no write access.`;
  }
  const dir = dirname(v.resolved || v.target);
  return `To allow it, the user can run \`/add-dir ${dir}\` for this session, or add \`${dir}\` to the ${pluginName} option extra_allowed_dirs (/config) for every session; a path the other repository gitignores also passes.`;
}

function worktreeScope(v) {
  return `in another worktree of this repository (\`${v.targetTop}\`), outside this session's worktree \`${v.sessionTop}\`, and the isolate_worktrees option is on`;
}

function via(v) {
  return v.via ? ` (written by a ${v.shell === "PowerShell" ? "PowerShell" : "Bash"} ${v.via})` : "";
}

export function askReason(v) {
  if (v.why === "other-worktree") return `${pluginName}: \`${v.target}\`${via(v)} is ${worktreeScope(v)}. Approve only if you want this session to write there. ${fixHint(v)} If nobody can answer this prompt, report the write to the user instead of retrying it another way.`;
  const where = v.targetTop ? ` (\`${v.targetTop}\`)` : "";
  return `${pluginName}: \`${v.target}\`${via(v)} is in another repository${where}, ${scopeText(v)}. Approve only if you want this session to write there. ${fixHint(v)} If nobody can answer this prompt, report the write to the user instead of retrying it another way.`;
}

export function denyReason(v) {
  return `${HELD_OPENING} \`${v.target}\`${via(v)} is ${v.why === "other-worktree" ? worktreeScope(v) : scopeText(v)}. Retry only if the user explicitly names that target this turn, because the write reaches beyond what this session was given; otherwise tell the user what you wanted to write there. ${fixHint(v)} (${pluginName} deny-once: a retry within ${retryMinutes} minutes passes.)`;
}

function markerName(input, key) {
  return createHash("sha1").update(`${input?.session_id ?? ""}\u0000${key}`).digest("hex");
}

function pruneMarkers(markerDir, now) {
  let entries;
  try {
    entries = readdirSync(markerDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (!e.isFile()) continue;
    const p = join(markerDir, e.name);
    try {
      if (now - statSync(p).mtimeMs >= RETRY_WINDOW_MS) rmSync(p, { force: true });
    } catch {}
  }
}

function firstTry(key, { input, now, markerDir }) {
  const marker = join(markerDir, markerName(input, key));
  try {
    if (now - statSync(marker).mtimeMs < RETRY_WINDOW_MS) return false;
  } catch {}
  pruneMarkers(markerDir, now);
  try {
    mkdirSync(markerDir, { recursive: true, mode: 0o700 });
    writeFileSync(marker, "", { mode: 0o600 });
    const t = new Date(now);
    utimesSync(marker, t, t);
  } catch {}
  return true;
}

function denyOnce(v, { input, now, markerDir, warnings, note = "" }) {
  if (!firstTry(v.targetRepo || v.target, { input, now, markerDir })) return null;
  return decision("deny", withWarnings(note ? `${denyReason(v)} ${note}` : denyReason(v), warnings));
}

const literalHandoff = "one copy-paste `!` command with every target written literally (no variable, glob or `$(...)`), and say what was checked that makes it safe";
const bypassNote = `This session runs with bypassPermissions, where Claude Code lets an ask through for some paths (measured on .claude/, .git/, .vscode/, shell and git config files and .mcp.json), so ${pluginName} denies instead. Hand the exact change to the user as ${literalHandoff}, or the user makes it in a session without bypassPermissions, where this asks.`;

const settingsOnceNote = `The user's current prompt names neither this file nor a key the change sets. Retry the identical change within ${retryMinutes} minutes only if the user asked for it in this conversation; otherwise report it to the user instead. (${pluginName} deny-once for settings files under bypassPermissions; profile strict or the bypass_strict option keeps it denied.)`;

const bypassOnceNote = `This session runs with bypassPermissions, where no prompt reaches the user, so ${pluginName} holds the first write to that repository and lets a retry through; the user can turn on the bypass_strict option to keep every such write denied.`;

function askOrDeny(input, what, approve, warnings = []) {
  if (input?.permission_mode === "bypassPermissions") return decision("deny", withWarnings(`${withoutApprove(what)} ${bypassNote}`, warnings));
  return decision("ask", withWarnings(approve ? `${what} ${approve}` : what, warnings));
}

function settingsKey(v, input) {
  return `settings\u0000${v.resolved || v.target}\u0000${createHash("sha1").update(JSON.stringify(input?.tool_input ?? null)).digest("hex")}`;
}

function setsHubGrant(toolInput) {
  const texts = [toolInput?.content, toolInput?.new_string, toolInput?.command, ...(Array.isArray(toolInput?.edits) ? toolInput.edits.map((e) => e?.new_string) : [])];
  return texts.some((t) => typeof t === "string" && t.includes(HUB_GRANT_KEY));
}

const hubGrantNote = `The change sets ${HUB_GRANT_KEY}, which lets this repository write into its own submodules in every later session, so it needs the user's own word: it passes only when the user's prompt in this turn names the file or the key, or the user picks an AskUserQuestion option whose label names it (for example \"Enable in settings.local.json\"). Ask the user one of those ways, then retry.`;

const reGuardOption = new RegExp(`regenerable_paths|output_paths|allow_commands|relaunch_exempt_apps|(?:${OPTION_PREFIX}|${LOCAL_OPTION_PREFIX})(?:${OPTION_KEYS.map((k) => k.toUpperCase()).join("|")})\\b`, "i");

function setsGuardOption(toolInput) {
  const texts = [toolInput?.content, toolInput?.new_string, toolInput?.command, ...(Array.isArray(toolInput?.edits) ? toolInput.edits.map((e) => e?.new_string) : [])];
  return texts.some((t) => typeof t === "string" && reGuardOption.test(t));
}

const guardOptionNote = `The change sets a ${pluginName} option, which changes what this guard stops in every later session, so it needs the user's own word: it passes only when the user's prompt in this turn names the file or the key, or the user picks an AskUserQuestion option whose label names it. Ask the user one of those ways, then retry.`;

function renderSettingsBypass(v, { input, now, markerDir, warnings, promptNamed }) {
  if (promptNamed) return null;
  if (setsGuardOption(input?.tool_input)) return decision("deny", withWarnings(`${HELD_OPENING} ${alwaysAskWhat(v)} ${guardOptionNote}`, warnings));
  if (setsHubGrant(input?.tool_input)) return decision("deny", withWarnings(`${HELD_OPENING} ${alwaysAskWhat(v)} ${hubGrantNote}`, warnings));
  if (!firstTry(settingsKey(v, input), { input, now, markerDir })) return null;
  return decision("deny", withWarnings(`${HELD_OPENING} ${alwaysAskWhat(v)} ${settingsOnceNote}`, warnings));
}

const acceptProgramWhat = (a) => `${pluginName}: this command runs \`claude accept-program\` with ${a.path ? `\`${a.path}\`` : "a path it cannot read"}, which writes a program path into Claude Code's global config (\`storedPrograms\`) so that Claude Code runs that file in later sessions (git, bash, ssh, node and similar, outside the sandbox). A program the model accepts for itself defeats the check that the program was moved or newly installed.`;

const acceptProgramOnceNote = `The user's current prompt does not name this path. Retry the identical command within ${retryMinutes} minutes only if the user asked for it in this conversation; otherwise report it to the user, who runs \`claude accept-program <path>\` in their own terminal. (${pluginName} deny-once for accept-program under bypassPermissions; profile strict or the bypass_strict option keeps it denied.) The list form, \`claude accept-program\` with no path, is read-only and always passes.`;

export function renderAcceptProgram(a, { input, now = Date.now(), markerDir, warnings = [], bypassStrict = false, profile = "assist", promptNamed = false } = {}) {
  const what = acceptProgramWhat(a);
  if (!isBypass(input)) return decision("ask", withWarnings(`${what} Approve only if you asked for this program to be accepted.`, warnings));
  if (profile === "strict" || bypassStrict) return decision("deny", withWarnings(`${what} This session runs with bypassPermissions, where no prompt reaches the user, so ${pluginName} denies it. Hand the command to the user to run in their own terminal.`, warnings));
  if (promptNamed) return null;
  if (!firstTry(`accept-program\u0000${a.raw}`, { input, now, markerDir })) return null;
  return decision("deny", withWarnings(`${HELD_OPENING} ${what} ${acceptProgramOnceNote}`, warnings));
}

export function render(v, { mode, input, now = Date.now(), markerDir, warnings = [], bypassStrict = false, profile = "assist", promptNamed = false } = {}) {
  if (!v || v.action !== "cross" || mode === "off") return null;
  if (v.why === "settings-file" && isBypass(input) && profile !== "strict" && !bypassStrict) return renderSettingsBypass(v, { input, now, markerDir, warnings, promptNamed });
  if (ALWAYS_ASK.has(v.why)) return askOrDeny(input, alwaysAskWhat(v), alwaysAskApprove(v), warnings);
  if (mode === "ask" && defersToAuto(profile, input)) return null;
  switch (mode) {
    case "warn":
      return { systemMessage: withWarnings(`${pluginName} (warn mode): a write to \`${v.target}\` is ${scopeText(v)}. It was not blocked.`, warnings) };
    case "deny-once":
      return denyOnce(v, { input, now, markerDir, warnings });
    default:
      if (input?.permission_mode === "bypassPermissions" && !bypassStrict) return denyOnce(v, { input, now, markerDir, warnings, note: bypassOnceNote });
      return askOrDeny(input, askReason(v), "", warnings);
  }
}

const SAVES_FIRST = /(?:Commit (?:them|it) .*|Run )`git (?:-C \S+ )?stash|Move them out first/;

export function dangerDenyReason(reason, escapeName) {
  if (SAVES_FIRST.test(reason)) return `${pluginName}: ${withoutApprove(reason)} ${pluginName} denies this in every permission mode while that work is there. Once it is saved the command passes, with no need to ask the user; if it should be thrown away instead, that is the user's call.`;
  return `${pluginName}: ${withoutApprove(reason)} ${pluginName} denies this in every permission mode. Hand the exact command to the user as ${literalHandoff}, or the user starts the session with ${escapeName}=1.`;
}

function renderUncertain(reason, { input, escapeName, warnings, now, markerDir, bypassStrict, key }) {
  if (defersToAuto("assist", input)) return null;
  if (!isBypass(input)) return decision("ask", withWarnings(`${pluginName}: ${reason} ${pluginName} could not prove this loses data, so it asks instead of denying. Approve only if you expected it.`, warnings));
  if (bypassStrict) return decision("deny", withWarnings(dangerDenyReason(reason, escapeName), warnings));
  if (!firstTry(`danger\u0000${key}`, { input, now, markerDir })) return null;
  return decision("deny", withWarnings(`${HELD_OPENING} ${pluginName}: ${withoutApprove(reason)} ${pluginName} holds this once. If you know the target may go (this session made it, or you checked it), run the same command again; there is no need to ask the user. Otherwise look at it first. (${pluginName} deny-once under bypassPermissions: the same command retried within ${retryMinutes} minutes passes; the bypass_strict option or profile strict keeps it denied.)`, warnings));
}

function uncertainKey(input) {
  return `${input?.cwd ?? ""}\u0000${input?.tool_input?.command ?? ""}`;
}

export function renderDanger(reason, { input, escapeName, warnings = [], profile = "assist", now = Date.now(), markerDir, bypassStrict = false } = {}) {
  if (profile !== "strict" && isUncertainDanger(reason)) return renderUncertain(reason, { input, escapeName, warnings, now, markerDir, bypassStrict, key: uncertainKey(input) });
  return decision("deny", withWarnings(dangerDenyReason(reason, escapeName), warnings));
}

export function renderDangerAsk(reason, { input, escapeName, warnings = [], profile = "assist", now = Date.now(), markerDir, bypassStrict = false } = {}) {
  if (profile !== "strict" && isUncertainDanger(reason)) return renderUncertain(reason, { input, escapeName, warnings, now, markerDir, bypassStrict, key: uncertainKey(input) });
  if (input?.permission_mode === "bypassPermissions") return decision("deny", withWarnings(`${pluginName}: ${withoutApprove(reason)} This session runs with bypassPermissions, where no prompt reaches the user, so danger_guard denies it. Take the safer route named above, or hand the exact command to the user as ${literalHandoff}; the user can start the session with ${escapeName}=1.`, warnings));
  return decision("ask", withWarnings(`${pluginName}: ${reason}`, warnings));
}

export function renderReparse(reason, { warnings = [] } = {}) {
  return decision("deny", withWarnings(`${pluginName}: ${reason}`, warnings));
}

export function renderError(error, input, { shell = false, warnings = [] } = {}) {
  const msg = error && error.message ? error.message : String(error);
  if (shell) return askOrDeny(input, `${pluginName} could not check this command (${msg}), so it cannot tell whether the command destroys data or writes outside the session's scope.`, "Approve only if you expected this command.", warnings);
  return askOrDeny(input, `${pluginName} could not check this write (${msg}), so it cannot tell whether the write stays inside the session's scope.`, "Approve only if you expected this write.", warnings);
}

export function worktreeReason(v) {
  if (v.why === "worktree-unresolved") {
    return `${pluginName}: this command runs \`git worktree add\`, and ${pluginName} could not resolve ${v.detail}, so it cannot tell where the worktree lands. Worktrees belong under the repository's \`.claude/worktrees/\`. Approve only if you expected this worktree.`;
  }
  if (v.why === "worktree-nested") {
    return `${pluginName}: this command runs \`git worktree add\` for \`${v.target}\`, inside the existing worktree \`${v.host}\`. Nested worktrees end up inside each other's checkouts; put it directly under \`${v.worktreesDir}\`. Approve only if you want it nested there.`;
  }
  return `${pluginName}: this command runs \`git worktree add\` for \`${v.target}\`, outside \`${v.worktreesDir}\`. A worktree elsewhere (a /tmp folder above all) is easy to lose: the folder goes away and a stale worktree record stays behind. Prefer the Agent tool's isolation "worktree" or EnterWorktree, which place worktrees under \`${v.worktreesDir}\`, or stay in this checkout and use a scratch directory. Approve only if you want a worktree at that path.`;
}

function worktreeOnceReason(v) {
  return `${HELD_OPENING} ${pluginName}: this command runs \`git worktree add\` for \`${v.target}\`, a scratch folder outside \`${v.worktreesDir}\`. A worktree there is easy to lose: the folder goes away and a stale worktree record stays behind. Prefer the Agent tool's isolation "worktree" or EnterWorktree, or a path directly under \`${v.worktreesDir}\`. If the worktree really has to live there, retry the identical command within ${retryMinutes} minutes only if the user asked for a worktree at that path in this conversation, and remove it with \`git worktree remove\` when you are done. (${pluginName} deny-once under bypassPermissions for a worktree in a scratch folder; profile strict or the bypass_strict option keeps it denied.)`;
}

export function renderWorktree(v, { mode, input, warnings = [], profile = "assist", now = Date.now(), markerDir, bypassStrict = false } = {}) {
  if (!v || v.action !== "cross" || mode === "off") return null;
  if (mode === "ask" && defersToAuto(profile, input)) return null;
  const reason = withWarnings(worktreeReason(v), warnings);
  if (mode === "warn") return { systemMessage: `${pluginName} (warn mode): ${reason}` };
  if (v.why === "worktree-outside" && v.scratch && isBypass(input) && profile !== "strict" && !bypassStrict) {
    if (!firstTry(`worktree\u0000${input?.cwd ?? ""}\u0000${input?.tool_input?.command ?? ""}`, { input, now, markerDir })) return null;
    return decision("deny", withWarnings(worktreeOnceReason(v), warnings));
  }
  if (isBypass(input)) return decision("deny", withWarnings(`${withoutApprove(worktreeReason(v))} This session runs with bypassPermissions, where no prompt reaches the user, so ${pluginName} denies it. Create the worktree under the repository's \`.claude/worktrees/\` (or through the Agent tool's isolation "worktree" or EnterWorktree), or hand the exact \`git worktree add\` command to the user as ${literalHandoff}.`, warnings));
  return askOrDeny(input, reason);
}

export function renderLive(f, { input, now = Date.now(), markerDir, warnings = [], bypassStrict = false, escapeName, profile = "assist" } = {}) {
  if (!f) return null;
  if (f.level !== "deny" && defersToAuto(profile, input)) return null;
  if (f.level === "deny") {
    return decision("deny", withWarnings(`${pluginName}: ${f.reason} live_guard denies this in every permission mode, because it disrupts the user's running machine beyond this session's own work. Stop only a process this session started, by its PID, or hand the exact command to the user as ${literalHandoff}; the user can start the session with ${escapeName}=1.`, warnings));
  }
  if (input?.permission_mode === "bypassPermissions") {
    if (f.hard || bypassStrict) return decision("deny", withWarnings(`${pluginName}: ${withoutApprove(f.reason)} This session runs with bypassPermissions, where no prompt reaches the user, so live_guard denies it. Report the command to the user instead of running it another way.`, warnings));
    if (!firstTry(`live\u0000${f.key}`, { input, now, markerDir })) return null;
    return decision("deny", withWarnings(`${HELD_OPENING} ${pluginName}: ${withoutApprove(f.reason)} Run the same command again if the user asked for it, a standing instruction covers it, or it only touches something this session made; otherwise report it to the user instead. (${pluginName} live_guard deny-once under bypassPermissions: a retry within ${retryMinutes} minutes passes.)`, warnings));
  }
  return decision("ask", withWarnings(`${pluginName}: ${f.reason} It changes the user's running machine outside this session's own work. Approve only if you asked for it.`, warnings));
}
