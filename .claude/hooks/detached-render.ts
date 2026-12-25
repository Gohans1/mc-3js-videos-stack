const HEREDOC =
  /<<-?\s*(['"]?)(\w+)\1([^\r\n]*)\r?\n(?:[\s\S]*?\r?\n)?[ \t]*\2[ \t]*(?=\r?\n|$)/g;
const BOUNDARY =
  /(?<=(?:^|[;&|\n({])[ \t]*)(?:do|then|done|fi)(?![\w-])|[(){}]|;|\n|(?<![&<>|])&(?![&>])/g;
const COMMAND = String.raw`(?:^|[;&|\n({]|\b(?:do|then|else)\s)[ \t]*`;
const PREFIX = String.raw`(?:(?:\w+=\S*|export|time|nohup|setsid|env|exec|timeout(?:\s+-\S+)*\s+\S+)\s+)*`;
const FLAGS = String.raw`(?:-\S+\s+(?:[^-\s]\S*\s+)?)*`;
const RENDER = String.raw`\S*(?:(?<![^\s/\\;&|({])mc(?:\.exe|\.cmd)?\s+render(?![\w:.-])|bun(?:\.exe)?\s+${FLAGS}(?:run\s+${FLAGS})?render(?![\w:.-])|(?:bun|node)(?:\.exe)?\s+${FLAGS}(?:run\s+${FLAGS})?\S*live-studio[/\\]render\.mjs)(?!\s+(?:status|clean|cancel|help|--help|-h)(?![\w-]))`;
const RENDERS = new RegExp(`${COMMAND}${PREFIX}${RENDER}`);
const HUNG_UP = new RegExp(String.raw`${COMMAND}(?:\w+=\S*\s+)*(?:nohup|setsid)\s+${PREFIX}${RENDER}`);
const WAITS = new RegExp(String.raw`${COMMAND}wait(?![\w-])`);

const REASON =
  "Nothing in this command ran. A render stops itself once the shell that started it is gone, so `&`, nohup or setsid would lose it: run it without them (and without a redirect) with the tool's own background option, run_in_background: true, which keeps the output. For a render that must outlive the shell, start it with LIVE_RENDER_OUTLIVE=1.";

const code = (command: string) =>
  command
    .replace(/\\\r?\n/g, " ")
    .replace(HEREDOC, "<<$2$3")
    .replace(/\\.|'[^']*'|"(?:\\.|[^"\\])*"/g, "_")
    .replace(/(^|\s)#[^\n]*/g, "$1");

export function detachedRender(command: string, toolName?: string): string | undefined {
  if (/^\s*(?:powershell|pwsh)\s*$/i.test(toolName ?? "")) return undefined;
  if (/\bLIVE_RENDER_OUTLIVE=["']?1/.test(command)) return undefined;
  const text = code(command);
  if (HUNG_UP.test(text)) return REASON;
  const groups: number[] = [];
  let start = 0;
  for (const { 0: token, index } of text.matchAll(BOUNDARY)) {
    if (token === "&") {
      const end = index + 1;
      if (RENDERS.test(text.slice(start, index)) && !WAITS.test(text.slice(end))) return REASON;
      start = end;
    } else if (token === ";" || token === "\n") start = index + 1;
    else if (["(", "{", "do", "then"].includes(token)) {
      groups.push(start);
      start = index + token.length;
    } else start = groups.pop() ?? start;
  }
  return undefined;
}
