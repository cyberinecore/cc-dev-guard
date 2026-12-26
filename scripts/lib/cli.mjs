import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { configDirOf, localHubGrant } from "./allowances.mjs";
import { loadConfig, repoSetsEnv } from "./config.mjs";
import { FALLBACK_MARKER_DIR, NAME, NO_RM_PROMPT_ENV, VERSION } from "./constants.mjs";

const pluginName = NAME;
const version = VERSION;
import { commandAllowed, isExemptApp } from "./allowlist.mjs";
import { allowedDirsFor, decide, sessionRootOf } from "./decide.mjs";
import { namedEnv } from "./environment.mjs";
import { makeGit } from "./git.mjs";
import { findWrites, judgeWorktreeAdds, mentionsWorktree } from "./bashguard.mjs";
import { isCacheDir, isRepoRoot } from "./cachedir.mjs";
import { dangerAskReason, dangerReason, ESCAPE_ENV, isCacheDirTagPath, isDeclaredOutput, TAG_WRITE_REASON } from "./dangerguard.mjs";
import { liveCheck, liveFileReason } from "./liveguard.mjs";
import { countLaunches, liveStateDir, loadLiveState, RELAUNCH_WINDOW_MS, saveLiveState } from "./livestate.mjs";
import { mcpWriteTargets } from "./mcpfs.mjs";
import { nativeDrive, posixDrive, powershellAllowed, readPowerShell, rewordForPowerShell } from "./powershell.mjs";
import { GUARDED_FILE_WHYS, render, renderAcceptProgram, renderDanger, renderDangerAsk, renderError, renderLive, renderReparse, renderWorktree } from "./output.mjs";
import { findAcceptProgram } from "./programguard.mjs";
import { reparsedRmReason } from "./reparse.mjs";
import { findRepos, formatScan, makeGh, scanRepo } from "./worktrees.mjs";
import { denialsReport, fixOf, pruneDecisionLog } from "./denials.mjs";
import { pruneSessionRecords, recordDirectoryAdded } from "./sources.mjs";
import { promptHasAny, promptNames, prunePromptRecords, recordPickerAnswer, recordPrompt } from "./prompts.mjs";

const usage = `usage: ${pluginName} <command>

  hook                      read a PreToolUse event on stdin and print a decision (used by hooks/hooks.json)
  directory-added           record a DirectoryAdded event for this session (used by hooks/hooks.json)
  prompt-submit             record hashed words of the user's prompt under bypassPermissions (used by hooks/hooks.json)
  picker-answer             record hashed words of the option the user picked in AskUserQuestion under bypassPermissions (used by hooks/hooks.json)
  session-start             warn when node is too old and prune old session records (used by hooks/hooks.json)
  explain <path> [options]  show the verdict for a write to <path>
  status [options]          show the session repository, allowed directories and configuration
  denials [--days N]        summarise the stops recorded in decisions.jsonl by repository and kind, with the
                            declaration that would let each through (default: the last 30 days)
  worktrees [dir...] [--no-gh]
                            report stray, prunable and merged git worktrees of each repository at or
                            under <dir> (default: the current directory); changes nothing
  --version                 print the version

options:
  --root <dir>        session root (default: $CLAUDE_PROJECT_DIR, else the current directory)
  --cwd <dir>         directory a relative <path> is resolved against (default: the current directory)
  --transcript <file> session transcript to read allowed directories from
                      (default: the transcript of $CLAUDE_CODE_SESSION_ID, when set)`;

function markerDirFor(env) {
  return isAbsolute(env.CLAUDE_PLUGIN_DATA || "") ? join(env.CLAUDE_PLUGIN_DATA, "markers") : join(tmpdir(), FALLBACK_MARKER_DIR);
}

function verdictWord(out) {
  if (!out) return "passed";
  if (out.hookSpecificOutput) return out.hookSpecificOutput.permissionDecision;
  return out.systemMessage ? "warn" : "passed";
}

function promptNamedTarget(verdict, input, env) {
  if (input?.permission_mode !== "bypassPermissions") return null;
  try {
    const names = [verdict.targetTop, verdict.targetTop ? basename(verdict.targetTop) : "", verdict.resolved, verdict.target].filter((n) => typeof n === "string" && n);
    return names.length ? promptHasAny(input, env, names) : null;
  } catch {
    return null;
  }
}

