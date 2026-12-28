import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { NAME, VERSION } from "./constants.mjs";

const reVersion = /^(\d+)\.(\d+)\.(\d+)$/;
const ownRoot = () => dirname(dirname(dirname(fileURLToPath(import.meta.url))));

function isNewer(a, b) {
  const x = reVersion.exec(a);
  const y = reVersion.exec(b);
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]);
  return false;
}

export function newerInstalled(root = ownRoot(), version = VERSION) {
  try {
    if (basename(root) !== version) return "";
    const parent = dirname(root);
    let best = "";
    for (const name of readdirSync(parent)) {
      if (!isNewer(name, best || version)) continue;
      const dir = join(parent, name);
      if (existsSync(join(dir, ".claude-plugin", "plugin.json")) && !existsSync(join(dir, ".orphaned_at"))) best = name;
    }
    return best;
  } catch {
    return "";
  }
}

export function withVersionNote(out, root, version = VERSION) {
  const reason = out?.hookSpecificOutput?.permissionDecisionReason;
  if (!reason) return out;
  const newer = newerInstalled(root, version);
  if (!newer) return out;
  const note = `This session still runs ${NAME} ${version}, and ${newer} is installed, which may already fix a wrong stop. Tell the user to run /reload-plugins in this session, or to restart it, to load ${newer}.`;
  return { ...out, hookSpecificOutput: { ...out.hookSpecificOutput, permissionDecisionReason: `${reason} ${note}` } };
}
