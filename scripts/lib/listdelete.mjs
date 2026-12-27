const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
const FD_BINS = new Set(["fd", "fdfind"]);
const PREFIXES = new Set(["sudo", "command", "env", "nice", "nohup", "time", "then", "do", "else", "!"]);
const XARGS_VALUE = new Set(["-I", "-n", "-P", "-L", "-s", "-d", "-E", "-a", "-R", "-S", "-J", "--arg-file", "--max-args", "--max-procs", "--max-lines", "--delimiter", "--replace"]);
const PARALLEL_VALUE = new Set(["-j", "-I", "-a", "-N", "-n", "-L", "--jobs", "--arg-file", "--delay", "--timeout", "--joblog", "--colsep", "-C", "-S", "--retries", "--max-args"]);
const FD_VALUE = new Set(["-e", "-t", "-E", "-d", "-S", "-c", "-j", "-o", "--extension", "--type", "--exclude", "--max-depth", "--min-depth", "--exact-depth", "--size", "--color", "--threads", "--owner", "--changed-within", "--changed-before", "--max-results", "--ignore-file", "--format"]);
const FD_ROOT = new Set(["--search-path", "--base-directory", "-C"]);
const FD_EXEC = new Set(["-x", "-X", "--exec", "--exec-batch"]);

const reFind = /(?:\$\(|`|<\()\s*(?:sudo\s+)?(?:[^\s;&|`)]*\/)?(find|fd|fdfind)\s+([^)`\n;&|]*)/;
const reCat = /(?:\$\(|`|<\()\s*(?:cat\s+|<\s*)("[^"]*"|'[^']*'|[^\s)`]+)/;
const reAssign = /^\s*(?:(?:export|local|declare|typeset|readonly)\s+(?:-\w+\s+)*)?([A-Za-z_]\w*)\+?=(.*)$/s;
const reLoop = /^(?:while|until|for)\b/;
const reOneItem = /^\s*(?:head|tail)\s+(?:-n\s*)?-?1\s*\)?"?\)?\s*$|^\s*(?:wc|md5sum|sha256sum|shasum)\b|^\s*grep\s+-\w*[cq]/;

