const TYPES: Record<string, string> = {
  float: "f32",
  int: "i32",
  uint: "u32",
  bool: "bool",
  mat2: "mat2x2f",
  mat3: "mat3x3f",
  mat4: "mat4x4f",
};
for (const n of [2, 3, 4]) {
  TYPES[`vec${n}`] = `vec${n}f`;
  TYPES[`ivec${n}`] = `vec${n}i`;
  TYPES[`uvec${n}`] = `vec${n}u`;
  TYPES[`bvec${n}`] = `vec${n}<bool>`;
}
const TYPE = Object.keys(TYPES).join("|");
const CALLS: Record<string, string> = {
  inversesqrt: "inverseSqrt",
  dFdx: "dpdx",
  dFdy: "-dpdy",
  mod: "fsMod",
};

const RESERVED =
  /(?<!\.)\b(macro|target|final|filter|ref|of|pass|texture|common|shared|layout|smooth|flat|self|move|match|meta|module|new|null|package|precise|public|resource|set|get|static|super|template|this|type|unless|using|varying|virtual|where|with|yield|from|goto|handle|impl|import|inline|interface|do|as|async|await|auto|active|become|binding_array|catch|class|delete|demote|enum|export|extends|extern|fallthrough|friend|mut|namespace|noexcept|nointerpolation|operator|partition|patch|pixelfragment|post|private|protected|pub|readonly|register|regardless|require|sizeof|snorm|subroutine|throw|trait|try|typedef|union|unorm|unsafe|unsized|use|volatile|wgsl|writeonly)\b(?!\s*\()/g;

function matching(text: string, open: number): number {
  const close = { "(": ")", "{": "}", "[": "]" }[text[open]!]!;
  for (let i = open, depth = 0; i < text.length; i++) {
    if (text[i] === text[open]) depth++;
    else if (text[i] === close && --depth === 0) return i;
  }
  throw new Error(`Unclosed ${text[open]} at: ${text.slice(open, open + 60)}`);
}

function splitTop(text: string, separator: string): string[] {
  const parts = [""];
  let depth = 0;
  for (const c of text) {
    if ("([{".includes(c)) depth++;
    if (")]}".includes(c)) depth--;
    if (c === separator && depth === 0) parts.push("");
    else parts[parts.length - 1] += c;
  }
  return parts;
}

function ternaries(text: string): string {
  for (;;) {
    const q = text.lastIndexOf("?");
    if (q < 0) return text;
    let from = q - 1;
    for (let depth = 0; from >= 0; from--) {
      const c = text[from]!;
      if (")]}".includes(c)) depth++;
      else if ("([{".includes(c) && depth-- === 0) break;
      else if (depth === 0 && (c === "," || c === ";" || c === "?" || c === ":")) break;
      else if (
        depth === 0 &&
        c === "=" &&
        !"=<>!".includes(text[from - 1]!) &&
        text[from + 1] !== "="
      )
        break;
      else if (depth === 0 && text.slice(from - 5, from + 1) === "return") break;
    }
    let colon = -1;
    let to = q + 1;
    for (let depth = 0; to < text.length; to++) {
      const c = text[to]!;
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c) && depth-- === 0) break;
      else if (depth === 0 && c === ":" && colon < 0) colon = to;
      else if (depth === 0 && (c === "," || c === ";" || (c === ":" && colon >= 0))) break;
    }
    const [test, yes, no] = [
      text.slice(from + 1, q),
      text.slice(q + 1, colon),
      text.slice(colon + 1, to),
    ];
    const lead = /^\s*/.exec(test)![0];
    text = `${text.slice(0, from + 1)}${lead}select(${no.trim()}, ${yes.trim()}, ${test.trim()})${text.slice(to)}`;
  }
}

function braces(body: string): string {
  const re = /\b(?:if|for|while)\s*\(|\belse\b(?!\s*if)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body))) {
    const at = m[0] === "else" ? m.index + 4 : matching(body, m.index + m[0].length - 1) + 1;
    const next = /\S/.exec(body.slice(at))!;
    const start = at + next.index;
    if (body[start] === "{") continue;
    const nested = /^(?:if|for|while)\s*\(/.exec(body.slice(start));
    let end = body.indexOf(";", start) + 1;
    if (nested) {
      const after = matching(body, start + nested[0].length - 1) + 1;
      const open = after + /\S/.exec(body.slice(after))!.index;
      end = body[open] === "{" ? matching(body, open) + 1 : body.indexOf(";", open) + 1;
    }
    body = `${body.slice(0, at)} { ${body.slice(start, end)} }${body.slice(end)}`;
  }
  return body;
}

