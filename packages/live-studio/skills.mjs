import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { cliArgs } from "./src/cli.mjs";

const DATA = fileURLToPath(new URL("../../skill-data", import.meta.url));
const AGENT_SKILLS = fileURLToPath(new URL("../../.claude/skills", import.meta.url));
const HELP = `Read the guides that ship with this checkout of mc-films.

Usage: bun run skills [list | get <name> | path [name]] [options]

Start here:
  bun run skills get core              Read the workflow, clocks, and command costs
  bun run skills get core --ref sound  Load the sound workflow and checks

Commands:
  list                                List available guides and repo agent skills (also the default)
  get <name>                          Print one guide
  path [name]                         Print the guide or repo skill directory as an absolute path
                                      Omit the name for the skill-data directory

Options:
  --ref <ref>                         Load one reference by path, filename, or stem. Repeat for more
  --full                              Load the guide and all references. Use with get and omit --ref
  --json                              Return structured output

Run bun run <command> --help for command flags.`;

const argv = cliArgs(HELP, ["--ref NAME", "--full", "--json"], 2);
const words = argv.filter(
  (a, i) => a !== "--full" && a !== "--json" && a !== "--ref" && argv[i - 1] !== "--ref",
);
const refs = argv.flatMap((a, i) => (argv[i - 1] === "--ref" ? [a] : []));
const json = argv.includes("--json");
const emit = (data) => console.log(JSON.stringify({ success: true, data }));
const fail = (why) => {
  console.error(why);
  process.exit(2);
};

const frontmatterOf = (text) => {
  const norm = text.replace(/\r\n?/g, "\n");
  const m = norm.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  return m ? m[1] : norm;
};

const yamlValue = (front, key) => {
  const lines = front.split("\n");
  const keyRe = new RegExp(`^${key}:\\s*(.*)$`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(keyRe);
    if (!m) continue;
    const raw = m[1].trim();
    const scalar = raw.match(/^([>|])([+-])?\d*$/);
    if (!scalar) return raw;
    const style = scalar[1];
    const chomp = scalar[2] ?? "";
    const block = [];
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (/^\s*$/.test(line)) {
        block.push("");
        continue;
      }
      if (!/^[ \t]/.test(line)) break;
      block.push(line);
    }
    while (block.length > 0 && block[block.length - 1] === "" && chomp !== "+") block.pop();
    const indents = block.filter((l) => l.length > 0).map((l) => l.match(/^[ \t]*/)[0].length);
    const minIndent = indents.length ? Math.min(...indents) : 0;
    const stripped = block.map((l) => (l.length >= minIndent ? l.slice(minIndent) : ""));
    if (style === "|") {
      return chomp === "+" ? `${stripped.join("\n")}\n` : stripped.join("\n");
    }
    const paragraphs = [];
    let current = [];
    for (const l of stripped) {
      if (l === "") {
        if (current.length) {
          paragraphs.push(current.join(" "));
          current = [];
        } else {
          paragraphs.push("");
        }
      } else if (/^[ \t]/.test(l)) {
        if (current.length) {
          paragraphs.push(current.join(" "));
          current = [];
        }
        paragraphs.push(l);
      } else {
        current.push(l);
      }
    }
    if (current.length) paragraphs.push(current.join(" "));
    return paragraphs.join("\n").trim();
  }
  return "";
};