function logDecision(env, config, input, verdict, out, now) {
  if (!isAbsolute(env.CLAUDE_PLUGIN_DATA || "")) return;
  const word = verdictWord(out);
  const full = config.logDecisions;
  if (!full && !(config.logStops && word === "deny")) return;
  try {
    mkdirSync(env.CLAUDE_PLUGIN_DATA, { recursive: true });
    const home = env.HOME || env.USERPROFILE || "";
    const reason = String(out?.hookSpecificOutput?.permissionDecisionReason || "");
    const once = /^Default: NO\./.test(reason);
    const named = promptNamedTarget(verdict, input, env);
    const base = { time: new Date(now).toISOString(), session: input.session_id ?? "", tool: input.tool_name ?? "", guard: "scope", verdict: word, version: VERSION, why: verdict.why, repo: repoLabel(env, input, home), once, promptNamed: named };
    const target = typeof verdict.target === "string" && home ? verdict.target.split(home).join("~") : verdict.target;
    const line = full
      ? { ...base, reason: redactCommand(reason, home).slice(0, 300), target, fix: fixOf(reason).map((f) => (home ? f.split(home).join("~") : f)) }
      : { ...base, reason: reason.replace(/`[^`]*`/g, "`...`").slice(0, 300) };
    appendFileSync(join(env.CLAUDE_PLUGIN_DATA, "decisions.jsonl"), JSON.stringify(line) + "\n", { mode: 0o600 });
  } catch {}
}

const SECRET_NAME = /\b([A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|PASS|API_?KEY|AUTH|CREDENTIAL|PRIVATE_?KEY)[A-Za-z0-9_]*=)("[^"]*"|'[^']*'|\S+)/gi;

export function redactCommand(command, home = "") {
  let s = String(command);
  if (home) s = s.split(home).join("~");
  s = s
    .replace(SECRET_NAME, "$1***")
    .replace(/(:\/\/)[^\/\s:@]+:[^@\s]+@/g, "$1***@")
    .replace(/\b(Bearer|Basic|token)\s+[^\s"']+/gi, "$1 ***")
    .replace(/(--(?:password|token|secret|api-key|key)[=\s]+)("[^"]*"|'[^']*'|\S+)/gi, "$1***")
    .replace(/[A-Za-z0-9_+=-]{32,}/g, "***");
  return s.length > 400 ? s.slice(0, 400) + "..." : s;
}

function repoLabel(env, input, home) {
  try {
    const root = sessionRootOf(env.CLAUDE_PROJECT_DIR, input?.cwd);
    if (!root) return "";
    const top = makeGit().toplevel(root) || root;
    return home ? top.split(home).join("~") : top;
  } catch {
    return "";
  }
}

function logGuard(env, config, input, guard, out, now) {
  if (!config?.logStops || !out || !isAbsolute(env.CLAUDE_PLUGIN_DATA || "")) return;
  try {
    mkdirSync(env.CLAUDE_PLUGIN_DATA, { recursive: true });
    const home = env.HOME || env.USERPROFILE || "";
    const reason = String(out.hookSpecificOutput?.permissionDecisionReason || out.systemMessage || "");
    const line = { time: new Date(now).toISOString(), session: input?.session_id ?? "", tool: input?.tool_name ?? "", guard, verdict: verdictWord(out), reason: redactCommand(reason, home).slice(0, 300), version: VERSION, repo: repoLabel(env, input, home), fix: fixOf(reason).map((f) => (home ? f.split(home).join("~") : f)) };
    const path = input?.tool_input?.file_path || input?.tool_input?.notebook_path || input?.tool_input?.path;
    if (typeof path === "string") line.target = home ? path.split(home).join("~") : path;
    appendFileSync(join(env.CLAUDE_PLUGIN_DATA, "decisions.jsonl"), JSON.stringify(line) + "\n", { mode: 0o600 });
  } catch {}
}

export const SESSION_HINT = [
  `${pluginName} denies data-destroying Bash commands; under profile assist a command it cannot prove destructive (a variable target, a specific absolute path) asks, is left to auto mode, or is denied once under bypassPermissions. A command that is really needed and still denied goes to the user to run, as one copy-paste \`!\` command with every target written literally (no variable, glob or \`\$(...)\`), with what was checked that makes it safe. To avoid a stop:`,
  "- Recursive rm: write the full target path literally, or use a variable assigned a literal path or `$(mktemp -d)` earlier in the same command, and write that variable as `\"${D:?}\"` wherever a `/` follows it (`rm -rf \"${D:?}\"/*`): Claude Code asks before a bare `\"$D\"/*` in every mode; any other variable or command substitution is denied. Between that assignment and the rm, join the parts only with `;` or `&&`: a `|`, `||` or `&` there, or a second assignment, makes the variable unknown, so run a piped step in its own Bash call.",
  "- Put scratch files in a `mktemp -d` dir, $CLAUDE_JOB_DIR/tmp or <repo>/tmp/; those, and paths below a build or cache dir, may be deleted. A git worktree is not a scratch file: even a throwaway one goes under the repository's `.claude/worktrees/`; to read an old commit use `git show <rev>:<path>` or `git archive` into a scratch dir instead.",
  "- Text handed to an interpreter or database client (a shell, a remote shell, an SQL client, an inline script) is scanned like a command, so a statement that drops or empties a table, or a recursive delete, inside that text is denied. Write such text to a file with a plain cat heredoc first; that body is not scanned.",
].join("\n");

export const NO_RM_PROMPT_NOTICE = `${NO_RM_PROMPT_ENV} is set, so Claude Code's own prompt before a dangerous rm is off in this session and ${pluginName} danger_guard is the only layer between a recursive rm and the files. Never run rm -rf on a path you were not asked to delete.`;

export const LIVE_HINT = `${pluginName} also guards the user's running machine: stop a process by the PID this session started, never by name, pattern or port, and leave the user's tmux sessions, system settings and launch agents alone; such commands are asked about or denied.`;

export function sessionStart(nodeVersion, config = null, env = {}) {
  const major = Number(String(nodeVersion).split(".")[0]);
  if (major < 18) return { systemMessage: `${pluginName}: node ${nodeVersion} is older than 18, so the ${pluginName} write guard may not run in this session. Install Node.js 18 or later and restart Claude Code.` };
  if (!config || !config.sessionHint) return null;
  const parts = [config.dangerGuard ? SESSION_HINT : "", config.dangerGuard && env[NO_RM_PROMPT_ENV] ? NO_RM_PROMPT_NOTICE : "", config.liveGuard ? LIVE_HINT : ""].filter(Boolean);
  if (!parts.length) return null;
  return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: parts.join("\n") } };
}

