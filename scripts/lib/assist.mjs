import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

export const HOLD_NOTE = "The guard cannot tell whether anything here is still needed.";
export const isHold = (reason) => typeof reason === "string" && reason.includes(HOLD_NOTE);

const RECENT_MS = 24 * 60 * 60 * 1000;
const WALK_LIMIT = 20000;
const REPO_SEARCH_DEPTH = 3;
const REPO_SEARCH_LIMIT = 5000;
const HOME_DATA = new Set([".ssh", ".aws", ".gnupg", ".config", ".claude", ".claude-profiles", ".kube", ".docker", ".local"]);
const HOME_CACHES = ["Library/Caches", "Library/Logs", "Library/Developer/Xcode", "Library/Developer/CoreSimulator/Caches", ".cache"];
const reGlob = /[*?[{]/;

const listed = (items, max = 5) => items.slice(0, max).map((x) => `\`${x}\``).join(", ") + (items.length > max ? ` and ${items.length - max} more` : "");
const real = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const inside = (p, dir) => dir !== "" && p.toLowerCase().startsWith(dir.toLowerCase().replace(/\/+$/, "") + "/");

function lstatOr(p) {
  try {
    return lstatSync(p);
  } catch (e) {
    return e?.code === "ENOENT" || e?.code === "ENOTDIR" ? null : undefined;
  }
}

function allRecent(path, now) {
  const stack = [path];
  let seen = 0;
  try {
    while (stack.length) {
      const cur = stack.pop();
      if (++seen > WALK_LIMIT) return false;
      const st = lstatSync(cur);
      if (!(st.birthtimeMs > 0) || now - st.birthtimeMs > RECENT_MS) return false;
      if (st.isDirectory()) for (const name of readdirSync(cur)) stack.push(join(cur, name));
    }
    return true;
  } catch {
    return false;
  }
}

function heldRepo(path) {
  const stack = [[path, 0]];
  let seen = 0;
  while (stack.length) {
    const [cur, depth] = stack.pop();
    let entries = [];
    try {
      entries = readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    if (entries.some((e) => e.name === ".git" && e.isDirectory())) return cur;
    if (depth >= REPO_SEARCH_DEPTH) continue;
    for (const e of entries) {
      if (++seen > REPO_SEARCH_LIMIT) return "";
      if (e.isDirectory() && e.name !== "node_modules") stack.push([join(cur, e.name), depth + 1]);
    }
  }
  return "";
}

function ownerData(path, home) {
  const rel = inside(path, home) ? path.slice(home.length + 1) : path;
  const segs = rel.split("/").filter(Boolean);
  const last = segs[segs.length - 1] || "";
  if (/^\.env(\.|$)/.test(last)) return { hard: true, seg: last };
  if (last === ".local" || last === ".claude" || (last === "settings.local.json" && segs[segs.length - 2] === ".claude")) return { hard: true, seg: last };
  return segs.includes(".local") ? { hard: false, seg: ".local" } : null;
}

export function judgeDelete(shown, abs, { home = "", root = "", remote = false, partial = false, slash = false, now = Date.now() }) {
  const what = `recursive delete of \`${shown}\``;
  const hold = (why) => `${what} ${why}. ${HOLD_NOTE}`;
  const wipesAll = /\/\*+$/.test(abs);
  const path = abs.replace(/\/\*+$/, "").replace(/\/+$/, "") || "/";
  const segs = path.split("/").filter(Boolean);
  const top = root.replace(/\/+$/, "");
  const globbed = reGlob.test(path);
  const literal = globbed ? path.slice(0, path.search(reGlob)).replace(/\/[^/]*$/, "") || "/" : path;
  const literalSegs = literal.split("/").filter(Boolean);
  if (segs.length < 2 || (globbed && literalSegs.length < 2) || /^\/(Users|home)\/[^/]+$/.test(path) || (home && same(path, home))) return `${what} is denied: it reaches a system folder or a whole home folder.`;
  if (segs[segs.length - 1] === ".git") return partial ? hold("removes files inside a repository's history") : `${what} is denied (it destroys the repository's history).`;
  const data = ownerData(path, home);
  const inRoot = top !== "" && (inside(path, top) || inside(path, real(top)));
  if (remote) {
    if (data?.hard) return `${what} is denied: \`${data.seg}\` holds data no commit keeps.`;
    return hold("runs where the guard cannot look at the files (another host, a container or a nested command)");
  }
  if (partial && (inRoot || (top && (same(path, top) || same(path, real(top)))))) return data ? hold(`reaches \`${data.seg}\`, which holds data no commit keeps`) : "";
  if (!partial && top && (same(path, top) || inside(top, path) || same(path, real(top)) || inside(real(top), path))) return `${what} is denied: it holds the repository this session works in.`;
  if (globbed) {
    if (home && same(literal, home)) return `${what} is denied: the pattern reaches every matching folder of the home folder.`;
    if (inRoot && !data) return /(^|\/)\.[*?[][^/]*$/.test(path) ? hold("uses a pattern that also matches `.git` and `.env`") : "";
    return hold("uses a pattern outside this session's repository or under `.local`");
  }
  const st = lstatOr(path);
  if (st === null) return "";
  if (st?.isSymbolicLink() && !wipesAll && !slash) return "";
  if (st?.isSymbolicLink() && real(path) !== path) return judgeDelete(shown, real(path) + (wipesAll ? "/*" : ""), { home, root, remote, partial, now });
  if (data?.hard) return partial ? hold(`reaches \`${data.seg}\`, which holds data no commit keeps`) : `${what} is denied: \`${data.seg}\` holds data no commit keeps (credentials, notes, local settings).`;
  const homeEntry = home && same(dirname(path), home) ? path.slice(home.length + 1) : "";
  const homeMain = homeEntry !== "" && (!homeEntry.startsWith(".") || HOME_DATA.has(homeEntry));
  if (!HOME_DATA.has(homeEntry) && !inRoot && allRecent(path, now)) return "";
  if (homeMain) return partial ? hold("reaches a main folder of the home folder") : `${what} is denied: it is a main folder of the home folder.`;
  if (/^\/Volumes\/[^/]+$/.test(path)) return `${what} is denied: it is a whole volume.`;
  if (inRoot && !data) {
    return existsSync(join(path, ".git")) && lstatOr(join(path, ".git"))?.isDirectory() ? hold("removes a git repository with its history") : "";
  }
  if (home && HOME_CACHES.some((c) => inside(path, join(home, c)))) return "";
  if (!data) {
    const repo = heldRepo(path);
    if (repo) return partial ? hold(`reaches the git repository \`${repo}\``) : `${what} is denied: it holds the git repository \`${repo}\` with its history.`;
  }
  if (allRecent(path, now)) return "";
  return hold(data ? `is inside \`${data.seg}\`, which no commit keeps, and holds files older than a day` : "is outside this session's repository and holds files older than a day");
}

const reRemote = /^\s*(?:(?:sudo|time|nohup|command|exec|env)\s+|timeout\s+(?:-\S+\s+)*\S+\s+)*(?:ssh|mosh|gcloud\s+compute\s+ssh|(?:docker|podman|nerdctl|kubectl|docker-compose|podman-compose)(?:\s+compose)?\s+(?:\S+\s+)*?(?:exec|run))(?=\s|$)/;
export const isRemoteCommand = (text) => reRemote.test(text);

export function judgeDiscard(words, base, git, added = false) {
  const what = `\`git ${words.slice(0, 6).join(" ")}\``;
  const unsure = `${what} may discard uncommitted work: the guard could not look at the repository it runs in. ${HOLD_NOTE}`;
  if (!base || !git) return unsure;
  const [sub, ...args] = words;
  if (sub === "clean") {
    if (args.some((a) => a === "--dry-run" || /^-[a-zA-Z]*n/.test(a))) return "";
    if (args.some((a, i) => /[$`]/.test(a) || (a.startsWith("-") && !/^-[dfxXq]+$|^--force$|^--quiet$|^--$|^-e$|^--exclude=/.test(a) && args[i - 1] !== "-e"))) return unsure;
    const gone = git.cleanPreview(base, args);
    if (gone === null) return unsure;
    return gone.length ? { files: gone, text: (files) => `${what} deletes files no commit holds (${listed(files)}). ${args.some((a) => /^-[a-z]*x/i.test(a)) ? "Move them out first" : "Run \`git stash -u\` first"}, or remove by name only what may go.` } : "";
  }
  const dirty = git.dirtyFiles(base, added && sub === "reset", sub !== "reset" && args.includes(".") ? "." : "");
  if (dirty === null) return unsure;
  return dirty.length ? `${what} discards uncommitted changes in ${listed(dirty)}. Commit them or run \`git stash\` first, then run it again.` : "";
}

const SOFT_LIVE = /^(?:(?:pkill|killall)-name:|xargs-|fuser-k$|kill-port|kill-pgrep:|kill-subst:|kill-group:|osascript-quit:|launchctl-(?:start|stop|kill|kickstart)$|systemctl-|brew-services$)/;

export function keptLiveFinding(f) {
  if (f.level === "deny") return !/^(?:pkill|killall)-broad$/.test(f.key) || !/`[^`]*\s\$[^`]*`/.test(f.reason);
  return !SOFT_LIVE.test(f.key);
}
