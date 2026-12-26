const reHeredoc = /(?<!<)<<(-?)\s*(['"]?)([A-Za-z_][\w.-]*)\2/g;
const reRmInText = /(^|[;&|\n])\s*(?:(?:do|then|else|\{|\(|!)\s+)*(?:sudo\s+)?rm\s+([^\n;&|]*)/g;
const reVarRootTarget = /^\$(?:[A-Za-z_]\w*|\{[A-Za-z_]\w*\})\/(?:$|\*|\$)/;
const REPARSE_BINS = new Set(["bash", "sh", "zsh", "dash", "ksh", "eval"]);
const PREFIX_BINS = new Set(["sudo", "env", "command", "builtin", "exec", "nohup", "time"]);

export const REPARSE_HINT = "Put a test payload or message that contains rm in a file with the Write tool and pass the path instead of inlining it in a Bash command.";

export function withoutHeredocBodies(cmd) {
  const lines = cmd.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    const docs = [...lines[i].matchAll(reHeredoc)];
    for (const m of docs) {
      for (let j = i + 1; j < lines.length; j++) {
        if ((m[1] === "-" ? lines[j].replace(/^\t+/, "") : lines[j]) === m[3]) {
          i = j;
          out.push(lines[j]);
          break;
        }
      }
    }
  }
  return out.join("\n");
}

function reparsesItsText(head) {
  const words = head.trim().split(/\s+/).filter(Boolean);
  let k = 0;
  while (k < words.length && (PREFIX_BINS.has(words[k]) || /^[A-Za-z_]\w*=/.test(words[k]))) k++;
  const bin = (words[k] || "").replace(/^.*\//, "");
  if (!REPARSE_BINS.has(bin)) return false;
  return bin === "eval" || words.slice(k + 1).some((w) => /^-[a-zA-Z]*c[a-zA-Z]*$/.test(w));
}

export function scanQuoting(cmd) {
  const strings = [];
  let group = false;
  let segStart = 0;
  let q = "";
  let start = 0;
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q === "'") {
      if (c === "'") {
        strings.push({ text: cmd.slice(start, i), reparsed: reparsesItsText(cmd.slice(segStart, start - 1)) });
        q = "";
      }
      continue;
    }
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "`") group = true;
    if (c === "$" && cmd[i + 1] === "(" && cmd[i + 2] !== "(") group = true;
    if (q === '"') {
      if (c === '"') {
        strings.push({ text: cmd.slice(start, i), reparsed: reparsesItsText(cmd.slice(segStart, start - 1)) });
        q = "";
      }
      continue;
    }
    if (c === "'" || c === '"') {
      q = c;
      start = i + 1;
      continue;
    }
    if (c === "(" && cmd[i + 1] !== "(" && cmd[i - 1] !== "(") group = true;
    if (c === "{" && cmd[i - 1] !== "$" && /^\s?$/.test(cmd[i + 1] || "") && /^[\s;&|(]?$/.test(cmd[i - 1] || "")) group = true;
    if (/[;&|\n(){}]/.test(c)) segStart = i + 1;
  }
  return { strings, group };
}

function varRootTarget(args) {
  for (const raw of args.trim().split(/\s+/)) {
    if (raw === "" || raw.startsWith("-")) continue;
    const word = raw.replace(/["']/g, "");
    if (reVarRootTarget.test(word)) return raw;
  }
  return "";
}

export function reparsedRmReason(command) {
  if (typeof command !== "string" || !command.includes("rm")) return "";
  const { strings, group } = scanQuoting(withoutHeredocBodies(command));
  for (const s of strings) {
    if (!group && !s.reparsed) continue;
    for (const m of s.text.matchAll(reRmInText)) {
      if (m[1] === "" && m.index === 0 && !s.reparsed) continue;
      const target = varRootTarget(m[2]);
      if (!target) continue;
      const shown = `rm ${m[2].trim()}`.slice(0, 120);
      const where = s.reparsed ? "a string handed to a shell or `eval`" : "a quoted string, and the command also has a `( )` subshell, a `{ }` group, a function, `$( )` or backticks";
      return `the text \`${shown}\` sits inside ${where}. Claude Code reads that text again as a command and asks before an rm whose target \`${target}\` starts with a variable followed by \`/\`; that ask holds in every permission mode, bypassPermissions included, and no allow rule lifts it, so the call would stop on a prompt or time out to a denial. ${REPARSE_HINT}`;
    }
  }
  return "";
}
