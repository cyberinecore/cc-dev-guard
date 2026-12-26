import { isAbsolute } from "node:path";
import { commandAllowed } from "./allowlist.mjs";

const MAX_NESTING = 40;
const MAX_REREADS = 4;
const SINGLE_QUOTES = "'\u2018\u2019\u201a\u201b";
const DOUBLE_QUOTES = '"\u201c\u201d\u201e';
const DASHES = "-\u2013\u2014\u2015";
const BACKTICK_ESCAPES = { n: "\n", r: "\r", t: "\t", 0: "", a: "", b: "", f: "", v: "", e: "" };

const reVariable = /\$(?:\{([^}]*)\}|((?:(?:env|global|script|local|private|using|variable|function):)?\w+|[?^$]))/iy;
const reMember = /(?:(?:\.|::)\w+|\[[^\]\n]*\])+/y;
const reAssignment = /(?:\[[\w.,[\] ]+\]\s*)*\$(\{[^}]*\}|(?:\w+:)?\w+)((?:\.\w+|\[[^\]\n]*\])*)\s*(?:[-+*/%]|\?\?)?=(?!=)/y;
const reRedirect = /(?:[1-6*])?>>?(?:&[12])?/y;
const reHereOpen = /@(['"\u2018-\u201e])[ \t]*\r?\n/y;

const newStage = () => ({ args: [], redirects: [], call: false, comma: false, pending: false });

export function parsePowerShell(source) {
  const src = String(source);
  const assigned = new Set();
  let i = 0;

  const stick = (re) => {
    re.lastIndex = i;
    return re.exec(src);
  };

  const variable = () => {
    const m = stick(reVariable);
    if (!m) return null;
    i += m[0].length;
    return { v: (m[1] ?? m[2]).trim() };
  };

  const group = (kind, close, depth) => {
    if (depth >= MAX_NESTING) {
      i = src.length;
      return { g: [], kind };
    }
    return { g: statements(close, depth + 1), kind };
  };

  const expandable = (parts, ends, depth) => {
    let lit = "";
    const flush = () => {
      if (lit !== "") parts.push({ lit, q: true });
      lit = "";
    };
    while (i < src.length) {
      const c = src[i];
      if (c === "`" && i + 1 < src.length) {
        const e = src[i + 1];
        lit += BACKTICK_ESCAPES[e] ?? e;
        i += 2;
        continue;
      }
      const width = ends(i);
      if (width === -2) {
        lit += '"';
        i += 2;
        continue;
      }
      if (width > 0) {
        i += width;
        break;
      }
      if (c === "$" && src[i + 1] === "(") {
        flush();
        i += 2;
        parts.push(group("$(", ")", depth));
        continue;
      }
      if (c === "$") {
        const v = variable();
        if (v) {
          flush();
          parts.push(v);
          continue;
        }
      }
      lit += c;
      i++;
    }
    flush();
  };

  const hereString = (depth) => {
    const m = stick(reHereOpen);
    if (!m) return null;
    i += m[0].length;
    const single = SINGLE_QUOTES.includes(m[1]);
    const quotes = single ? SINGLE_QUOTES : DOUBLE_QUOTES;
    const closes = (k) => quotes.includes(src[k]) && src[k + 1] === "@" && src[k - 1] === "\n";
    if (single) {
      let k = i;
      while (k < src.length && !closes(k)) k++;
      const lit = src.slice(i, k).replace(/\r?\n$/, "");
      i = Math.min(src.length, k + 2);
      return [{ lit, q: true }];
    }
    const parts = [];
    expandable(parts, (k) => (closes(k) ? 2 : 0), depth);
    return parts.length ? parts : [{ lit: "", q: true }];
  };

  function statements(close, depth) {
    const out = [];
    let pipe = [];
    let stage = newStage();
    let word = null;
    const endWord = () => {
      if (!word) return;
      const w = word;
      word = null;
      if (stage.pending) {
        stage.redirects.push(w);
        stage.pending = false;
      } else if (stage.comma && stage.args.length) stage.args[stage.args.length - 1].push(w);
      else stage.args.push([w]);
      stage.comma = false;
    };
    const endStage = () => {
      endWord();
      if (stage.args.length || stage.redirects.length) pipe.push(stage);
      stage = newStage();
    };
    const endStatement = () => {
      endStage();
      if (pipe.length) out.push(pipe);
      pipe = [];
    };
    const add = (part) => {
      word ||= [];
      word.push(part);
    };
    const addText = (text) => {
      word ||= [];
      const last = word[word.length - 1];
      if (last && last.lit !== undefined && !last.q) last.lit += text;
      else word.push({ lit: text, q: false });
    };
    const members = () => {
      for (;;) {
        const m = stick(reMember);
        const last = word[word.length - 1];
        if (m) {
          last.member = (last.member || "") + m[0];
          i += m[0].length;
        } else if (!(src[i] === "(" && last.member)) return;
        if (src[i] !== "(") return;
        i++;
        last.member += "()";
        (last.calls ||= []).push(group("(", ")", depth));
      }
    };
    while (i < src.length) {
      const c = src[i];
      if (!word && !stage.args.length && !stage.pending && !stage.call && (c === "$" || c === "[")) {
        const m = stick(reAssignment);
        if (m) {
          if (!m[2]) assigned.add(m[1].replace(/^\{|\}$/g, "").toLowerCase());
          i += m[0].length;
          continue;
        }
      }
      if (c === "`") {
        if (/^`\r?\n/.test(src.slice(i, i + 3))) {
          endWord();
          i += src[i + 1] === "\r" ? 3 : 2;
          continue;
        }
        addText(src[i + 1] ?? "");
        i += 2;
        continue;
      }
      if (c === " " || c === "\t" || c === "\r" || c === "\u00a0") {
        endWord();
        i++;
        continue;
      }
      if (c === "\n") {
        endWord();
        i++;
        const continues = stage.comma || (pipe.length && !stage.args.length) || /^\s*\|(?!\|)/.test(src.slice(i, i + 200));
        if (!continues) endStatement();
        continue;
      }
      if (c === "#" && !word) {
        const nl = src.indexOf("\n", i);
        i = nl < 0 ? src.length : nl;
        continue;
      }
      if (c === "<" && src[i + 1] === "#" && !word) {
        const end = src.indexOf("#>", i + 2);
        i = end < 0 ? src.length : end + 2;
        continue;
      }
      if (c === close) {
        i++;
        endStatement();
        return out;
      }
      if (c === ")" || c === "}" || c === ";") {
        i++;
        endStatement();
        continue;
      }
      if (c === "|" || c === "&") {
        if (src[i + 1] === c) {
          i += 2;
          endStatement();
        } else if (c === "|") {
          i++;
          endStage();
        } else {
          i++;
          endWord();
          if (stage.args.length || stage.redirects.length) endStatement();
          else stage.call = true;
        }
        continue;
      }
      if (c === ",") {
        endWord();
        stage.comma = true;
        i++;
        continue;
      }
      if (c === ">" || (!word && /[1-6*]/.test(c) && src[i + 1] === ">")) {
        endWord();
        const m = stick(reRedirect);
        i += m[0].length;
        stage.pending = !m[0].includes("&");
        continue;
      }
      if (c === "@" && !word) {
        const here = hereString(depth);
        if (here) {
          word = here;
          endWord();
          continue;
        }
        if (src[i + 1] === "(" || src[i + 1] === "{") {
          const open = src[i + 1];
          i += 2;
          add(group("@" + open, open === "(" ? ")" : "}", depth));
          members();
          continue;
        }
      }
      if (c === "(" || c === "{") {
        endWord();
        i++;
        add(group(c, c === "(" ? ")" : "}", depth));
        if (c === "(") members();
        else endWord();
        continue;
      }
      if (SINGLE_QUOTES.includes(c)) {
        let lit = "";
        for (i++; i < src.length; i++) {
          if (SINGLE_QUOTES.includes(src[i])) {
            if (!SINGLE_QUOTES.includes(src[i + 1] || " ")) break;
            i++;
          }
          lit += src[i];
        }
        i++;
        add({ lit, q: true });
        continue;
      }
      if (DOUBLE_QUOTES.includes(c)) {
        i++;
        const parts = [];
        expandable(parts, (k) => (!DOUBLE_QUOTES.includes(src[k]) ? 0 : DOUBLE_QUOTES.includes(src[k + 1] || " ") ? -2 : 1), depth);
        for (const p of parts.length ? parts : [{ lit: "", q: true }]) add(p);
        continue;
      }
      if (c === "$" && src[i + 1] === "(") {
        i += 2;
        add(group("$(", ")", depth));
        members();
        continue;
      }
      if (c === "$") {
        const v = variable();
        if (v) {
          add(v);
          members();
          continue;
        }
      }
      addText(!word && DASHES.includes(c) ? "-" : c);
      i++;
    }
    endStatement();
    return out;
  }

  return { statements: statements("", 0), assigned };
}

const commonValues = "erroraction warningaction informationaction progressaction errorvariable warningvariable informationvariable outvariable outbuffer pipelinevariable";
const commonSwitches = "whatif confirm verbose debug";
const PARAM_ALIASES = { ea: "erroraction", wa: "warningaction", infa: "informationaction", ev: "errorvariable", wv: "warningvariable", iv: "informationvariable", ov: "outvariable", ob: "outbuffer", pv: "pipelinevariable", wi: "whatif", cf: "confirm", vb: "verbose", db: "debug", pspath: "literalpath", lp: "literalpath", ad: "directory", af: "file", s: "recurse", type: "itemtype", processname: "name", pid: "id" };

const spec = (switches, values) => ({ switches: new Set(`${switches} ${commonSwitches}`.trim().split(/\s+/)), order: `${switches} ${values} ${commonSwitches} ${commonValues}`.trim().split(/\s+/) });
const CONTENT_SPEC = spec("force nonewline passthru asbytestream append", "path literalpath value filter include exclude encoding stream credential");

const SPECS = {
  "remove-item": spec("recurse force", "path literalpath filter include exclude stream credential"),
  "get-childitem": spec("recurse force file directory hidden readonly system name followsymlink", "path literalpath filter include exclude depth attributes"),
  "get-item": spec("force", "path literalpath filter include exclude stream credential"),
  "resolve-path": spec("relative force", "path literalpath relativebasepath credential"),
  "join-path": spec("resolve", "path childpath additionalchildpath credential"),
  "set-content": CONTENT_SPEC,
  "add-content": CONTENT_SPEC,
  "clear-content": CONTENT_SPEC,
  "out-file": spec("append force noclobber nonewline", "filepath path literalpath encoding width inputobject"),
  "tee-object": spec("append", "filepath path literalpath variable inputobject encoding"),
  "new-item": spec("force", "path name itemtype value target credential"),
  mkdir: spec("force", "path name value credential"),
  "copy-item": spec("recurse force passthru container", "path destination literalpath filter include exclude tosession fromsession credential"),
  "move-item": spec("force passthru", "path destination literalpath filter include exclude credential"),
  "rename-item": spec("force passthru", "path newname literalpath credential"),
  "set-location": spec("passthru", "path literalpath stackname"),
  "push-location": spec("passthru", "path literalpath stackname"),
  "pop-location": spec("passthru", "stackname"),
  "stop-process": spec("force passthru", "name id inputobject"),
  "get-process": spec("includeusername module fileversioninfo", "name id inputobject computername"),
  "get-nettcpconnection": spec("", "localport localaddress remoteport remoteaddress state owningprocess"),
  "get-content": spec("raw wait force asbytestream", "path literalpath totalcount tail readcount delimiter filter include exclude encoding stream credential"),
  "write-output": spec("noenumerate", "inputobject"),
  "invoke-expression": spec("", "command"),
  "clear-disk": spec("removedata removeoem passthru asjob", "number uniqueid friendlyname inputobject"),
  "format-volume": spec("force full compress", "driveletter filesystem newfilesystemlabel inputobject partition"),
  "stop-computer": spec("force asjob", "computername credential"),
  "restart-computer": spec("force wait asjob", "computername credential timeout for delay"),
};

const ALIASES = {
  ri: "remove-item", rm: "remove-item", del: "remove-item", erase: "remove-item", rd: "remove-item", rmdir: "remove-item",
  gci: "get-childitem", ls: "get-childitem", dir: "get-childitem", gi: "get-item", rvpa: "resolve-path", "convert-path": "resolve-path",
  sc: "set-content", ac: "add-content", clc: "clear-content", tee: "tee-object", ni: "new-item", md: "mkdir",
  cpi: "copy-item", cp: "copy-item", copy: "copy-item", mi: "move-item", mv: "move-item", move: "move-item", rni: "rename-item", ren: "rename-item",
  cd: "set-location", sl: "set-location", chdir: "set-location", pushd: "push-location", popd: "pop-location", pwd: "get-location", gl: "get-location",
  spps: "stop-process", gps: "get-process", ps: "get-process", gc: "get-content", cat: "get-content", type: "get-content",
  echo: "write-output", write: "write-output", iex: "invoke-expression",
  "%": "foreach-object", foreach: "foreach-object", "?": "where-object", where: "where-object", select: "select-object", sort: "sort-object",
};
const SHOWN = { "remove-item": "Remove-Item", "set-content": "Set-Content", "add-content": "Add-Content", "clear-content": "Clear-Content", "out-file": "Out-File", "tee-object": "Tee-Object", "new-item": "New-Item", mkdir: "mkdir", "copy-item": "Copy-Item", "move-item": "Move-Item", "rename-item": "Rename-Item" };
const PASS_THROUGH = new Set(["where-object", "sort-object", "select-object", "tee-object", "get-unique"]);
const INERT = new Set(["measure", "group", "h", "history", "r", "gm", "ft", "fl", "fw", "sls", "diff", "compare", "man", "help", "set", "sv", "gv", "clear", "cls", "start", "saps", "sleep", "oh", "more", "gcm", "gal", "irm", "iwr"]);
const CMDLET_VERBS = new Set("add clear close compare compress convert convertfrom convertto copy debug disable disconnect dismount edit enable enter exit expand export find foreach format get group import initialize install invoke join limit measure merge mount move new open optimize out ping pop push read receive register remove rename repair reset resolve restart restore resume save search select send set show skip sort split start step stop submit suspend switch sync tee test trace unblock undo uninstall unlock unregister update use wait watch where write".split(" "));
const BLOCK_KEYWORDS = new Set(["if", "elseif", "else", "for", "while", "do", "until", "switch", "try", "catch", "finally", "function", "filter", "param", "begin", "process", "end", "clean", "dynamicparam", "trap", "class", "enum", "using", "data"]);
const POWERSHELLS = new Set(["pwsh", "powershell"]);
const HOME_NAMES = new Set(["home", "env:userprofile", "env:home"]);
const TEMP_NAMES = new Set(["env:temp", "env:tmp", "env:tmpdir"]);
const reStopName = /^-(?:n|na|nam|name|i|id|in\w*|f|fo\w*|pr\w*|pa\w*|w\w*|c|co\w*):?/i;
const rePlain = /^[\w@%+=:,./~^-]+$/;
const reAbsolute = /^(?:\/|[A-Za-z]:(?:\/|$))/;
const reWildcard = /[*?[]/;

const quote = (text, dynamic) => {
  if (dynamic) return `"${text.replace(/[\\"`]/g, "\\$&")}"`;
  if (rePlain.test(text)) return text;
  return `'${text.replace(/^[ \t]*#.*$/gm, "").replace(/'/g, "'\\''")}'`;
};

function joinPath(base, rel) {
  const drive = /^[A-Za-z]:/.exec(reAbsolute.test(rel) ? rel : base)?.[0] || "";
  const from = reAbsolute.test(rel) ? rel : `${base}/${rel}`;
  const out = [];
  for (const seg of from.slice(drive.length).split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return `${drive}/${out.join("/")}`;
}

const reDrive = /^([A-Za-z]):(.*)$/s;

export function posixDrive(path, home = "") {
  const text = String(path || "").replace(/\\/g, "/");
  const m = reDrive.exec(text);
  if (!m) return text;
  if (m[2] === "") return ".";
  if (/^\/+\*?$/.test(m[2])) return m[2].replace(/^\/+/, "/");
  const temp = /^\/Users\/[^/]+\/AppData\/Local\/Temp\/(.+)$/is.exec(m[2]);
  if (temp) return `$TMPDIR/${temp[1]}`;
  const full = `/${m[1].toLowerCase()}/${m[2].replace(/^\/+/, "")}`;
  const own = home ? posixDrive(home).replace(/\/+$/, "") : "";
  if (own && (full.toLowerCase() === own.toLowerCase() || full.toLowerCase().startsWith(`${own.toLowerCase()}/`))) return own + full.slice(own.length);
  return full;
}

export function nativeDrive(path, platform = process.platform) {
  return platform === "win32" ? String(path).replace(/^\/([a-z])(?=\/|$)/, (m, d) => `${d.toUpperCase()}:`) : path;
}

function renderItem(item, { drives = false, home = "" }) {
  if (typeof item === "string") return item;
  if (item.bash !== undefined) return item.bash;
  return quote(drives && item.path && !item.dynamic ? posixDrive(item.text, home) : item.text, item.dynamic);
}

function renderStages(stages, opts) {
  return stages.map((s) => (opts.programsOnly && !s.native ? "cat" : [...s.items.map((item) => renderItem(item, opts)), ...(opts.programsOnly ? [] : s.redirects.map((item) => `> ${renderItem(item, opts)}`))].join(" "))).join(" | ");
}

function renderLines(lines, opts) {
  return lines.map((l) => (l.stages ? renderStages(l.stages, opts) : l.cd === null ? 'cd "$unknown"' : `cd ${quote(opts.drives ? posixDrive(l.cd, opts.home) : l.cd, false)}`)).join("\n");
}

const reAllowUnsafe = /[(){}`@$\u2018-\u201e]/;
const FILE_COMMANDS = new Set([...Object.keys(SHOWN), "cmd", ...POWERSHELLS]);

export function powershellAllowed(command, entries) {
  if (!Array.isArray(entries) || !entries.length || typeof command !== "string") return false;
  if (entries.some((e) => e.prefix === null && e.text === command.trim())) return true;
  if (reAllowUnsafe.test(command)) return false;
  const slashes = (t) => (t === null ? null : t.replace(/\\/g, "/"));
  const usable = entries.filter((e) => {
    if (e.prefix === null) return true;
    const head = e.prefix.trim().split(/\s+/)[0].toLowerCase().replace(/^.*[\\/]/, "").replace(/\.exe$/, "");
    return !FILE_COMMANDS.has(ALIASES[head] || head);
  });
  return commandAllowed(slashes(command), usable.map((e) => ({ text: slashes(e.text), prefix: slashes(e.prefix) })));
}

const reTranslated = /recursive rm|`find |`killall|`pkill|`kill|`shutdown`|`reboot`/;

export function rewordForPowerShell(reason) {
  if (typeof reason !== "string" || !reTranslated.test(reason)) return reason;
  const text = reason.replace(/ A variable assigned a literal path or .*? to its own Bash call\./s, "");
  return `${text} The PowerShell command is judged as the Bash command it equals, which is what this reason shows.`;
}

export function readPowerShell(source, { cwd = "", home = "" } = {}) {
  const homeDir = String(home || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const start = reAbsolute.test(String(cwd).replace(/\\/g, "/")) ? joinPath("", String(cwd).replace(/\\/g, "/")) : null;
  const state = { dir: start, emitted: start, stack: [], lines: [], writes: [], reason: "", assigned: new Set() };

  const special = (name) => (state.assigned.has(name) ? "" : name);

  const textOf = (word) => {
    let text = "";
    let dynamic = false;
    word.forEach((p, k) => {
      if (p.lit !== undefined) {
        text += p.lit;
        return;
      }
      if (p.v === undefined) {
        text += "$expr";
        dynamic = true;
        return;
      }
      const name = special(p.v.toLowerCase());
      const after = word[k + 1];
      const boundary = !after || (after.lit !== undefined && /^[\\/]/.test(after.lit));
      if (HOME_NAMES.has(name) && !p.member && homeDir) {
        text += k === 0 && boundary ? "~" : homeDir;
        return;
      }
      if (name === "pwd" && (!p.member || /^\.path$/i.test(p.member)) && (state.dir || (k === 0 && boundary))) {
        text += k === 0 && boundary ? "." : state.dir;
        return;
      }
      dynamic = true;
      const plain = p.v.replace(/^\w+:/, "").replace(/\W/g, "_");
      if (TEMP_NAMES.has(name) && !p.member) text += "$TMPDIR";
      else if (name === "env:claude_job_dir" && !p.member) text += "$CLAUDE_JOB_DIR";
      else text += /^(?:TMPDIR|CLAUDE_JOB_DIR)/.test(plain) ? `$var_${plain}` : `$${plain || "expr"}`;
    });
    return { text, dynamic };
  };

  const pathOf = (word) => {
    const t = textOf(word);
    let text = t.text.replace(/\\/g, "/").replace(/^(?:[\w.]+\/)?FileSystem::/i, "");
    if (/^temp:/i.test(text)) return { text: `$TMPDIR/${text.slice(5).replace(/^\/+/, "")}`, dynamic: true, path: true };
    if (!t.dynamic && /^[A-Za-z]\w+:/.test(text)) return null;
    if (/^[A-Za-z][\w.]*::/.test(text)) return null;
    return { text, dynamic: t.dynamic, path: true };
  };

  const isNull = (word) => word.length === 1 && word[0].v !== undefined && word[0].v.toLowerCase() === "null";
  const isItem = (word) => word[0]?.v !== undefined && /^(?:_|psitem)$/i.test(word[0].v);
  const soleGroup = (word) => (word.length === 1 && word[0].g && word[0].kind !== "{" && word[0].kind !== "@{" ? word[0] : null);
  const isBlock = (word) => word.length === 1 && word[0].kind === "{";
  const literal = (word) => (word.every((p) => p.lit !== undefined) ? word.map((p) => p.lit).join("") : null);

  const resolveAt = (p) => {
    if (!p || p.dynamic) return null;
    const text = p.text === "~" || p.text.startsWith("~/") ? (homeDir ? homeDir + p.text.slice(1) : "") : p.text;
    if (text === "") return null;
    if (reAbsolute.test(text)) return joinPath("", text);
    return state.dir === null ? null : joinPath(state.dir, text);
  };

  const write = (p, how, isDir = false) => {
    if (!p || p.dynamic || /^nul$/i.test(p.text)) return;
    const target = resolveAt(p);
    if (target === null || target.startsWith("/dev/")) return;
    state.writes.push({ target, how, isDir });
  };

  const pushLine = (stages) => {
    if (!stages.some((s) => s && (s.items.length || s.redirects.length))) return;
    if (state.dir !== state.emitted) {
      state.lines.push({ cd: state.dir });
      state.emitted = state.dir;
    }
    state.lines.push({ stages });
  };

  const bash = (items, native = false) => ({ items, native, redirects: [] });
  const inert = () => bash(["cat"]);

  const bind = (args, name) => {
    const { switches, order } = SPECS[name];
    const named = new Map();
    const flags = new Set();
    const rest = [];
    const raw = [];
    for (let k = 0; k < args.length; k++) {
      const [first, ...others] = args[k];
      const m = first[0]?.lit !== undefined && !first[0].q ? /^-([A-Za-z]\w*)(:?)(.*)$/s.exec(first[0].lit) : null;
      if (!m) {
        if (!(first[0]?.lit === "--" && first.length === 1)) rest.push(args[k]);
        continue;
      }
      const given = m[1].toLowerCase();
      raw.push(given);
      const key = order.includes(given) ? given : (order.includes(PARAM_ALIASES[given]) && PARAM_ALIASES[given]) || order.find((o) => o.startsWith(given));
      const tail = m[3] !== "" ? [{ lit: m[3], q: false }, ...first.slice(1)] : first.slice(1);
      if (!key || switches.has(key)) {
        if (key && !(m[2] && /^false$/i.test(tail[0]?.v || ""))) flags.add(key);
        continue;
      }
      if (m[2] && tail.length) named.set(key, [tail, ...others]);
      else if (k + 1 < args.length) named.set(key, args[++k]);
    }
    return { named, flags, rest, raw };
  };

  const nullSource = { kind: "none" };
  const unknown = { kind: "unknown" };

  const listing = (args) => {
    const b = bind(args, "get-childitem");
    const roots = b.named.get("path") || b.named.get("literalpath") || b.rest[0] || [[{ lit: ".", q: false }]];
    const nameFilter = (b.named.get("filter") || b.rest[b.named.has("path") || b.named.has("literalpath") ? 0 : 1])?.[0];
    const paths = roots.flatMap((w) => {
      const g = soleGroup(w);
      if (g) return g.src?.kind === "items" ? g.src.paths : [{ text: "$expr", dynamic: true, path: true }];
      return [pathOf(w)];
    }).filter(Boolean);
    const deep = b.flags.has("recurse") || b.named.has("depth") || b.rest.some((a) => /^\/s$/i.test(literal(a[0]) || ""));
    return { kind: "list", deep, filtered: b.named.has("include") || b.named.has("exclude"), filter: nameFilter ? textOf(nameFilter) : null, paths };
  };

  const treeRoot = (p) => {
    const segs = p.text.split("/");
    const k = segs.findIndex((s) => reWildcard.test(s));
    if (k < 0) return p;
    const text = segs.slice(0, k).join("/");
    return { ...p, text: text || (p.text.startsWith("/") ? "/" : ".") };
  };

  const treeDelete = (paths) => bash(["find", ...paths.map(treeRoot), "-delete"]);
  const rmTree = (paths) => bash(["rm", "-rf", "--", ...paths]);

  const removeFrom = (src, recursive) => {
    if (!src || src.kind === "none") return null;
    if (src.kind === "list") {
      if (src.deep || (recursive && src.filtered)) return treeDelete(src.paths);
      const each = src.paths.map((p) => (reWildcard.test(p.text) ? p : { ...p, text: `${p.text.replace(/\/+$/, "")}/${src.filter ? src.filter.text : "*"}`, dynamic: p.dynamic || Boolean(src.filter?.dynamic) }));
      if (recursive) return rmTree(each);
      for (const p of each) write(p, SHOWN["remove-item"]);
      return null;
    }
    if (src.kind === "items") {
      if (recursive) return src.filtered ? treeDelete(src.paths) : rmTree(src.paths);
      for (const p of src.paths) write(p, SHOWN["remove-item"]);
      return null;
    }
    return recursive ? bash(["xargs", "rm", "-rf"]) : null;
  };

  const removeItem = (args, src, ctx, name) => {
    const plain = [];
    let recursive = false;
    for (const a of args) {
      const t = a.length === 1 && a[0].length === 1 && !a[0][0].q ? a[0][0].lit : undefined;
      const unixFlags = t && (/^--[a-z-]+$/.test(t) || (/^-[rfivd]+$/i.test(t) && t.length > 2 && !/^-rec/i.test(t)));
      const dosFlags = t && /^(?:rd|rmdir|del|erase)$/.test(name) && /^(?:\/[a-z](?::[a-z-]+)?)+$/i.test(t);
      if (unixFlags) recursive ||= t === "--recursive" || (!t.startsWith("--") && /r/i.test(t));
      else if (dosFlags) recursive ||= /\/s/i.test(t);
      else plain.push(a);
    }
    const b = bind(plain, "remove-item");
    if (b.flags.has("whatif") || b.named.has("stream")) return [];
    recursive ||= b.flags.has("recurse");
    const words = [...(b.named.get("path") || []), ...(b.named.get("literalpath") || []), ...b.rest.flat()];
    if (!words.length) return [removeFrom(src, recursive)];
    const scoped = b.named.has("include") || b.named.has("exclude") || b.named.has("filter");
    const paths = [];
    const out = [];
    for (const w of words) {
      const g = soleGroup(w);
      if (g?.src && g.src.kind !== "unknown" && g.src.kind !== "none") out.push(removeFrom(g.src, recursive));
      else if (isItem(w) && ctx.item && ctx.item.kind !== "none") out.push(removeFrom(ctx.item, recursive));
      else {
        const p = pathOf(w);
        if (p) paths.push(p);
      }
    }
    for (const p of paths) write(p, SHOWN["remove-item"]);
    if (recursive && paths.length) out.push(scoped ? treeDelete(paths) : rmTree(paths));
    return out;
  };

  const killNames = (names) => names.map((n) => {
    const text = n.text.replace(/\.exe$/i, "");
    if (!reWildcard.test(text)) return bash(["killall", { text, dynamic: n.dynamic }]);
    return bash(["pkill", { text: text.replace(/^\*+|\*+$/g, "") || "*", dynamic: n.dynamic }]);
  });

  const killFrom = (src, piped) => {
    if (!src || src.kind === "none" || src.kind === "text") return [];
    if (src.kind === "proc") return [...killNames(src.names), ...(src.ids.length ? [bash(["kill", ...src.ids])] : [])];
    if (src.kind === "port") return [bash(["kill", { bash: "$(lsof -ti tcp)" }])];
    if (src.kind === "items") return [bash(["kill", ...src.paths])];
    return [piped ? bash(["xargs", "kill"]) : bash(["kill", { bash: "$(ps)" }])];
  };

  const stopProcess = (args, src, ctx) => {
    const b = bind(args, "stop-process");
    if (b.flags.has("whatif")) return [];
    const out = [];
    if (b.named.has("name")) out.push(...killNames(b.named.get("name").map(textOf)));
    const ids = [...(b.named.get("id") || []), ...(b.named.get("inputobject") || []), ...b.rest.flat()];
    for (const w of ids) {
      const g = soleGroup(w);
      const sub = g ? nativeSubstitution(g) : null;
      if (sub) out.push(bash(["kill", sub]));
      else if (g) out.push(...killFrom(g.src || unknown, false));
      else if (isItem(w) && ctx.item) out.push(...killFrom(ctx.item, true));
      else out.push(bash(["kill", textOf(w)]));
    }
    if (!b.named.has("name") && !ids.length) out.push(...killFrom(src, true));
    return out;
  };

  const nativeSubstitution = (g) => {
    if (g.g.length !== 1 || !g.g[0].every((s) => s.native)) return null;
    return { bash: `$(${renderStages(g.g[0].map((s) => s.native), {})})` };
  };

  const native = (name, args, ctx) => {
    const items = [{ text: name, dynamic: false }];
    let fed = false;
    for (const a of args) {
      if (a.length === 1 && a[0].length === 1) {
        const p = a[0][0];
        if (p.kind === "{" || p.kind === "@{" || p.lit === "--%") continue;
        const sub = p.g && !p.member ? nativeSubstitution(p) : null;
        if (sub) {
          items.push(sub);
          continue;
        }
      }
      if (ctx.item && a.some(isItem)) {
        fed = true;
        continue;
      }
      const parts = a.map(textOf);
      items.push({ text: parts.map((p) => p.text).join(","), dynamic: parts.some((p) => p.dynamic) });
    }
    return bash(fed ? ["xargs", ...items] : items, true);
  };

  const reread = (text, ctx, { child = false } = {}) => {
    if (ctx.rereads >= MAX_REREADS) return;
    const dir = state.dir;
    const parsed = parsePowerShell(text);
    for (const name of parsed.assigned) state.assigned.add(name);
    run(parsed.statements, { ...ctx, rereads: ctx.rereads + 1 });
    if (child) state.dir = dir;
  };

  const childShell = (args, ctx) => {
    const isFlag = (a, re) => re.test((a[0].length === 1 && !a[0][0].q && a[0][0].lit) || "");
    const encoded = args.findIndex((a) => isFlag(a, /^[-/]e(?:c|n\w*)?$/i));
    if (encoded >= 0) {
      const text = args[encoded + 1] ? literal(args[encoded + 1][0]) : null;
      if (text) reread(Buffer.from(text, "base64").toString("utf16le"), ctx, { child: true });
      return;
    }
    const at = args.findIndex((a) => isFlag(a, /^[-/]c(?:o(?:m(?:m(?:a(?:nd?)?)?)?)?)?$/i));
    const rest = args.slice(at + 1);
    if (at < 0 || !rest.length || rest.some((a) => a.some(isBlock))) return;
    reread(rest.map((a) => a.map((w) => textOf(w).text).join(",")).join(" "), ctx, { child: true });
  };

  const cmdShell = (args, ctx) => {
    const at = args.findIndex((a) => /^\/[ck]$/i.test(literal(a[0]) || ""));
    if (at < 0) return;
    const rest = args.slice(at + 1).flat().map((w) => textOf(w).text);
    const line = rest.length === 1 ? rest[0] : rest.map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(" ");
    const dir = state.dir;
    let stage = { ...newStage(), call: true };
    let redirect = false;
    const flush = () => {
      if (stage.args.length) run([[stage]], ctx);
      stage = { ...newStage(), call: true };
    };
    for (const m of line.matchAll(/\d?>>?(?:&\d)?|&&|\|\|?|&|(?:"[^"]*"|[^\s"&|>])+/g)) {
      const tok = m[0];
      if (/^(?:&&|\|\|?|&)$/.test(tok)) flush();
      else if (/^\d?>>?/.test(tok)) redirect = !tok.includes("&");
      else {
        const text = tok.replace(/"/g, "");
        const word = text.split(/(%\w+%)/).filter(Boolean).map((t) => (/^%\w+%$/.test(t) ? { v: `env:${t.slice(1, -1)}` } : { lit: t.replace(/(^|[\\/])\*\.\*$/, "$1*"), q: false }));
        if (redirect) stage.redirects.push(word);
        else if (word.length && !(stage.args.length === 1 && /^\/d$/i.test(text))) stage.args.push([word]);
        redirect = false;
      }
    }
    flush();
    state.dir = dir;
  };

  const taskkill = (args) => {
    const words = args.flat().map(textOf);
    const names = [];
    const ids = [];
    for (let k = 0; k < words.length; k++) {
      const flag = words[k].text.toLowerCase().replace(/^-/, "/");
      const filter = /^\s*imagename\s+eq\s+(.+)$/i.exec(words[k].text);
      if (flag === "/im" && words[k + 1]) names.push(words[++k]);
      else if (flag === "/pid" && words[k + 1]) ids.push(words[++k]);
      else if (filter) names.push({ text: filter[1].trim(), dynamic: words[k].dynamic });
    }
    return [...killNames(names), ...(ids.length ? [bash(["kill", ...ids])] : [])];
  };

  const targetWords = (b, keys) => {
    for (const k of keys) if (b.named.has(k)) return b.named.get(k);
    return null;
  };

  const writeCmdlet = (name, args) => {
    const b = bind(args, name);
    if (b.flags.has("whatif")) return null;
    const how = SHOWN[name];
    const pathsOf = (list) => (list || []).map(pathOf).filter(Boolean);
    if (name === "copy-item" || name === "move-item") {
      if (b.named.has("tosession")) return null;
      const all = b.rest.flat();
      const sources = pathsOf(targetWords(b, ["path", "literalpath"]) || all.slice(0, 1));
      const spare = targetWords(b, ["path", "literalpath"]) ? all : b.rest.slice(1).flat();
      const dest = b.named.has("destination") ? pathsOf(b.named.get("destination"))[0] : spare.length ? pathOf(spare[spare.length - 1]) : { text: ".", dynamic: false, path: true };
      if (!dest) return null;
      write(dest, how, true);
      return bash([name === "copy-item" ? "cp" : "mv", ...sources, dest]);
    }
    if (name === "rename-item") {
      const from = pathsOf(targetWords(b, ["path", "literalpath"]) || b.rest[0])[0];
      if (!from) return null;
      write(from, how);
      const to = b.named.get("newname")?.[0] || b.rest[b.named.has("path") || b.named.has("literalpath") ? 0 : 1]?.[0];
      return bash(["mv", from, to ? textOf(to) : "."]);
    }
    if (name === "new-item" || name === "mkdir") {
      const kind = b.named.has("itemtype") ? textOf(b.named.get("itemtype")[0]).text.toLowerCase() : "";
      const isDir = name === "mkdir" || (kind !== "" && "directory".startsWith(kind));
      let paths = pathsOf(b.named.get("path") || (name === "mkdir" ? b.rest.flat() : b.rest[0]));
      if (b.named.has("name")) {
        const leaf = textOf(b.named.get("name")[0]);
        paths = (paths.length ? paths : [{ text: ".", dynamic: false, path: true }]).map((p) => ({ ...p, text: `${p.text}/${leaf.text.replace(/\\/g, "/")}`, dynamic: p.dynamic || leaf.dynamic }));
      }
      for (const p of paths) write(p, how, isDir);
      return paths.length ? bash([isDir ? "mkdir" : "touch", ...paths]) : null;
    }
    const given = targetWords(b, ["path", "literalpath", "filepath"]);
    const words = given || (name === "tee-object" ? (b.named.has("variable") ? [] : b.rest.flat()) : b.rest[0]);
    const paths = pathsOf(words).filter((p) => p.text !== "$null");
    for (const p of paths) write(p, how);
    return paths.length ? bash(["tee", ...paths]) : null;
  };

  const moveTo = (name, args) => {
    if (name === "pop-location") {
      state.dir = state.stack.length ? state.stack.pop() : null;
      return;
    }
    const b = bind(args.filter((a) => !/^\/d$/i.test(literal(a[0]) || "")), name);
    const w = targetWords(b, ["path", "literalpath"])?.[0] || b.rest[0]?.[0];
    if (name === "push-location") state.stack.push(state.dir);
    if (!w && name === "push-location") return;
    const g = w ? soleGroup(w) : null;
    const p = g ? (g.src?.kind === "items" && g.src.paths.length === 1 ? g.src.paths[0] : null) : w ? pathOf(w) : null;
    state.dir = !p || p.text === "-" || p.text === "+" || reWildcard.test(p.text) ? null : resolveAt(p);
  };

  const headOf = (stage) => {
    const first = stage.args[0]?.[0];
    if (!first) return { kind: "empty" };
    if (first[0].g) return { kind: "group", part: first[0], sole: first.length === 1 };
    const text = literal(first);
    if (text === null) return { kind: "dynamic" };
    if (first[0].q && !stage.call) return { kind: "text" };
    if (/^(?:[\d.]+$|[[\-+!])/.test(text)) return { kind: "expression" };
    const base = text.slice(Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\")) + 1);
    const program = /\.(?:exe|cmd|bat|com)$/i.test(base);
    const name = base.replace(/\.(?:exe|cmd|bat|com)$/i, "").toLowerCase();
    return name ? { kind: "command", name, program } : { kind: "expression" };
  };

  const itemsSource = (words) => ({ kind: "items", words, paths: words.map(pathOf).filter(Boolean) });

  const runNested = (args, ctx) => {
    for (const w of args.flat()) {
      for (const p of w) {
        if (p.g) p.src = run(p.g, ctx);
        for (const c of p.calls || []) run(c.g, ctx);
      }
    }
  };

  const withoutLead = (stage) => {
    let k = 0;
    let call = stage.call;
    for (; k < stage.args.length && !stage.args[k][0][0].q; k++) {
      const text = literal(stage.args[k][0]);
      if (text === ".") call = true;
      else if (call || !/^return$/i.test(text || "")) break;
    }
    return k ? { ...stage, args: stage.args.slice(k), call } : stage;
  };

  const command = (given, index, src, ctx) => {
    const stage = withoutLead(given);
    const head = headOf(stage);
    const args = stage.args.slice(1);
    if (head.kind === "command" && !stage.call && index === 0 && (BLOCK_KEYWORDS.has(head.name) || head.name === "foreach")) {
      const at = args.findIndex((a) => a.some(isBlock));
      runNested(at < 0 ? args : args.slice(0, at + 1), ctx);
      if (at >= 0 && at + 1 < args.length) return command({ ...stage, args: args.slice(at + 1) }, index, src, ctx);
      return { out: [], src: nullSource };
    }
    const each = head.kind === "command" && !head.program && ALIASES[head.name] === "foreach-object" || head.name === "foreach-object";
    runNested(stage.args, each ? { ...ctx, item: src } : ctx);
    if (head.kind === "group") return { out: [], src: stage.args.length === 1 && head.sole && head.part.kind !== "{" && head.part.kind !== "@{" ? head.part.src : unknown };
    if (head.kind === "dynamic") return { out: [], src: stage.args.length === 1 && !stage.call ? (isItem(stage.args[0][0]) ? ctx.item || unknown : itemsSource(stage.args[0])) : unknown };
    if (head.kind === "text") return stage.args.length === 1 ? { out: [bash(["echo", ...stage.args[0].map(textOf)])], src: itemsSource(stage.args[0]) } : { out: [], src: unknown };
    if (head.kind !== "command") return { out: [], src: head.kind === "expression" && stage.args.length === 1 ? itemsSource(stage.args[0]) : nullSource };
    if (args[0] && literal(args[0][0]) === "=") return { out: [], src: nullSource };
    const name = head.program ? head.name : ALIASES[head.name] || head.name;
    const only = (list) => ({ out: list.filter(Boolean), src: nullSource });
    if (POWERSHELLS.has(name)) return childShell(args, ctx), only([]);
    if (name === "cmd") return cmdShell(args, ctx), only([]);
    if (name === "taskkill") return only(taskkill(args));
    if (name === "wsl") {
      let k = 0;
      while (k < args.length && /^-/.test(literal(args[k][0]) || "")) {
        const flag = literal(args[k][0]);
        k += /^(?:-d|--distribution|-u|--user|--cd|--shell-type)$/.test(flag) ? 2 : 1;
        if (flag === "--") break;
      }
      const program = args[k] ? literal(args[k][0]) : null;
      return only(program ? [native(program, args.slice(k + 1), ctx)] : []);
    }
    if (name === "format" && args.some((a) => /^[A-Za-z]:$/.test(literal(a[0]) || ""))) {
      state.reason ||= "`format` of a drive is denied (it erases the volume).";
      return only([]);
    }
    if (!head.program) {
      if (name === "clear-disk" || name === "format-volume") {
        if (!bind(args, name).flags.has("whatif")) state.reason ||= name === "clear-disk" ? "`Clear-Disk` is denied (it erases every partition of the disk)." : "`Format-Volume` is denied (it erases the volume).";
        return only([]);
      }
      if (name === "stop-computer" || name === "restart-computer") return only(bind(args, name).flags.has("whatif") ? [] : [bash([name === "stop-computer" ? "shutdown" : "reboot"])]);
      if (name === "remove-item") return only(removeItem(args, src, ctx, head.name));
      if (name === "stop-process" || (name === "kill" && (index > 0 || args.some((a) => reStopName.test((!a[0][0].q && a[0][0].lit) || "") || soleGroup(a[0]))))) return only(stopProcess(args, src, ctx));
      if (name === "set-location" || name === "push-location" || name === "pop-location") return moveTo(name, args), only([]);
      if (name === "get-location") return { out: [], src: state.dir === null ? unknown : { kind: "items", paths: [{ text: ".", dynamic: false, path: true }] } };
      if (SHOWN[name]) return { out: [writeCmdlet(name, args)].filter(Boolean), src: PASS_THROUGH.has(name) ? src : unknown };
      if (name === "get-childitem") return { out: [], src: listing(args) };
      if (name === "get-item" || name === "resolve-path") {
        const b = bind(args, name);
        return { out: [], src: { ...itemsSource(targetWords(b, ["path", "literalpath"]) || b.rest[0] || []), filtered: b.named.has("include") || b.named.has("exclude") || b.named.has("filter") } };
      }
      if (name === "join-path") {
        const b = bind(args, name);
        const words = ["path", "childpath", "additionalchildpath"].flatMap((k) => (b.named.get(k) || []).slice(0, 1)).concat(b.rest.map((a) => a[0]));
        return { out: [], src: words.length > 1 ? itemsSource([words.flatMap((w, k) => (k ? [{ lit: "/", q: true }, ...w] : w))]) : unknown };
      }
      if (name === "get-process") {
        const b = bind(args, name);
        const names = (b.named.get("name") || b.rest[0] || []).map(textOf);
        const ids = (b.named.get("id") || []).map(textOf);
        return { out: [], src: names.length || ids.length ? { kind: "proc", names, ids } : unknown };
      }
      if (name === "get-nettcpconnection") return { out: [], src: { kind: "port" } };
      if (name === "get-content") return { out: [], src: { kind: "text" } };
      if (name === "write-output") {
        const words = bind(args, name);
        const list = [...(words.named.get("inputobject") || []), ...words.rest.flat()];
        return { out: [bash(["echo", ...list.map(textOf)])], src: itemsSource(list) };
      }
      if (name === "invoke-expression") {
        const b = bind(args, name);
        const w = b.named.get("command")?.[0] || b.rest[0]?.[0];
        if (w && !soleGroup(w)) reread(textOf(w).text, ctx);
        else if (!w && index > 0 && src?.kind === "items") for (const item of src.words || []) reread(textOf(item).text, ctx);
        return only([]);
      }
      if (name === "foreach-object") return { out: [], src: unknown };
      if (PASS_THROUGH.has(name)) {
        const narrowed = name === "where-object" || args.length > 0;
        return { out: [], src: narrowed && src?.kind === "list" ? { ...src, filtered: true } : src || nullSource };
      }
      if (INERT.has(name) || (/^[a-z]+-[a-z]/.test(name) && CMDLET_VERBS.has(name.slice(0, name.indexOf("-"))))) return { out: [], src: unknown };
    }
    const made = native(name, args, ctx);
    stage.native = made;
    return { out: [made], src: unknown };
  };

  const run = (statementList, ctx) => {
    let last = nullSource;
    for (const pipe of statementList) {
      let src = nullSource;
      const stages = [];
      const extra = [];
      pipe.forEach((stage, index) => {
        const r = command(stage, index, src, ctx);
        src = r.src || nullSource;
        const shown = r.out[0] || inert();
        extra.push(...r.out.slice(1));
        for (const w of stage.redirects) {
          if (isNull(w)) continue;
          const p = pathOf(w);
          if (!p) continue;
          write(p, "redirect");
          shown.redirects.push(p);
        }
        stages.push(shown);
      });
      if (stages.some((s) => s.redirects.length || s.items[0] !== "cat")) pushLine(stages);
      for (const s of extra) pushLine([s]);
      last = src;
    }
    return last;
  };

  const parsed = parsePowerShell(source);
  for (const name of parsed.assigned) state.assigned.add(name);
  run(parsed.statements, { item: null, rereads: 0 });
  return {
    reason: state.reason,
    writes: state.writes.filter((w) => isAbsolute(w.target)),
    text: renderLines(state.lines, {}),
    programs: renderLines(state.lines, { programsOnly: true }),
    danger: renderLines(state.lines, { drives: true, home: homeDir }),
  };
}
