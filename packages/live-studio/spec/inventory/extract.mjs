// Lists everything the original shows to the outside, read from its source with the TypeScript parser.
// usage: bun inventory/extract.mjs <original repo root> > inventory/items.jsonl
import { createRequire } from "node:module";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = process.argv[2];
const ts = createRequire(import.meta.url)(
  join(root, "node_modules/.bun/typescript@5.9.3/node_modules/typescript"),
);
const base = join(root, "packages/live-studio");
const files = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    if (["node_modules", "test", "perf", "demo"].includes(name)) continue;
    const file = join(dir, name);
    if (statSync(file).isDirectory()) walk(file);
    else if (/\.(mjs|ts|tsx)$/.test(name) && !name.includes(".d.")) files.push(file);
  }
};
walk(base);

const items = new Map();
const add = (kind, name, where) => {
  const text = name.replace(/\s+/g, " ").trim();
  if (!text) return;
  const id = `${kind}:${text}`;
  if (!items.has(id)) items.set(id, { id, where });
};
// A template keeps its fixed parts; `{}` stands for a filled-in part.
const literal = (node) => {
  if (!node) return null;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node))
    return node.head.text + node.templateSpans.map((s) => `{}${s.literal.text}`).join("");
  if (ts.isParenthesizedExpression(node)) return literal(node.expression);
  return null;
};
const literals = (node) => {
  if (!node) return [];
  const one = literal(node);
  if (one !== null) return [one];
  if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const side = [node.left, node.right].map((n) => literals(n)[0] ?? "{}");
      return side.every((s) => s === "{}") ? [] : [side.join("")];
    }
    return [...literals(node.left), ...literals(node.right)];
  }
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(literals);
  if (ts.isAsExpression(node) || ts.isJsxExpression(node)) return literals(node.expression);
  return [];
};

const VERBS = new Set(["get", "post", "put", "patch", "delete"]);
const PREFIX = {
  "voice-playground-routes.mjs": "/api/voice/playground",
  "voice-playground-dubbing-routes.mjs": "/api/voice/playground/dubbing",
};
const TEXT_PROPS = new Set(["label", "title", "hint", "tip", "placeholder", "description", "ariaLabel", "say", "text"]);
const TEXT_ATTRS = new Set(["aria-label", "title", "placeholder", "alt", "label", "tip", "hint", "aria-description", "aria-roledescription"]);

