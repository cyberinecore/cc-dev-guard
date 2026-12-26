import { isAbsolute, join, normalize, resolve } from "node:path";
import { homeOf } from "./allowances.mjs";
import { realPathOr, resolveDir, resolveThroughAncestor, stripTrailingSep } from "./paths.mjs";

const HOME_FOLDERS = ["Desktop", "Documents", "Downloads", "Pictures", "Movies", "Music", "Library/Mobile Documents", "Library/CloudStorage", "Library/Containers", "Library/Group Containers", "Library/Mail", "Library/Messages", "Library/Safari"];

// DECISION: the privacy folder check is limited to darwin, not applied on every platform, because only macOS prompts for these folders and a skipped realpath can turn a pass into an ask.

function homesOf(env) {
  const home = homeOf(env);
  return [...new Set([home, realPathOr(home)])];
}

export function privacyFolder(path, homes) {
  if (typeof path !== "string" || !isAbsolute(path)) return "";
  const p = stripTrailingSep(normalize(path)).toLowerCase() + "/";
  for (const folder of HOME_FOLDERS) if (homes.some((h) => p.startsWith(join(h, folder).toLowerCase() + "/"))) return folder;
  return /^\/volumes\/[^/]+(?=\/)/.exec(p)?.[0] || "";
}

function commandNames(command, folder, { cwd, homes }) {
  const text = command.replace(/["'\\]/g, "").replace(/\$HOME\b|\$\{HOME\}|~(?=\/)/g, () => homes[0]);
  const spelled = folder.startsWith("/") ? [folder] : homes.map((h) => join(h, folder));
  if (spelled.some((f) => text.toLowerCase().includes(f.toLowerCase()))) return true;
  return text.split(/[\s;|&()<>=`]+/).some((word) => word !== "" && privacyFolder(isAbsolute(cwd) ? resolve(cwd, word) : word, homes) === folder);
}

export function privacyFilter({ env = {}, platform = process.platform, sessionRoot = "", targets = [], cwd = "", command = "" }) {
  if (platform !== "darwin") return { closed: () => false, resolve: resolveDir };
  const homes = homesOf(env);
  const open = new Map();
  const isOpen = (folder) => {
    const at = (p) => privacyFolder(p, homes) === folder;
    if (at(sessionRoot) || (command && (at(cwd) || commandNames(command, folder, { cwd, homes })))) return true;
    const absolute = targets.filter((t) => typeof t === "string" && t !== "" && !t.includes("\u0000")).map((t) => (isAbsolute(t) ? t : isAbsolute(cwd) ? join(cwd, t) : "")).filter(Boolean);
    return absolute.some((t) => at(t) || at(resolveThroughAncestor(t)?.resolved));
  };
  const closed = (path) => {
    const folder = privacyFolder(path, homes);
    if (!folder) return false;
    if (!open.has(folder)) open.set(folder, isOpen(folder));
    return !open.get(folder);
  };
  return { closed, resolve: (dir) => (closed(dir) ? stripTrailingSep(normalize(dir)) : resolveDir(dir)) };
}
