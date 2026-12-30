import { detachedRender } from "./detached-render.ts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
const NAMES =
  "find|gap|at|check|render|framecheck|qc|notes|note|options|sheet|pace|deliver|mix|listen|sfx:get|voice:gen|voice:align|voice:lips|voice:assemble|voice:cues";
const FILES =
  /\S*(?:live-studio[/\\](?:check|render|framecheck|qc|notes|note)\.mjs|scripts[/\\](?:find|gap|at)\.ts|scripts[/\\]review[/\\](?:sheet\.py|deliver\.py|pace\.ts|qc\.ts)|scripts[/\\]sound[/\\](?:get_sfx|mix|listen)\.py|scripts[/\\]voice[/\\](?:gen|align|lips|assemble|cues)\.ts)/;
const LEAD = String.raw`^[({]?\s*(?:(?:do|then|else|elif|if|while|until|!|time|nohup|timeout\s+(?:-\S+\s+)*\S+|(?:export\s+)?\w+=\S*)\s+)*`;
const BUN_VAL_FLAGS = String.raw`(?:--(?:cwd|filter|config|env-file|preload|conditions|tsconfig-override)|-[cr])\s+\S+\s+`;
const BUN_FLAGS = String.raw`(?:${BUN_VAL_FLAGS}|-\S+\s+)*`;
const MC = String.raw`(?:&\s*)?(?:[^\s"']*[/\\])?mc(?:\.exe|\.cmd)?\s+(?:${NAMES})(?=[\s>)}]|$)`;
const GUIDED = new RegExp(
  String.raw`${LEAD}(?:${MC}|\S*bun(?:\.exe)?\s+${BUN_FLAGS}run\s+${BUN_FLAGS}(?:${NAMES})(?=[\s>)}]|$)|\S*(?:bun|node|python3?|py)(?:\.exe)?\s+${BUN_FLAGS}${FILES.source}(?=[\s>)}]|$))`,
);
const TO_FILE = /[12&*]?>>?(?!&)/;
const JSON_OUT = /\s--json(?=[\s>)}]|$)/;
const HELP_FLAG = /(?:^|\s)(?:--help|-h|help)(?=[\s>)}]|$)/;
const TEE = /^(?:tee|Tee-Object)(?=\s|$)/i;
const ASSIGN = /^\$[\w:]+\s*=\s*/;

const REASON =
  "Nothing in this command ran, not even the parts before or after the film command: run them again once it is fixed. Read the repo's film commands whole (find, render, check, framecheck, listen...): never pipe them (head, tail, grep, Select-Object...), send them or their errors to a file, or catch them in a variable. Faults, written files and next: lines sit anywhere; a cut loses them. Narrow with the command's own options (-n, --kind, --at, --check, --quiet, --no-warn), or --json (check, at, find, voice:cues) for a script.";

const STASH_REASON =
  "Nothing in this command ran: this is the shared checkout, and git stash hides other sessions' uncommitted work. To compare with the committed file use git show HEAD:<file>; to try something on a clean tree use a worktree of your own (git worktree add <dir>), where stash is allowed.";