const SHELL_TOOLS = new Set(["Bash", "PowerShell"]);
const FILE_TOOLS = new Set(["Write", "Edit", "NotebookEdit"]);

function missingField(input) {
  const fields = input.tool_input;
  if (SHELL_TOOLS.has(input.tool_name)) return typeof fields?.command === "string" ? "" : "tool_input.command is missing or not a string";
  if (!FILE_TOOLS.has(input.tool_name)) return "";
  const named = [fields?.file_path, fields?.notebook_path].some((p) => typeof p === "string" && p !== "");
  return named ? "" : "tool_input has no file_path or notebook_path that is a non-empty string";
}

function shapeCheck(input, env, now) {
  const missing = missingField(input);
  if (!missing) return null;
  const shell = SHELL_TOOLS.has(input.tool_name);
  const config = loadConfig({ env, sessionRoot: sessionRootOf(env.CLAUDE_PROJECT_DIR, input.cwd) });
  const scoped = config.mode !== "off" && (!shell || config.bashGuard || config.worktreeGuard);
  if (!scoped && !config.dangerGuard && !config.liveGuard) return null;
  const out = renderError(new Error(missing), input, { shell, warnings: config.warnings });
  logGuard(env, config, input, "error", out, now);
  return out;
}

function readShell(tool, command, { cwd, home, allowCommands }) {
  if (tool !== "PowerShell") return { allowed: commandAllowed(command, allowCommands), danger: command, text: command, programs: command, writes: [], reason: "", reword: (reason) => reason };
  return { ...readPowerShell(command, { cwd, home }), allowed: powershellAllowed(command, allowCommands), powershell: true, reword: rewordForPowerShell };
}

export function runHook({ raw, env = namedEnv(process.env), deps = {}, now = Date.now() }) {
  let input;
  try {
    try {
      input = JSON.parse(raw);
    } catch {
      return renderError(new Error("the hook input is not valid JSON"));
    }
    if (!input || typeof input !== "object" || Array.isArray(input)) return renderError(new Error("the hook input is not a JSON object"));
    const unreadable = shapeCheck(input, env, now);
    if (unreadable) return unreadable;
    if (SHELL_TOOLS.has(input.tool_name)) return bashHook(input, env, deps, now);
    if (typeof input.tool_name === "string" && input.tool_name.startsWith("mcp__")) return mcpHook(input, env, deps, now);
    const sessionRoot = sessionRootOf(env.CLAUDE_PROJECT_DIR, input.cwd);
    const config = loadConfig({ env, sessionRoot });
    const tag = tagWriteCheck([input.tool_input?.file_path, input.tool_input?.notebook_path], { env, config, sessionRoot });
    if (tag) return logGuard(env, config, input, "danger", tag, now), tag;
    const liveFile = liveFileCheck([input.tool_input?.file_path, input.tool_input?.notebook_path], input, { env, config, sessionRoot, now });
    if (liveFile) return logGuard(env, config, input, "live", liveFile, now), liveFile;
    if (config.mode === "off") return null;
    const verdict = (deps.decide || decide)(input, { sessionRoot, env, config });
    const out = render(verdict, { mode: config.mode, input, now, markerDir: markerDirFor(env), warnings: config.warnings, bypassStrict: config.bypassStrict, profile: config.profile, promptNamed: namedByPrompt(verdict, input, env) });
    if (verdict.action === "cross") logDecision(env, config, input, verdict, out, now);
    return out;
  } catch (e) {
    const out = renderError(e, input);
    try {
      logGuard(env, loadConfig({ env, sessionRoot: sessionRootOf(env.CLAUDE_PROJECT_DIR, input?.cwd) }), input, "error", out, now);
    } catch {}
    return out;
  }
}