const writes = (body: string, name: string) =>
  body.match(
    new RegExp(
      `(?<![.\\w])${name}(?:\\.\\w+|\\[[^\\]]*\\])*\\s*(?:[-+*/^%&|]|<<|>>)?=(?!=)|(?<![.\\w])${name}(?:\\+\\+|--)|(?:\\+\\+|--)${name}\\b`,
      "g",
    ),
  )?.length ?? 0;

function declarations(body: string): string {
  return body.replace(
    new RegExp(`(^|[;{(]\\s*|\\n\\s*)(const\\s+)?(${TYPE}|Fs\\w+)\\s+(\\w[^;]*);`, "g"),
    (_all, lead: string, constant: string | undefined, type: string, list: string) =>
      lead +
      splitTop(list, ",")
        .map((item) => {
          const [, name, value] = /^\s*(\w+)\s*(?:=\s*([\s\S]*))?$/.exec(item)!;
          const wgsl = TYPES[type] ?? type;
          if (constant) return `const ${name} = ${value};`;
          if (value === undefined) return `var ${name}: ${wgsl};`;
          const loop = lead.trim() === "(";
          return loop || writes(body, name!) > 1
            ? `var ${name}: ${wgsl} = ${value};`
            : `let ${name} = ${value};`;
        })
        .join(" "),
  );
}

const words = (text: string) =>
  text
    .replace(/\b(\w+)(\s*\()/g, (all, name: string, open: string) =>
      Object.hasOwn(TYPES, name)
        ? TYPES[name] + open
        : Object.hasOwn(CALLS, name)
          ? CALLS[name] + open
          : all,
    )
    .replace(/\batan(\((?:[^(),]|\([^()]*\))*,)/g, "atan2$1");

export function glslToWgsl(source: string): string {
  const text = source
    .replace(/\r/g, "")
    .replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "")
    .replace(/^\s*(?:#|precision|uniform|varying|in |out ).*$/gm, "")
    .replace(RESERVED, "$1_");
  let out = "";
  let at = 0;
  const signature = new RegExp(`\\b(${TYPE}|void|Fs\\w+)\\s+(\\w+)\\s*\\(([^)]*)\\)\\s*\\{`, "g");
  let m: RegExpExecArray | null;
  while ((m = signature.exec(text))) {
    const open = m.index + m[0].length - 1;
    const end = matching(text, open);
    out += topLevel(text.slice(at, m.index));
    let body = text.slice(open + 1, end);
    let copies = "";
    const params = splitTop(m[3]!, ",")
      .filter((p) => p.trim())
      .map((p) => {
        const [, way, type, name] =
          /^\s*(?:const\s+)?(?:(inout|out|in)\s+)?(?:highp\s+|mediump\s+)?(\w+)\s+(\w+)\s*$/.exec(
            p,
          )!;
        const wgsl = TYPES[type!] ?? type;
        if (way === "out" || way === "inout") {
          body = body.replace(new RegExp(`(?<![.\\w])${name}\\b`, "g"), `(*${name})`);
          return `${name}: ptr<function, ${wgsl}>`;
        }
        if (type === "sampler2D" || type === "sampler2DArray" || type === "samplerCube") {
          const kind = { sampler2D: "2d", sampler2DArray: "2d_array", samplerCube: "cube" }[type];
          return `${name}: texture_${kind}<f32>, ${name}Sampler: sampler`;
        }
        if (!writes(body, name!)) return `${name}: ${wgsl}`;
        copies += `\n  var ${name} = ${name}In;`;
        return `${name}In: ${wgsl}`;
      });
    const result = m[1] === "void" ? "" : ` -> ${TYPES[m[1]!] ?? m[1]}`;
    out += `fn ${m[2]}(${params.join(", ")})${result} {${copies}${words(ternaries(declarations(braces(body))))}}`;
    at = signature.lastIndex = end + 1;
  }
  return (out + topLevel(text.slice(at))).replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

const topLevel = (text: string) =>
  words(declarations(text)).replace(
    /struct (\w+) \{([^}]*)\};?/g,
    (_all, name: string, fields: string) =>
      `struct ${name} {${fields.replace(/(?:var\s+)?(\w+)(?::\s*|\s+)(\w+);/g, (_f, a: string, b: string) => (Object.hasOwn(TYPES, a) ? `${b}: ${TYPES[a]},` : `${a}: ${b},`))}}`,
  );

if (import.meta.main) process.stdout.write(glslToWgsl(await Bun.stdin.text()));