for (const file of files) {
  const rel = relative(base, file).replaceAll("\\", "/");
  const text = readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const ui = rel.startsWith("app/");
  const face = rel.startsWith("app/lite/") ? "lite" : rel.startsWith("voice-mobile/") ? "voice-mobile" : "full";
  const program = rel.startsWith("src/lite") ? "lite" : rel.startsWith("voice-mobile/") ? "voice-mobile" : "full";
  const at = (node) => `${rel}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const name = rel.split("/").at(-1);
  // A path list may be a constant declared above the loop that mounts it.
  const lists = new Map();
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) && /^((process|Bun|import\.meta)\.)?env$/.test(node.expression.getText()) && /^[A-Z][A-Z_0-9]+$/.test(node.name.text))
      add("env", node.name.text, at(node));
    if (ts.isElementAccessExpression(node) && node.expression.getText() === "process.env")
      add("env", literal(node.argumentExpression) ?? `(computed in ${rel}) ${node.argumentExpression.getText()}`, at(node));
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const found = literals(node.initializer);
      if (found.length) lists.set(node.name.getText(), found);
    }
    if (ts.isForOfStatement(node) && ts.isArrayLiteralExpression(node.expression)) {
      const first = node.initializer.declarations?.[0]?.name;
      if (first && ts.isArrayBindingPattern(first) && first.elements[0])
        lists.set(first.elements[0].getText(), node.expression.elements.flatMap((e) => (ts.isArrayLiteralExpression(e) ? literals(e.elements[0]) : [])));
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.getText();
      const owner = ts.isPropertyAccessExpression(callee) ? callee.expression.getText() : "";
      const [first, second] = node.arguments;
      if (!ui && owner === "app" && (VERBS.has(method) || method === "on")) {
        const verbs = method === "on" ? literals(first) : [method.toUpperCase()];
        const path = method === "on" ? second : first;
        const paths = literals(path).length ? literals(path) : (lists.get(path.getText()) ?? [`(computed) ${path.getText()}`]);
        for (const verb of verbs) for (const p of paths) {
          const full = `${PREFIX[name] ?? ""}${p}`.replace(/(.)\/$/, "$1");
          add("route", `${program} ${verb} ${full}`, at(node));
        }
      }
      if (!ui && ["send", "sendEvent", "send?.", "tell"].includes(method.replace("?.", "")) && literal(first) && literal(first).length < 40)
        add("event", `${program} ${literal(first)}`, at(node));
      if (!ui && method === "writeSSE" && first && ts.isObjectLiteralExpression(first))
        for (const p of first.properties) if (p.name?.getText() === "event") for (const e of literals(p.initializer)) add("event", `${program} ${e}`, at(node));
      if (!ui && method === "header" && owner === "c" && literal(first)) add("header", literal(first).toLowerCase(), at(node));
      if (!ui && method === "text" && owner === "c") for (const m of literals(first)) add("message", m, at(node));
      if (!ui && (["fail", "die", "stop", "problem", "warn"].includes(method) || owner === "console"))
        for (const a of node.arguments) for (const m of literals(a)) if (/[a-z]{3}/i.test(m)) add("message", m, at(node));
      if (!ui && method === "cliArgs" && second && ts.isArrayLiteralExpression(second))
        for (const flag of literals(second)) add("flag", `${name.replace(/\.\w+$/, "")} ${flag}`, at(node));
      if (!ui && ["includes", "indexOf", "has"].includes(method) && /^--[a-z]/.test(literal(first) ?? ""))
        add("flag", `${name.replace(/\.\w+$/, "")} ${literal(first)}`, at(node));
      if (ui && ["say", "toast", "warn", "tellUser"].includes(method)) for (const m of literals(first)) add("toast", `${face} ${m}`, at(node));
      if (ui && /^(getItem|setItem|removeItem|useStoredSize|read|write|load|save|readStored|writeStored|setPref|useStored\w*)$/.test(method) && literal(first) && /^(studio|voice-playground|lite|live)[.:-]/.test(literal(first)))
        add("setting", `${face} ${literal(first)}`, at(node));
      if (ui && method === "setPref" && literal(first)) add("setting", `${face} pref ${literal(first)}`, at(node));
      if (ui && method === "addEventListener" && literal(first)) add("gesture", `${face} ${literal(first)}`, at(node));
      if (ui && ["fetch", "prefetchFile", "getJson", "postJson"].includes(method) && literal(first)?.startsWith("/")) add("fetch", `${face} ${literal(first)}`, at(node));
    }
    if (!ui && ts.isNewExpression(node) && /Error$/.test(node.expression.getText()))
      for (const m of literals(node.arguments?.[0])) if (/[a-z]{3}/i.test(m)) add("message", m, at(node));
    if (ts.isPropertyAssignment(node)) {
      const key = node.name.getText().replaceAll('"', "");
      if (!ui && ["error", "why", "message"].includes(key)) for (const m of literals(node.initializer)) if (/[a-z]{3}/i.test(m)) add("message", m, at(node));
      if (ui && key === "hotkey") for (const k of literals(node.initializer)) add("key", `${face} ${k}`, at(node));
      if (ui && TEXT_PROPS.has(key)) for (const m of literals(node.initializer)) if (/[a-z]{2}/i.test(m)) add("label", `${face} ${m}`, at(node));
    }
    if (ts.isStringLiteral(node) && ui && /^(studio|voice-playground)[.:][\w.:-]+$/.test(node.text)) add("setting", `${face} ${node.text}`, at(node));
    // Files the programs read or write, by name.
    if (!ui && !ts.isImportDeclaration(node.parent ?? node) && literal(node) && /^[^\s:*?]*[\w}-]\.(jsonl?|lock|sqlite|log|webm|mp4|jpe?g|png|wav|mp3|ass|srt|csv|html|css|glb|txt|pid)$/.test(literal(node)))
      add("file", literal(node).split("/").at(-1), at(node));
    if (ts.isJsxAttribute(node)) {
      const attr = node.name.getText();
      const value = node.initializer;
      if (TEXT_ATTRS.has(attr)) for (const m of literals(value)) if (/[a-z0-9]/i.test(m)) add("label", `${face} ${m}`, at(node));
      if (attr === "role") for (const m of literals(value)) add("role", `${face} ${m}`, at(node));
      if (/^on(Pointer|Mouse|Touch|Wheel|Drag|Drop|DoubleClick|ContextMenu|Paste|KeyDown|KeyUp)/.test(attr)) add("gesture", `${face} ${attr} ${rel}`, at(node));
    }
    if (ts.isJsxText(node) && /[a-z]{2}/i.test(node.text)) add("label", `${face} ${node.text}`, at(node));
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) for (const m of literals(node.expression)) if (/[a-z]{2}/i.test(m)) add("label", `${face} ${m}`, at(node));
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && /^(\w*Dialog|\w*Popover|\w*Menu|\w*Panel|\w*Sheet|\w*Drawer|\w*Tooltip|\w*Toast\w*|dialog)$/.test(node.tagName.getText()))
      add("surface", `${face} ${node.tagName.getText()}`, at(node));
    if (ts.isBinaryExpression(node) && ui && /^(.*\.(key|code)|key|lower)$/.test(node.left.getText()) && /={2,3}/.test(node.operatorToken.getText()) && literal(node.right))
      add("key", `${face} ${literal(node.right)} ${rel}`, at(node));
    ts.forEachChild(node, visit);
  };
  visit(source);
}

const { CLI_COMMANDS } = await import(Bun.pathToFileURL(join(base, "src/cli-catalog.ts")).href);
const OWN = new Set(readdirSync(base).filter((f) => f.endsWith(".mjs")).map((f) => f.slice(0, -4)));
const command = (path, spec) => {
  add("command", path, "src/cli-catalog.ts");
  for (const flag of spec.flags ?? []) add("flag", `${path} ${flag.flag}`, "src/cli-catalog.ts");
  for (const arg of spec.args ?? []) for (const option of arg.options ?? []) add("argument", `${path} ${arg.key}=${typeof option === "object" ? option.value : option}`, "src/cli-catalog.ts");
  for (const sub of spec.subcommands ?? []) command(`${path} ${sub.id ?? sub.name ?? sub.path}`, sub);
};
for (const spec of CLI_COMMANDS) if (OWN.has(spec.id) || spec.id.startsWith("studio")) command(spec.id, spec);

for (const item of [...items.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) console.log(JSON.stringify(item));