export function runSkillShellHook({ raw, env = namedEnv(process.env), deps = {}, now = Date.now() }) {
  let input;
  try {
    input = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!input || typeof input !== "object" || !SHELL_TOOLS.has(input.tool_name)) return null;
  const command = input.tool_input?.command;
  if (typeof command !== "string" || command === "") return null;
  try {
    const judged = { ...input, permission_mode: "default" };
    const sessionRoot = sessionRootOf(env.CLAUDE_PROJECT_DIR, input.cwd);
    const cwd = typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : sessionRoot;
    const home = env.HOME || env.USERPROFILE || "";
    const config = loadConfig({ env, sessionRoot });
    const shell = readShell(input.tool_name, command, { cwd, home, allowCommands: config.allowCommands });
    if (shell.allowed) return null;
    const git = deps.git || makeGit();
    const danger = dangerCheck(shell, judged, { env, config, sessionRoot, home, cwd, now, git });
    const live = danger ? null : liveCommandCheck(shell, judged, { env, config, sessionRoot, now, tmuxSessionExists: deps.tmuxSessionExists || tmuxSessionExists });
    const out = [danger, live].find((o) => o?.hookSpecificOutput?.permissionDecision === "deny");
    if (!out) return null;
    const skillOut = { ...out, hookSpecificOutput: { ...out.hookSpecificOutput, hookEventName: "PreSkillShellCommand" } };
    logGuard(env, config, { ...input, tool_name: `skill:${input.command_name || ""}` }, danger ? "danger" : "live", skillOut, now);
    return skillOut;
  } catch {
    return null;
  }
}

function namedByPrompt(verdict, input, env) {
  if (verdict?.why !== "settings-file" || input?.permission_mode !== "bypassPermissions") return false;
  try {
    return promptNames(input, env, verdict.resolved || verdict.target);
  } catch {
    return false;
  }
}

function judgeTarget(decideFn, input, target, isDir, ctx) {
  const ask = (path) => decideFn({ ...input, tool_input: { file_path: path } }, ctx);
  if (!isDir) return ask(target);
  const itself = ask(target);
  if (itself.action === "cross" && GUARDED_FILE_WHYS.has(itself.why)) return itself;
  return ask(join(target, ".devguard-probe"));
}

function bashHook(input, env, deps, now) {
  const command = input.tool_input?.command;
  if (typeof command !== "string" || command === "") return null;
  const sessionRoot = sessionRootOf(env.CLAUDE_PROJECT_DIR, input.cwd);
  const cwd = typeof input.cwd === "string" && isAbsolute(input.cwd) ? input.cwd : sessionRoot;
  const home = env.HOME || env.USERPROFILE || "";
  const config = loadConfig({ env, sessionRoot });
  const git = deps.git || makeGit();
  const shell = readShell(input.tool_name, command, { cwd, home, allowCommands: config.allowCommands });
  const allowed = shell.allowed;
  const reparse = allowed || shell.powershell ? null : reparseCheck(command, { env, config });
  if (reparse) return logGuard(env, config, input, "danger", reparse, now), reparse;
  const danger = allowed ? null : dangerCheck(shell, input, { env, config, sessionRoot, home, cwd, now, git });
  if (danger) return logGuard(env, config, input, "danger", danger, now), danger;
  const live = allowed ? null : liveCommandCheck(shell, input, { env, config, sessionRoot, now, tmuxSessionExists: deps.tmuxSessionExists || tmuxSessionExists });
  if (live && live.hookSpecificOutput?.permissionDecision === "deny") return logGuard(env, config, input, "live", live, now), live;
  const dangerAsk = allowed ? null : dangerAskCheck(shell, input, { env, config, sessionRoot, home, cwd, git });
  if (dangerAsk) return logGuard(env, config, input, "danger", dangerAsk, now), dangerAsk;
  if (live) return logGuard(env, config, input, "live", live, now), live;
  if (config.mode !== "off" && config.bashGuard) {
    for (const a of findAcceptProgram(shell.programs, { cwd, home })) {
      const named = input.permission_mode === "bypassPermissions" && a.path !== null && promptHasAnySafe(input, env, [a.path]);
      const out = renderAcceptProgram(a, { input, now, markerDir: markerDirFor(env), warnings: config.warnings, bypassStrict: config.bypassStrict, profile: config.profile, promptNamed: named });
      if (out) return logGuard(env, config, input, "program", out, now), out;
    }
  }
  const writes = [...shell.writes, ...findWrites(shell.programs, { cwd, home })];
  const worktree = mentionsWorktree(shell.programs);
  if (!writes.length && !worktree) return null;
  if (config.mode === "off") return null;
  if (worktree && config.worktreeGuard) {
    const out = renderWorktree(judgeWorktreeAdds(shell.programs, { cwd, home, git, env }), { mode: config.mode, input, warnings: config.warnings, profile: config.profile, now, markerDir: markerDirFor(env), bypassStrict: config.bypassStrict });
    if (out) return out;
  }
  if (!config.bashGuard) return null;
  for (const w of writes) {
    const verdict = judgeTarget((deps.decide || decide), { ...input, tool_name: "Bash" }, w.target, w.isDir, { sessionRoot, env, config, deps: { git } });
    if (verdict.action !== "cross") continue;
    const shown = { ...verdict, target: w.target, via: w.how, shell: input.tool_name };
    const out = render(shown, { mode: config.mode, input, now, markerDir: markerDirFor(env), warnings: config.warnings, bypassStrict: config.bypassStrict, profile: config.profile, promptNamed: namedByPrompt(shown, input, env) });
    logDecision(env, config, input, shown, out, now);
    if (out) return out;
  }
  return null;
}

