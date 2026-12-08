import { basename } from "node:path";
import { parseCommands } from "./bashguard.mjs";

const SUBCOMMAND = "accept-program";

function isClaudeWord(w) {
  return !w.dynamic && /^claude(\.exe)?$/.test(basename(w.text));
}

export function findAcceptProgram(command, { cwd, home }) {
  if (typeof command !== "string" || !command.includes(SUBCOMMAND)) return [];
  const found = [];
  for (const seg of parseCommands(command, { cwd, home })) {
    const w = seg.words;
    if (!w.length || !isClaudeWord(w[0])) continue;
    const sub = w.findIndex((x, i) => i > 0 && !x.dynamic && x.text === SUBCOMMAND);
    if (sub < 0) continue;
    const rest = w.slice(sub + 1).filter((x) => x.dynamic || !x.text.startsWith("-"));
    if (!rest.length) continue;
    const arg = rest[0];
    found.push({ path: arg.dynamic ? null : arg.text, raw: arg.text });
  }
  return found;
}
