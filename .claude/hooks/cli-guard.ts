import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

const NAMES =
  "find|gap|at|check|render|framecheck|qc|notes|note|sheet|pace|deliver|mix|listen|sfx:get|voice:gen|voice:align|voice:lips|voice:assemble|voice:cues";
const FILES =
  /\S*(?:live-studio[/\\](?:check|render|framecheck|qc|notes|note)\.mjs|scripts[/\\](?:find|gap|at)\.ts|scripts[/\\]review[/\\](?:sheet\.py|deliver\.py|pace\.ts|qc\.ts)|scripts[/\\]sound[/\\](?:get_sfx|mix|listen)\.py|scripts[/\\]voice[/\\](?:gen|align|lips|assemble|cues)\.ts)/;
const LEAD = String.raw`^[({]?\s*(?:(?:export\s+)?\w+=\S*\s+|time\s+|nohup\s+|timeout\s+(?:-\S+\s+)*\S+\s+)*`;
const BUN_VAL_FLAGS = String.raw`(?:--(?:cwd|filter|config|env-file|preload|conditions|tsconfig-override)|-[cr])\s+\S+\s+`;
const BUN_FLAGS = String.raw`(?:${BUN_VAL_FLAGS}|-\S+\s+)*`;
const GUIDED = new RegExp(
  String.raw`${LEAD}(?:\S*bun(?:\.exe)?\s+${BUN_FLAGS}run\s+${BUN_FLAGS}(?:${NAMES})(?=[\s>)}]|$)|\S*(?:bun|node|python3?|py)(?:\.exe)?\s+${BUN_FLAGS}${FILES.source}(?=[\s>)}]|$))`,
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

const blankQuotes = (q: string) => `${q[0]}${"_".repeat(Math.max(0, q.length - 2))}${q[q.length - 1]}`;

const dropHeredocs = (cmd: string, isPowerShell: boolean) =>
  isPowerShell
    ? cmd
    : cmd.replace(
        /<<-?\s*(['"]?)(\w+)\1([^\r\n]*)\r?\n(?:[\s\S]*?\r?\n)?[ \t]*\2[ \t]*(?=\r?\n|$)/g,
        "<<$2$3",
      );

const blank = (cmd: string, isPowerShell: boolean) =>
  cmd.replace(isPowerShell ? /@'[\s\S]*?\n'@|@"[\s\S]*?\n"@|'(?:''|[^'])*'|"(?:`.|""|[^"`])*"/g : /'[^']*'|"(?:\\.|[^"\\])*"/g, blankQuotes);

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

const guided = (s: string) => GUIDED.test(s) && !JSON_OUT.test(s) && !HELP_FLAG.test(s);

export function verdict(cmd: string, toolName?: string, cwd = process.cwd(), shared = mainCheckout()): string | undefined {
  const isPowerShell = isPowerShellTool(toolName);
  const plain = dropHeredocs(cmd, isPowerShell);
  const text = blank(plain, isPowerShell);
  if (stashesShared(plain, text, cwd, shared)) return STASH_REASON;
  const substRe = isPowerShell ? /\$\(([^()]*)\)/g : /\$\(([^()]*)\)|`([^`]*)`/g;
  for (const m of text.matchAll(substRe)) {
    const inner = m[1] ?? m[2] ?? "";
    if (guided(inner.trim())) return REASON;
  }
  const splitText = isPowerShell ? text : maskBashParamExpansions(text);
  for (const list of splitText.split(/\|\||&&|;|\r?\n/)) {
    const stages = list.split(/\|&?/).map((s) => s.trim());
    const at = stages.findIndex((s) => guided(s.replace(ASSIGN, "")));
    if (at < 0) continue;
    const stage = stages[at]!,
      rest = stages.slice(at + 1);
    if (ASSIGN.test(stage) || TO_FILE.test(stage)) return REASON;
    if (rest.length && !(rest.length === 1 && TEE.test(rest[0]!))) return REASON;
  }
  return undefined;
}

if (import.meta.main) {
  try {
    const event = JSON.parse(await Bun.stdin.text());
    const why = verdict(
      String(event?.tool_input?.command ?? ""),
      typeof event?.tool_name === "string" ? event.tool_name : undefined,
      typeof event?.cwd === "string" ? event.cwd : undefined,
    );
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