const aboutFrom = (root, name) => {
  const text = readFileSync(join(root, name, "SKILL.md"), "utf8");
  const front = frontmatterOf(text);
  return {
    name,
    text,
    description: yamlValue(front, "description"),
    hidden: yamlValue(front, "hidden") === "true",
  };
};
const about = (name) => aboutFrom(DATA, name);
const oneLine = (text, max = 110) => {
  const first = text.split(/(?<=[.!?])\s+/)[0] ?? text;
  if (first.length <= max) return first;
  const cut = first.slice(0, max - 3);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}...`;
};
const guides = readdirSync(DATA)
  .filter((d) => existsSync(join(DATA, d, "SKILL.md")))
  .toSorted();
const agentSkills = existsSync(AGENT_SKILLS)
  ? readdirSync(AGENT_SKILLS)
      .filter((d) => existsSync(join(AGENT_SKILLS, d, "SKILL.md")))
      .toSorted()
  : [];
const files = (name) =>
  readdirSync(join(DATA, name), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && f.name !== "SKILL.md")
    .map((f) => relative(join(DATA, name), join(f.parentPath, f.name)).replaceAll("\\", "/"))
    .toSorted();

const [verb, name] = words;
if (!verb || verb === "list") {
  if (name)
    fail("list takes no guide name: bun run skills list; to read one: bun run skills get core");
  if (refs.length || argv.includes("--full"))
    fail("--ref and --full go with get: bun run skills get core --ref sound");
  const visible = guides.map(about).filter((g) => !g.hidden);
  const skills = agentSkills
    .map((s) => ({
      ...aboutFrom(AGENT_SKILLS, s),
      path: join(AGENT_SKILLS, s),
    }))
    .filter((s) => !s.hidden);
  if (json)
    emit([
      ...visible.map(({ name, description }) => ({ name, description, kind: "guide" })),
      ...skills.map(({ name, description, path }) => ({ name, description, kind: "skill", path })),
    ]);
  else {
    for (const g of visible) console.log(`${g.name.padEnd(12)}${g.description}`);
    if (skills.length) {
      const width = Math.max(12, ...skills.map((s) => s.name.length + 2));
      console.log(
        "\nRepo agent skills (open SKILL.md directly or run bun run skills path <name>):",
      );
      for (const s of skills) console.log(`  ${s.name.padEnd(width)}${oneLine(s.description)}`);
    }
    console.log("next: bun run skills get core  (or --ref <topic>, --full, path <skill>)");
  }
  process.exit(0);
}
if (refs.length && argv.includes("--full"))
  fail(
    "choose --ref for selected references, or --full for the guide and all references; not both",
  );
if (verb === "path") {
  if (refs.length || argv.includes("--full")) fail("--ref and --full go with get, not path");
  const dir = !name
    ? DATA
    : guides.includes(name)
      ? join(DATA, name)
      : agentSkills.includes(name)
        ? join(AGENT_SKILLS, name)
        : null;
  if (!dir) fail(`no guide or agent skill ${name}; bun run skills lists guides and repo skills`);
  if (json) emit({ path: dir });
  else console.log(dir);
  process.exit(0);
}
if (verb !== "get") fail(`no ${verb}: bun run skills (the list) or bun run skills get <guide>`);
if (!name)
  fail(`which guide? bun run skills get ${guides[0] ?? "core"} (the list: bun run skills)`);
if (!guides.includes(name)) {
  const own = join(DATA, "../.claude/skills", name, "SKILL.md");
  fail(
    existsSync(own)
      ? `${name} is an agent skill of its own, not an mc-films guide: open ${relative(process.cwd(), own).replaceAll("\\", "/")}; its directory: bun run skills path ${name}`
      : `no guide ${name}; the guides: ${guides.join(", ")}`,
  );
}

const REF_ALIASES = { audio: "sound" };
const all = files(name);
const pick = (want) => {
  const w = want.replace(/\.md$/, "");
  const matchRef = (target, stem) =>
    all.filter(
      (p) =>
        p === target ||
        p.replace(/\.md$/, "") === stem ||
        p.split("/").at(-1).replace(/\.md$/, "") === stem,
    );
  let hits = matchRef(want, w);
  if (hits.length === 1) return hits[0];
  const alias = REF_ALIASES[w.toLowerCase()];
  if (hits.length === 0 && alias) {
    hits = matchRef(alias, alias);
    if (hits.length === 1) return hits[0];
  }
  const doc = [...about(name).text.matchAll(/([\w./-]+\.md)\b/g)]
    .map((m) => m[1])
    .find(
      (p) =>
        !p.startsWith("references/") &&
        existsSync(join(DATA, "..", p)) &&
        p.split("/").at(-1).replace(/\.md$/, "").toLowerCase() === w.toLowerCase(),
    );
  if (doc)
    fail(
      `${want} is a repo file, not a reference: open ${relative(process.cwd(), join(DATA, "..", doc)).replaceAll("\\", "/")}`,
    );
  fail(
    `${hits.length ? `${want} could be ${hits.join(" or ")}: give the path` : `${name} has no ${want}`}. ${
      all.length ? `Its references: ${all.join(", ")}` : `${name} has no references`
    }`,
  );
};
const show = (path, text, many) =>
  console.log(`${many ? `--- ${path} ---\n\n` : ""}${text.trimEnd()}\n`);
const chosen = refs.length
  ? [...new Set(refs.map(pick))]
  : ["SKILL.md", ...(argv.includes("--full") ? all : [])];
if (json) {
  emit({
    name,
    description: about(name).description,
    references: all,
    files: chosen.map((path) => ({ path, content: readFileSync(join(DATA, name, path), "utf8") })),
  });
  process.exit(0);
}
for (const p of chosen) show(p, readFileSync(join(DATA, name, p), "utf8"), chosen.length > 1);