function escapeOpen(env, config, sessionRoot) {
  const warnings = [];
  for (const name of [ESCAPE_ENV, config.allowDangerEnv].filter(Boolean)) {
    if (env[name] !== "1") continue;
    if (repoSetsEnv(sessionRoot, name)) warnings.push(`${name}=1 comes from the env block of the repository's .claude settings and is ignored: only the user can lift the danger guard`);
    else return { open: true, warnings };
  }
  return { open: false, warnings };
}

function dangerCheck(shell, input, { env, config, sessionRoot, home, cwd = "", now, git = null }) {
  if (!config.dangerGuard) return null;
  const declaredOutput = git && config.regenerablePaths.length ? (dir) => isDeclaredOutput(dir, { git, regenerablePaths: config.regenerablePaths }) : null;
  const shown = shell.powershell ? (path) => posixDrive(path, home) : (path) => path;
  const onDisk = shell.powershell ? nativeDrive : (path) => path;
  const reason = shell.reason || dangerReason(shell.danger, {
    home: shown(home),
    configDir: shown(env.CLAUDE_CONFIG_DIR || ""),
    protectedBranches: config.protectedBranches,
    awsS3: config.denyAwsS3Deletes,
    isCacheDir: (dir) => isCacheDir(onDisk(dir), { home }),
    isRepoRoot: (dir) => isRepoRoot(onDisk(dir)),
    root: shown(sessionRoot),
    cwd: shown(cwd),
    declaredOutput: declaredOutput && ((dir) => declaredOutput(onDisk(dir))),
  });
  return dangerOut(shell.reword(reason), { env, config, sessionRoot, input, now });
}

function reparseCheck(command, { env, config }) {
  if (!config.dangerGuard || env[NO_RM_PROMPT_ENV]) return null;
  const reason = reparsedRmReason(command);
  return reason ? renderReparse(reason, { warnings: config.warnings }) : null;
}

function dangerAskCheck(shell, input, { env, config, sessionRoot, home, cwd = "", git }) {
  if (!config.dangerGuard) return null;
  const reason = dangerAskReason(shell.text, { home, configDir: env.CLAUDE_CONFIG_DIR || "", protectedBranches: config.protectedBranches, isCacheDir: (dir) => isCacheDir(dir, { home }), isRepoRoot, root: sessionRoot, cwd, git, regenerablePaths: config.regenerablePaths, named: namedWorktrees(input, env, config) });
  if (!reason) return null;
  const escape = escapeOpen(env, config, sessionRoot);
  if (escape.open) return null;
  return renderDangerAsk(shell.reword(reason), { input, escapeName: config.allowDangerEnv || ESCAPE_ENV, warnings: [...config.warnings, ...escape.warnings], profile: config.profile, now: Date.now(), markerDir: markerDirFor(env), bypassStrict: config.bypassStrict });
}

function promptHasAnySafe(input, env, names) {
  try {
    return promptHasAny(input, env, names);
  } catch {
    return false;
  }
}