const STASH = new RegExp(
  String.raw`${LEAD}(?:\S*[/\\])?git(?:\.exe)?(?:\s+(?:-[Cc]\s+\S+|-\S+))*\s+stash(?=[\s)}]|$)(?!\s+(?:list|show|-h|--help)(?=[\s)}]|$))`,
);
const CHANGE_DIR = /^[({]?\s*(?:cd|pushd|Set-Location|sl)(?=\s)/i;

const isPowerShellTool = (toolName?: string) =>
  typeof toolName === "string" && /^(?:powershell|pwsh)$/i.test(toolName.trim());

const blankToken = (t: string) =>
  t.startsWith("#") ? " ".repeat(t.length) : `${t[0]}${"_".repeat(Math.max(0, t.length - 2))}${t[t.length - 1]}`;

const blankHeredoc = (doc: string) => {
  const head = doc.slice(0, doc.indexOf("\n")).trimEnd();
  return head + " ".repeat(doc.length - head.length);
};

const blankKeepingOffsets = (cmd: string, isPowerShell: boolean) => {
  if (isPowerShell) {
    return cmd.replace(/(?<![^\s;|&(){}])#[^\r\n]*|@'[\s\S]*?\n'@|@"[\s\S]*?\n"@|'(?:''|[^'])*'|"(?:`.|""|[^"`])*"/g, blankToken);
  }
  return cmd
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\r\n]*\r?\n(?:[\s\S]*?\r?\n)?[ \t]*\2[ \t]*(?=\r?\n|$)/g, blankHeredoc)
    .replace(/(?<![^\s;|&()])#[^\r\n]*|'[^']*'|"(?:\\.|[^"\\])*"/g, blankToken);
};

const move = (from: string | null, to: string) => {
  if (/[$`%]/.test(to)) return null;
  const path = to.replace(/^\/([a-z])(?=\/|$)/i, "$1:/").replace(/^~(?=[/\\]|$)/, homedir());
  return from === null && !isAbsolute(path) ? null : resolve(from ?? "", path);
};

const repoOf = (dir: string): string | undefined => {
  if (existsSync(join(dir, ".git"))) return dir;
  return dirname(dir) === dir ? undefined : repoOf(dirname(dir));
};

const mainCheckout = () => {
  const root = resolve(import.meta.dir, "../..");
  const git = join(root, ".git");
  if (!existsSync(git) || statSync(git).isDirectory()) return root;
  const linked = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(git, "utf8"))?.[1];
  return linked ? resolve(root, linked, "../../..") : root;
};

function stashesShared(plain: string, masked: string, cwd: string, shared: string) {
  let dir: string | null = resolve(cwd);
  let start = 0;
  for (const cut of masked.matchAll(/\|\||&&|\|&?|;|&|\r?\n|$/g)) {
    const stage = masked.slice(start, cut.index).trimStart();
    const offset = cut.index - stage.length;
    start = cut.index + cut[0].length;
    const words = [...stage.matchAll(/\S+/g)].map((word) =>
      plain
        .slice(offset + word.index, offset + word.index + word[0].length)
        .replace(/\)+$/, "")
        .replace(/^(['"])(.*)\1$/, "$2"),
    );
    if (CHANGE_DIR.test(stage)) {
      const to = words.slice(1).find((word) => !word.startsWith("-"));
      if (to) dir = move(dir, to);
    } else if (STASH.test(stage)) {
      const at = words.reduce((from, word, i) => (words[i - 1] === "-C" ? move(from, word) : from), dir);
      const repo = at && repoOf(at);
      if (repo && relative(repo, shared) === "") return true;
    }
  }
  return false;
}

const maskBashParamExpansions = (text: string) => {
  let out = text;
  for (let i = 0; i < 4; i++) {
    const next = out.replace(/\$\{[^{}]*\}/g, (m) => `\${${"_".repeat(Math.max(0, m.length - 3))}}`);
    if (next === out) break;
    out = next;
  }
  return out;
};

const guided = (s: string) => {
  const stage = s.trim().replace(ASSIGN, "");
  return GUIDED.test(stage) && !JSON_OUT.test(stage) && !HELP_FLAG.test(stage);
};

const LISTS = /\|\||&&|;|\r?\n/g;
const PIPES = /\|&?/g;

type Span = { at: number; text: string };

const split = (text: string, separator: RegExp, at = 0): Span[] => {
  let from = 0;
  const spans: Span[] = [];
  for (const m of text.matchAll(separator)) {
    spans.push({ at: at + from, text: text.slice(from, m.index) });
    from = m.index + m[0].length;
  }
  spans.push({ at: at + from, text: text.slice(from) });
  return spans;
};

const cuts = (stages: Span[]) =>
  TO_FILE.test(stages[0]!.text) ||
  (stages.length > 1 && !(stages.length === 2 && TEE.test(stages[1]!.text.trim())));

const guidedStage = (text: string, at = 0) =>
  split(text, LISTS, at)
    .flatMap((list) => split(list.text, PIPES, list.at))
    .find((stage) => guided(stage.text));

const NEXT_BRANCH = /\s(?:else(?:if)?|catch|finally)(?![-\w.])/i;

const BASH_GROUP =
  /[()]|(?<=(?:^|[;&|\n(){]|\b(?:do|then|else))[ \t]*)(?:(?:for|select|while|until|if|case|done|fi|esac)(?![\w-])|\{(?=\s)|\})/g;
const POWERSHELL_GROUP = /[(){}]/g;
const NESTED = /\{[^{}()]*\}|\([^{}()]*\)/g;
const CLOSES: Record<string, string[]> = {
  ")": ["("],
  "}": ["{"],
  done: ["for", "select", "while", "until"],
  fi: ["if"],
  esac: ["case"],
};

const outsideNested = (text: string) => {
  let out = text;
  for (let last = ""; last !== out; ) {
    last = out;
    out = out.replace(NESTED, (group) => "_".repeat(group.length));
  }
  return out;
};

const cutGroup = (text: string, isPowerShell: boolean) => {
  const open: { word: string; from: number }[] = [];
  for (const m of text.matchAll(isPowerShell ? POWERSHELL_GROUP : BASH_GROUP)) {
    const openers = CLOSES[m[0]];
    if (!openers) {
      open.push({ word: m[0], from: m.index + m[0].length });
      continue;
    }
    if (!openers.includes(open.at(-1)?.word ?? "")) continue;
    const { from } = open.pop()!;
    const rest = outsideNested(text.slice(m.index + m[0].length));
    const after = split(rest, LISTS)[0]!.text.split(NEXT_BRANCH)[0]!;
    if (!cuts(split(after, PIPES))) continue;
    const body = text.slice(from, m.index);
    const inside = guidedStage(m[0] === "esac" ? body.replaceAll(")", ";") : body, from);
    if (inside)
      return { ...inside, tail: text.slice(m.index, m.index + m[0].length + after.length).trim() };
  }
  return undefined;
};

const quote = (s: string) => {
  const line = s.trim().replace(/\s+/g, " ");
  return `\`${line.length > 120 ? `${line.slice(0, 117)}...` : line}\``;
};

const refuse = (stage: string) => REASON.replace("fixed.", () => `fixed. Refused stage: ${stage}.`);

export function verdict(cmd: string, toolName?: string, cwd = process.cwd(), shared = mainCheckout()): string | undefined {
  const isPowerShell = isPowerShellTool(toolName);
  const text = blankKeepingOffsets(cmd, isPowerShell);
  if (stashesShared(cmd, text, cwd, shared)) return STASH_REASON;
  const typed = (span: Span) => quote(cmd.slice(span.at, span.at + span.text.length));
  const substRe = isPowerShell ? /\$\(([^()]*)\)/g : /\$\(([^()]*)\)|`([^`]*)`/g;
  for (const m of text.matchAll(substRe)) {
    if (guidedStage(m[1] ?? m[2] ?? "")) return refuse(typed({ at: m.index, text: m[0] }));
  }
  const splitText = isPowerShell ? text : maskBashParamExpansions(text);
  for (const list of split(splitText, LISTS)) {
    const stages = split(list.text, PIPES, list.at);
    const at = stages.findIndex((s) => guided(s.text));
    if (at < 0) continue;
    const stage = stages[at]!;
    if (ASSIGN.test(stage.text.trim()) || cuts(stages.slice(at))) {
      return refuse(typed({ at: stage.at, text: splitText.slice(stage.at, list.at + list.text.length) }));
    }
  }
  const group = cutGroup(splitText, isPowerShell);
  if (group) return refuse(`${typed(group)}, whose output goes through \`${group.tail}\``);
  return undefined;
}

if (import.meta.main) {
  try {
    const event = JSON.parse(await Bun.stdin.text());
    const command = String(event?.tool_input?.command ?? "");
    const tool = typeof event?.tool_name === "string" ? event.tool_name : undefined;
    const cwd = typeof event?.cwd === "string" ? event.cwd : undefined;
    const why = detachedRender(command, tool) ?? verdict(command, tool, cwd);
    if (why)
      console.log(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason: why,
          },
        }),
      );
  } catch {}
}