const base = (w) => (w || "").replace(/^\\/, "").replace(/.*\//, "");
const dequote = (w) => (w || "").replace(/["']/g, "");
const opened = (text) => text.replace(/^[\s({]+(?=\S)/, "").replace(/^(?:do|then|else)\s+/, "");
const isPipe = (op) => /^\|(?!\|)/.test(op);

function beforeRedirect(words) {
  const at = words.findIndex((w) => /^(?:\d*|&)[<>]/.test(w));
  return (at < 0 ? words : words.slice(0, at)).map((w) => w.replace(/(?<!\{)[)}]+$/, "")).filter(Boolean);
}

function fdCall(words) {
  const roots = [];
  const rest = [];
  let exec = null;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const eq = /^(--[a-z-]+)=(.*)$/.exec(w);
    if (FD_EXEC.has(w)) {
      exec = words.slice(i + 1);
      break;
    }
    if (eq && FD_ROOT.has(eq[1])) roots.push(eq[2]);
    else if (FD_ROOT.has(w)) roots.push(words[++i]);
    else if (FD_VALUE.has(w)) i++;
    else if (!w.startsWith("-")) rest.push(w);
  }
  return { roots: [...roots, ...rest.slice(1)], exec };
}

function commandAfter(words, valueOptions) {
  let i = 0;
  while (i < words.length && words[i].startsWith("-")) i += valueOptions.has(words[i]) ? 2 : 1;
  return words.slice(i);
}

function optionValue(words, names) {
  for (let i = 0; i < words.length; i++) {
    if (names.includes(words[i])) return words[i + 1] || "";
    const eq = /^(--[a-z-]+)=(.*)$/.exec(words[i]);
    if (eq && names.includes(eq[1])) return eq[2];
  }
  return "";
}

function removes(words) {
  let i = 0;
  while (PREFIXES.has(words[i])) i++;
  const bin = base(words[i]);
  if (bin === "rm" || bin === "unlink") return true;
  return SHELLS.has(bin) && words.slice(i + 1).some((w) => /(?:^|[\s;'"/])(?:rm|unlink)\s/.test(w));
}

const variableOf = (w) => /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)(?:\[[@*]\])?\})$/.exec(dequote(w))?.slice(1).find(Boolean) || "";

export function listDeletes(segments, { splitSegments, shellWords, removesVar, readTargets }, state = {}) {
  const vars = new Map(state.vars);
  const files = new Map(state.files);
  const hits = [];
  const streams = [];
  const loops = [];
  let groupInput = state.stdin || null;
  const wordsOf = (text) => shellWords(text, { lenient: true }).words;

  const listIn = (text, k) => {
    const f = reFind.exec(text);
    if (f) {
      const args = beforeRedirect(f[2].split(/\s+/).filter(Boolean));
      return f[1] === "find" ? (args.includes("-quit") ? null : { toks: args, idx: k }) : { toks: fdCall(args).roots, idx: k };
    }
    const c = reCat.exec(text);
    return c ? files.get(dequote(c[1])) || null : null;
  };
  const redirectInput = (text, k) => {
    const sub = /<\s*(<\(.*)$/s.exec(text);
    if (sub) return listIn(sub[1], k);
    const file = /(?:^|[^<])<\s*("[^"]*"|'[^']*'|[^\s<(&)]+)/.exec(text);
    return file ? files.get(dequote(file[1])) || null : null;
  };
  const wordList = (raw, k) => vars.get(variableOf(raw)) || (/^"?(?:\$\(|`)/.test(raw) ? listIn(raw, k) : null);

  for (let k = 0; k < segments.length; k++) {
    const { text, op } = segments[k];
    const line = opened(text);
    const piped = isPipe(op) ? streams[k - 1] : null;
    if (piped && /^\s*[({]/.test(text)) groupInput = piped;
    const input = piped || (isPipe(op) ? null : groupInput);
    let words = wordsOf(line);
    while (words.length && PREFIXES.has(words[0].value)) words = words.slice(1);
    const values = words.map((w) => w.value);
    const bin = base(values[0]);
    const assign = reAssign.exec(line);
    let made = null;

    if (/^[)}\s]+$/.test(text)) made = streams[k - 1] || null;
    else if (assign) {
      const list = listIn(assign[2], k) || vars.get(variableOf(assign[2].trim()));
      const next = segments[k + 1];
      if (list && !(next && isPipe(next.op) && reOneItem.test(next.text))) vars.set(assign[1], list);
      else vars.delete(assign[1]);
    } else if (bin === "find") {
      const args = beforeRedirect(values.slice(1));
      made = args.includes("-quit") ? null : { toks: args, idx: k };
    } else if (FD_BINS.has(bin)) {
      const call = fdCall(beforeRedirect(values.slice(1)));
      const list = { toks: call.roots, idx: k };
      if (!call.exec) made = list;
      else if (removes(call.exec)) hits.push({ ...list, what: `\`${bin} --exec rm\`` });
    } else if (bin === "cat") made = listIn(line, k) || files.get(values[1]) || redirectInput(line, k) || (values.length === 1 ? input : null);
    else if (bin === "echo" || bin === "printf" || bin === "print") made = words.slice(1).map((w) => wordList(w.raw, k)).find(Boolean) || null;
    else if (bin === "mapfile" || bin === "readarray") {
      const names = beforeRedirect(values.slice(1)).filter((v) => /^[A-Za-z_]\w*$/.test(v));
      const list = redirectInput(line, k) || input;
      if (list) vars.set(names.at(-1) || "MAPFILE", list);
    } else if (bin === "xargs" || bin === "parallel") {
      const args = beforeRedirect(values.slice(1));
      const file = optionValue(args, ["-a", "--arg-file"]);
      const list = (file && files.get(file)) || redirectInput(line, k) || input;
      const run = commandAfter(args, bin === "xargs" ? XARGS_VALUE : PARALLEL_VALUE);
      if (list && removes(run)) hits.push({ ...list, what: `\`${bin} rm\`` });
      const before = segments[k - 1] && isPipe(op) ? wordsOf(opened(segments[k - 1].text)).map((w) => w.value) : [];
      if (base(run[0]) === "find" && ["echo", "printf"].includes(base(before[0]))) {
        const mark = optionValue(args, ["-I"]) || "{}";
        const roots = before.slice(1).filter((v) => !v.startsWith("-") && !v.startsWith("%"));
        const at = run.findIndex((w) => w === "-exec" || w === "-execdir");
        if (run[1] === mark && (run.includes("-delete") || (at > 0 && removes(run.slice(at + 1))))) hits.push({ toks: roots, idx: k, what: `\`${bin} find\`` });
      }
    } else if (SHELLS.has(bin) && values[1] === "-c" && values[2]) {
      hits.push(...listDeletes(splitSegments(values[2]), { splitSegments, shellWords, removesVar, readTargets }, { stdin: input, files }).map((h) => ({ ...h, idx: k })));
    } else if (bin === "rm" || bin === "unlink") {
      const list = words.slice(1).map((w) => wordList(w.raw, k)).find(Boolean);
      if (list) hits.push({ ...list, what: "`rm` of a file list" });
    } else if (bin === "tee" && input) for (const v of values.slice(1)) if (!v.startsWith("-")) files.set(v, input);

    if (reLoop.test(line)) {
      const each = /^for\s+\w+\s+in\s+(.*)$/s.exec(line);
      loops.push({ k, input: each ? wordsOf(each[1]).map((w) => wordList(w.raw, k)).find(Boolean) || listIn(each[1], k) : input });
    } else if (/^\s*done\b/.test(text) && loops.length) {
      const loop = loops.pop();
      const list = redirectInput(text, k) || loop.input;
      const names = readTargets(opened(segments[loop.k].text));
      if (list && names && removesVar(segments.slice(loop.k, k + 1).map((s) => s.text), names)) hits.push({ ...list, what: "a per-file delete loop" });
    }

    if (!made && isPipe(op) && piped && !reOneItem.test(text)) made = piped;
    streams.push(made);
    const out = /(?:^|[^&<>\d])1?>{1,2}\|?\s*("[^"]*"|'[^']*'|[^\s>(&;)]+)/.exec(line);
    if (out) {
      if (made) files.set(dequote(out[1]), made);
      else if (!line.includes(">>")) files.delete(dequote(out[1]));
    }
    if (/[)}]\s*$/.test(text) && !/[({]/.test(text)) groupInput = state.stdin || null;
  }
  return hits;
}