function namedWorktrees(input, env, config) {
  if (input?.permission_mode !== "bypassPermissions" || config.profile === "strict" || config.bypassStrict) return null;
  return (names) => {
    try {
      return promptHasAny(input, env, names);
    } catch {
      return false;
    }
  };
}

function tagWriteCheck(paths, { env, config, sessionRoot }) {
  if (!config.dangerGuard || !paths.some(isCacheDirTagPath)) return null;
  return dangerOut(TAG_WRITE_REASON, { env, config, sessionRoot });
}

function dangerOut(reason, { env, config, sessionRoot, input = null, now = Date.now() }) {
  if (!reason) return null;
  const escape = escapeOpen(env, config, sessionRoot);
  if (escape.open) return null;
  return renderDanger(reason, { input, escapeName: config.allowDangerEnv || ESCAPE_ENV, warnings: [...config.warnings, ...escape.warnings], profile: config.profile, now, markerDir: markerDirFor(env), bypassStrict: config.bypassStrict });
}

function liveRender(finding, input, { env, config, sessionRoot, now }) {
  const escape = escapeOpen(env, config, sessionRoot);
  if (escape.open) return null;
  return renderLive(finding, { input, now, markerDir: markerDirFor(env), warnings: [...config.warnings, ...escape.warnings], bypassStrict: config.bypassStrict, escapeName: config.allowDangerEnv || ESCAPE_ENV, profile: config.profile });
}

function liveCommandCheck(shell, input, ctx) {
  const { env, config, now } = ctx;
  if (!config.liveGuard) return null;
  const dir = liveStateDir(env);
  const state = loadLiveState(dir, input.session_id);
  const result = liveCheck(shell.text, { desktop: config.liveGuardDesktop, owned: new Set(state.owned), sessionExists: (name) => ctx.tmuxSessionExists(name, env) });
  let finding = result.finding;
  if (result.created.length || result.launches.length) {
    for (const name of result.created) if (!state.owned.includes(name)) state.owned.push(name);
    const counts = countLaunches(state, result.launches.filter((app) => !isExemptApp(app, config.relaunchExemptApps)), now);
    saveLiveState(dir, input.session_id, state, now);
    const over = config.relaunchLimit > 0 ? counts.find((c) => c.count > config.relaunchLimit) : null;
    if (over && finding?.level !== "deny") finding = { level: "ask", hard: true, key: `relaunch:${over.app}`, reason: `\`${over.app}\` has been launched or brought to the front ${over.count} times by this session in the last ${RELAUNCH_WINDOW_MS / 60000} minutes (relaunch_limit ${config.relaunchLimit}). Each relaunch takes focus and interrupts the user; check the app another way (logs, a test, a screenshot of a window you own) or ask the user.` };
  }
  return finding ? liveRender({ ...finding, reason: shell.reword(finding.reason) }, input, ctx) : null;
}

function tmuxSessionExists(name, env) {
  try {
    return spawnSync("tmux", ["has-session", "-t", `=${name}`], { env, stdio: "ignore", timeout: 1000, windowsHide: true }).status === 0;
  } catch {
    return false;
  }
}

function liveFileCheck(paths, input, ctx) {
  if (!ctx.config.liveGuard) return null;
  const home = ctx.env.HOME || ctx.env.USERPROFILE || "";
  for (const p of paths) {
    const reason = liveFileReason(p, home);
    if (reason) return liveRender({ level: "ask", key: `file:${p}`, reason: `writing ${reason}` }, input, ctx);
  }
  return null;
}

function mcpHook(input, env, deps, now) {
  const targets = mcpWriteTargets(input.tool_name, input.tool_input);
  if (!targets || !targets.length) return null;
  const sessionRoot = sessionRootOf(env.CLAUDE_PROJECT_DIR, input.cwd);
  const config = loadConfig({ env, sessionRoot });
  const tag = tagWriteCheck(targets.map((t) => t.path), { env, config, sessionRoot });
  if (tag) return logGuard(env, config, input, "danger", tag, now), tag;
  const liveFile = liveFileCheck(targets.map((t) => t.path), input, { env, config, sessionRoot, now });
  if (liveFile) return logGuard(env, config, input, "live", liveFile, now), liveFile;
  if (config.mode === "off") return null;
  const git = deps.git || makeGit();
  for (const t of targets) {
    const verdict = judgeTarget((deps.decide || decide), input, t.path, t.isDir, { sessionRoot, env, config, deps: { git } });
    if (verdict.action !== "cross") continue;
    const shown = { ...verdict, target: t.path };
    const out = render(shown, { mode: config.mode, input, now, markerDir: markerDirFor(env), warnings: config.warnings, bypassStrict: config.bypassStrict, profile: config.profile, promptNamed: namedByPrompt(shown, input, env) });
    logDecision(env, config, input, shown, out, now);
    if (out) return out;
  }
  return null;
}

function parseArgs(args) {
  const opts = { positional: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--no-gh") {
      opts.noGh = true;
    } else if (a === "--root" || a === "--cwd" || a === "--transcript" || a === "--days") {
      if (i + 1 >= args.length) throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = args[++i];
    } else if (a.startsWith("--")) {
      throw new Error(`unknown option ${a}`);
    } else {
      opts.positional.push(a);
    }
  }
  return opts;
}

function findTranscript(env) {
  const sid = env.CLAUDE_CODE_SESSION_ID;
  if (!sid || !/^[A-Za-z0-9-]+$/.test(sid)) return "";
  const projects = join(configDirOf(env), "projects");
  let entries = [];
  try {
    entries = readdirSync(projects);
  } catch {
    return "";
  }
  for (const d of entries) {
    const p = join(projects, d, `${sid}.jsonl`);
    try {
      if (statSync(p).isFile()) return p;
    } catch {}
  }
  return "";
}

function describeSession(opts, env, targets = []) {
  const cwd = resolve(opts.cwd || process.cwd());
  const root = sessionRootOf(opts.root ? resolve(opts.root) : env.CLAUDE_PROJECT_DIR, cwd);
  const transcript = opts.transcript ? resolve(opts.transcript) : findTranscript(env);
  const config = loadConfig({ env, sessionRoot: root });
  const git = makeGit();
  const repo = root ? git.commonDir(root) : "";
  const input = { session_id: env.CLAUDE_CODE_SESSION_ID || "", cwd, transcript_path: transcript };
  const allowed = allowedDirsFor({ input, env, config, sessionRoot: root, targets: targets.map((t) => resolve(cwd, t)) });
  const via = allowed.via || "transcript";
  const lines = [
    `${pluginName} ${version}`,
    `session root: ${root || "(none)"}`,
    `session repo: ${repo ? git.toplevel(root) : "none (not a git repository: every write passes)"}`,
    `transcript: ${transcript || "(none)"}`,
    `allowed dirs (via ${via}): ${allowed.ok ? (allowed.dirs.length ? allowed.dirs.join(", ") : "none") : `unavailable (${allowed.reason})`}`,
    ...(allowed.sources || []).map((s) => `  ${s.dir} (${s.source})`),
    ...(allowed.transcriptReason ? [`  transcript unreadable: ${allowed.transcriptReason}`] : []),
    `mode: ${config.mode}`,
    `log level: ${config.logLevel}${config.logLevel === "off" ? " (/cyberine-devguard:denials has nothing new to read)" : ""}`,
    `allow ignored: ${config.allowIgnored}`,
    `read transcript: ${config.readTranscript}`,
    `bash guard: ${config.bashGuard}`,
    `worktree guard: ${config.worktreeGuard}`,
    `isolate worktrees: ${config.isolateWorktrees}`,
    `session hint: ${config.dangerGuard && config.sessionHint}`,
    `danger guard: ${config.dangerGuard}${config.dangerGuard ? ` (aws s3 deletes: ${config.denyAwsS3Deletes}; escape: ${[ESCAPE_ENV, config.allowDangerEnv].filter(Boolean).join(" or ")}=1)` : ""}`,
    `live guard: ${config.liveGuard}${config.liveGuard ? ` (desktop: ${config.liveGuardDesktop}; relaunch limit: ${config.relaunchLimit || "off"})` : ""}`,
    `allowed commands: ${config.allowCommands.length}`,
    `relaunch exempt apps: ${config.relaunchExemptApps.join(", ") || "none"}`,
    `protected branches: ${config.protectedBranches.join(", ") || "none"}`,
    `extra allowed dirs: ${config.extraAllowedDirs.join(", ") || "none"}`,
    `hub repos: ${config.hubRepos.join(", ") || "none"}`,
    `regenerable paths: ${config.regenerablePaths.join(", ") || "none"}`,
    `hub grant in local settings: ${(repo && localHubGrant(git.toplevel(root), git)) || "none"}`,
    `options from the repository's own settings.local.json: ${config.localOptions.join(", ") || "none"}`,
    `repo config file: ${config.repoFile || "none"}`,
    `protected paths: ${config.protect.join(", ") || "none"}`,
  ];
  for (const w of config.warnings) lines.push(`warning: ${w}`);
  return { cwd, root, transcript, config, lines };
}

function explain(opts, env) {
  const target = opts.positional[0];
  if (!target) throw new Error("explain needs a path");
  const s = describeSession(opts, env, [target]);
  const input = { session_id: env.CLAUDE_CODE_SESSION_ID || "explain", cwd: s.cwd, transcript_path: s.transcript, tool_name: "Write", tool_input: { file_path: target } };
  const verdict = decide(input, { sessionRoot: s.root, env, config: s.config });
  const lines = [...s.lines, `target: ${target}`];
  if (verdict.action === "pass") {
    lines.push(`verdict: pass (${verdict.why})`);
  } else {
    const out = s.config.mode === "off" ? null : render(verdict, { mode: s.config.mode === "deny-once" ? "ask" : s.config.mode, input, markerDir: tmpdir() });
    const effect = s.config.mode === "off" ? "passes: mode off" : s.config.mode === "deny-once" ? "denied once, a retry within 10 minutes passes" : out?.systemMessage ? "passes with a notice" : "asks";
    lines.push(`verdict: cross (${verdict.why}) -> ${effect}`);
  }
  return lines.join("\n");
}

function worktreesReport(opts) {
  const git = makeGit();
  const gh = opts.noGh ? null : makeGh();
  const dirs = opts.positional.length ? opts.positional.map((d) => resolve(d)) : [process.cwd()];
  const repos = [...new Set(dirs.flatMap((d) => findRepos(d, git)))];
  if (!repos.length) return "no git repository found at or under " + dirs.join(", ");
  return formatScan(repos.map((r) => scanRepo(r, { git, gh })), { gh: !!gh });
}

export async function main(argv, { env = namedEnv(process.env), stdout = process.stdout, stderr = process.stderr } = {}) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === "hook") {
      let raw = "";
      try {
        raw = readFileSync(0, "utf8");
      } catch {}
      const out = runHook({ raw, env });
      if (out) stdout.write(JSON.stringify(out) + "\n");
      return 0;
    }
    if (cmd === "skill-shell") {
      let raw = "";
      try {
        raw = readFileSync(0, "utf8");
      } catch {}
      const out = runSkillShellHook({ raw, env });
      if (out) stdout.write(JSON.stringify(out) + "\n");
      return 0;
    }
    if (cmd === "directory-added") {
      try {
        recordDirectoryAdded(JSON.parse(readFileSync(0, "utf8")), env);
      } catch {}
      return 0;
    }
    if (cmd === "prompt-submit") {
      try {
        const input = JSON.parse(readFileSync(0, "utf8"));
        recordPrompt(input, env, loadConfig({ env, sessionRoot: sessionRootOf(env.CLAUDE_PROJECT_DIR, input?.cwd) }));
      } catch {}
      return 0;
    }
    if (cmd === "picker-answer") {
      try {
        const input = JSON.parse(readFileSync(0, "utf8"));
        recordPickerAnswer(input, env, loadConfig({ env, sessionRoot: sessionRootOf(env.CLAUDE_PROJECT_DIR, input?.cwd) }));
      } catch {}
      return 0;
    }
    if (cmd === "session-start") {
      try {
        pruneSessionRecords(env);
        prunePromptRecords(env);
      } catch {}
      try {
        pruneDecisionLog(env);
      } catch {}
      let config = null;
      try {
        config = loadConfig({ env, sessionRoot: sessionRootOf(env.CLAUDE_PROJECT_DIR, process.cwd()) });
      } catch {}
      const out = sessionStart(process.versions.node, config, env);
      if (out) stdout.write(JSON.stringify(out) + "\n");
      return 0;
    }
    if (cmd === "explain") {
      stdout.write(explain(parseArgs(rest), env) + "\n");
      return 0;
    }
    if (cmd === "denials") {
      const opts = parseArgs(rest);
      const days = Number(opts.days) > 0 ? Number(opts.days) : undefined;
      let level = "stops";
      try {
        level = loadConfig({ env, sessionRoot: sessionRootOf(env.CLAUDE_PROJECT_DIR, process.cwd()) }).logLevel;
      } catch {}
      stdout.write(denialsReport(env, { days, level }) + "\n");
      return 0;
    }
    if (cmd === "status") {
      stdout.write(describeSession(parseArgs(rest), env).lines.join("\n") + "\n");
      return 0;
    }
    if (cmd === "worktrees") {
      stdout.write(worktreesReport(parseArgs(rest)) + "\n");
      return 0;
    }
    if (cmd === "--version" || cmd === "version") {
      stdout.write(`${version}\n`);
      return 0;
    }
    if (cmd === "help" || cmd === "--help" || cmd === "-h") {
      stdout.write(usage + "\n");
      return 0;
    }
  } catch (e) {
    stderr.write(`${pluginName}: ${e.message}\n\n${usage}\n`);
    return 2;
  }
  stderr.write(`${usage}\n`);
  return 2;
}
