import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");
const SKILL_DIR = join(REPO_ROOT, ".claude/skills/shader-art-coding");
const SCRIPTS_DIR = join(SKILL_DIR, "scripts");
const GLSL_TOOLS = join(SCRIPTS_DIR, "glsl_tools.py");
const STUDIES_DIR = join(REPO_ROOT, "vault/glsl-studies");
const STUDIES_INDEX = join(STUDIES_DIR, "index.json");

const DISPLAY_TONEMAP_FNS = [
  "tonemapAgX",
  "tonemapAgXPunchy",
  "tonemapNeutral",
  "tonemapACES",
  "tonemapReinhard",
  "linearToSrgb",
  "ditherTPDF",
] as const;

const HELP = `Query, extract, bundle, and validate MIT-licensed GLSL helpers from .claude/skills/shader-art-coding.
Works from the repo root or any films/<name>/ directory.

Built-in mc-films Three.js APIs (prefer these before authoring custom GLSL):
  film-stage/shaders   GLSL_CHUNKS, applyStochasticTiling, applySurfaceWeathering,
                       applyHeightFog, applyProceduralRelief, applyRealismDefaults, createShaderMaterial
  film-stage/surfaces  createAnalyticWater
  film-stage/sky       createPhysicalSkyDome, createVolumetricCloudDome

Usage:
  bun run shader modules [--json]
  bun run shader search <words...>
  bun run shader examples <exactName>
  bun run shader snippet <fn1> [fn2...] [--no-docs] [--json]
  bun run shader bundle <file.glsl> [-o <out.glsl>] [--no-docs]
  bun run shader check [file.glsl...] [--standalone] [--variants] [--defs] [--require-compiler]
  bun run shader studies list [category] [--json]
  bun run shader studies search <words...> [--json]
  bun run shader studies show <id> [--json]
  bun run shader studies source <id> [--live] [--json]

Commands:
  modules     List all 25 GLSL modules with function counts and summaries
  search      Search library functions by name, summary, or @use tags
  examples    Locate template and multipass call sites for an exact function name
  snippet     Extract transitive dependency-ordered GLSL helpers ready for ShaderMaterial / onBeforeCompile
  bundle      Inline transitive library dependencies into a standalone Shadertoy/GLSL file
  check       Lint (and compile via glslangValidator if installed) a GLSL file or the whole skill
  studies     Browse, search, and read MIT GLSL studies in vault/glsl-studies

Examples:
  bun run shader modules --json
  bun run shader search water fresnel
  bun run shader examples waterWaveD
  bun run shader snippet waterWaveD fresnelDielectric
  bun run shader check my-pass.glsl --standalone --variants
  bun run shader studies search water --json`;

const fail = (message: string, code = 2): never => {
  console.error(message);
  process.exit(code);
};

const resolvePython = (): string => {
  const candidates = process.platform === "win32" ? ["python", "python3"] : ["python3", "python"];
  for (const bin of candidates) {
    const found = Bun.which(bin);
    if (found) return found;
  }
  return candidates[0]!;
};

const envWithScoop = (): NodeJS.ProcessEnv => {
  if (process.platform !== "win32") return process.env;
  const candidates = [
    join(homedir(), "scoop", "shims"),
    join(homedir(), "scoop", "apps", "glslang", "current", "bin"),
  ].filter((dir) => existsSync(dir));
  if (candidates.length === 0) return process.env;
  const current = process.env.PATH ?? "";
  const sep = ";";
  const missing = candidates.filter((dir) => !current.toLowerCase().includes(dir.toLowerCase()));
  if (missing.length === 0) return process.env;
  return { ...process.env, PATH: [...missing, current].filter(Boolean).join(sep) };
};

const runPython = (args: string[], inheritStdio = false, timeout = 30_000) => {
  if (!existsSync(GLSL_TOOLS)) {
    fail(`Missing glsl_tools.py at ${GLSL_TOOLS}`, 1);
  }
  const py = resolvePython();
  const res = spawnSync(py, ["-B", ...args], {
    cwd: process.cwd(),
    env: envWithScoop(),
    encoding: "utf8",
    timeout,
    stdio: inheritStdio ? "inherit" : "pipe",
  });
  if (res.error) {
    fail(`Failed to run ${py}: ${res.error.message}`, 1);
  }
  return res;
};

const forwardToGlslTools = (args: string[], timeout = 30_000): never => {
  const res = runPython([GLSL_TOOLS, ...args], true, timeout);
  process.exit(res.status ?? 1);
};

interface ModuleInfo {
  name: string;
  functionCount: number;
  summary: string;
}

const PY_MODULES = `import json, sys
sys.path.insert(0, sys.argv[1])
import glsl_tools as g
lib = g.Library()
out = []
for mod in lib.modules:
    fns = sum(1 for it in lib.items if it.module == mod and it.kind == "fn")
    summary = lib.modules[mod].split(". ")[0].split(": ", 1)[-1]
    out.append({"name": mod, "functionCount": fns, "summary": summary})
print(json.dumps(out))`;

const cmdModules = (args: string[]): void => {
  let asJson = false;
  for (const arg of args) {
    if (arg === "--json") asJson = true;
    else fail(`Unknown argument for modules: ${arg} (--help for usage)`);
  }
  const res = runPython(["-c", PY_MODULES, SCRIPTS_DIR]);
  if (res.status !== 0) fail(res.stderr?.trim() || "Failed to read GLSL modules", res.status ?? 1);
  const modules = JSON.parse(res.stdout) as ModuleInfo[];
  const totalFunctions = modules.reduce((sum, m) => sum + m.functionCount, 0);
  if (asJson) {
    console.log(JSON.stringify({ modules, totalFunctions }, null, 2));
    return;
  }
  const width = Math.max(14, ...modules.map((m) => m.name.length + 2));
  for (const mod of modules) {
    console.log(
      `${mod.name.padEnd(width)}${String(mod.functionCount).padStart(2)} fns  ${mod.summary}`,
    );
  }
  console.log(`\n${modules.length} modules, ${totalFunctions} functions`);
};

const PY_CHECK_SYMBOLS = `import json, sys
sys.path.insert(0, sys.argv[1])
import glsl_tools as g
lib = g.Library()
syms = sys.argv[2:]
missing = [s for s in syms if s not in lib.by_name]
print(json.dumps({"missing": missing}))`;

const stripStubWrapper = (bundled: string): string => {
  const withoutVersion = bundled.replace(/^#version[^\r\n]*\r?\n?/gm, "");
  const cut = withoutVersion.search(/\r?\n\/\/ ---- shader ----(?:\r?\n|$)/);
  const body = cut >= 0 ? withoutVersion.slice(0, cut) : withoutVersion;
  return body.replace(/^\s+/, "").trimEnd();
};

const cmdSnippet = (args: string[]): void => {
  let asJson = false;
  let noDocs = false;
  const symbols: string[] = [];
  for (const arg of args) {
    if (arg === "--json") asJson = true;
    else if (arg === "--no-docs") noDocs = true;
    else if (arg.startsWith("-")) fail(`Unknown option for snippet: ${arg} (--help for usage)`);
    else symbols.push(arg);
  }
  if (symbols.length === 0) {
    fail("snippet requires at least one function name (e.g. bun run shader snippet waterWaveD)");
  }

  const checkRes = runPython(["-c", PY_CHECK_SYMBOLS, SCRIPTS_DIR, ...symbols]);
  if (checkRes.status !== 0) {
    fail(checkRes.stderr?.trim() || "Failed to inspect GLSL library symbols", checkRes.status ?? 1);
  }
  const { missing } = JSON.parse(checkRes.stdout) as { missing: string[] };
  if (missing.length > 0) {
    fail(
      `Unknown GLSL symbol(s): ${missing.join(", ")}. Run "bun run shader search <words>" to find functions.`,
    );
  }

  const dir = mkdtempSync(join(tmpdir(), "mc-shader-snippet-"));
  try {
    const stubPath = join(dir, "stub.glsl");
    const calls = symbols.map((sym) => `  ${sym};`).join("\n");
    writeFileSync(
      stubPath,
      `void mainImage(out vec4 fragColor, in vec2 fragCoord) {\n${calls}\n  fragColor = vec4(0.0);\n}\n`,
      "utf8",
    );
    const bundleArgs = [GLSL_TOOLS, "bundle", stubPath, ...(noDocs ? ["--no-docs"] : [])];
    const bundleRes = runPython(bundleArgs);
    if (bundleRes.status !== 0) {
      fail(bundleRes.stderr?.trim() || "glsl_tools.py bundle failed", bundleRes.status ?? 1);
    }
    const glsl = stripStubWrapper(bundleRes.stdout);
    const flagged = DISPLAY_TONEMAP_FNS.filter(
      (fn) => symbols.includes(fn) || new RegExp(`\\b${fn}\\b`).test(glsl),
    );
    const warnings = flagged.length
      ? [
          `WARNING: ${flagged.join(", ")} performs display tonemapping/sRGB/dithering. In mc-films, film-stage/post already owns AgX + HueSaturation + TPDF dither — omit these inside scene-linear Three.js materials to avoid double-tonemapping.`,
        ]
      : [];
    for (const w of warnings) console.error(w);
    if (asJson) {
      console.log(JSON.stringify({ requested: symbols, warnings, glsl }, null, 2));
      return;
    }
    process.stdout.write(`${glsl}\n`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

interface StudyEntry {
  id: string;
  category: string;
  number: string;
  name: string;
  path: string;
  live: string;
  standalone: boolean;
  lines: number;
  liveLines: number;
  summary: string;
  tags: string[];
}

interface StudiesIndex {
  source: string;
  license: string;
  count: number;
  categories: string[];
  studies: StudyEntry[];
}

const loadStudiesIndex = (): StudiesIndex => {
  if (!existsSync(STUDIES_INDEX)) {
    fail(`Missing glsl-studies index at ${STUDIES_INDEX}`, 1);
  }
  return JSON.parse(readFileSync(STUDIES_INDEX, "utf8")) as StudiesIndex;
};

const findStudy = (index: StudiesIndex, query: string): StudyEntry => {
  const norm = query.replace(/\.glsl$/, "");
  const match = index.studies.find(
    (s) =>
      s.id === norm ||
      s.path === query ||
      s.live === query ||
      `${s.category}/${s.path.split("/").pop()?.replace(/\.glsl$/, "")}` === norm,
  );
  if (!match) {
    return fail(`Unknown study "${query}". Run "bun run shader studies search <words>" to find studies.`);
  }
  return match;
};

const cmdStudies = (args: string[]): void => {
  const asJson = args.includes("--json");
  const clean = args.filter((a) => a !== "--json");
  const [action, ...rest] = clean;
  if (!action) {
    fail("studies requires list, search, show, or source (--help for usage)");
  }
  const index = loadStudiesIndex();

  if (action === "list") {
    const category = rest[0];
    if (rest.length > 1 || category?.startsWith("-")) {
      fail("Usage: bun run shader studies list [category] [--json]");
    }
    const studies = category
      ? index.studies.filter((s) => s.category === category)
      : index.studies;
    if (category && studies.length === 0) {
      fail(`Unknown category "${category}". Available: ${index.categories.join(", ")}`);
    }
    if (asJson) {
      console.log(
        JSON.stringify(
          { count: studies.length, categories: index.categories, studies },
          null,
          2,
        ),
      );
      return;
    }
    if (!category) {
      const counts = new Map<string, number>();
      for (const s of studies) counts.set(s.category, (counts.get(s.category) ?? 0) + 1);
      for (const cat of index.categories) {
        console.log(`${cat.padEnd(16)} ${String(counts.get(cat) ?? 0).padStart(3)} studies`);
      }
      console.log(`\n${studies.length} studies across ${index.categories.length} categories`);
      return;
    }
    for (const s of studies) {
      console.log(`${s.id.padEnd(18)} ${String(s.lines).padStart(4)}L  ${s.name} — ${s.summary}`);
    }
    console.log(`\n${studies.length} studies in ${category}`);
    return;
  }

  if (action === "search") {
    const terms = rest
      .filter((a) => !a.startsWith("-"))
      .flatMap((w) => w.toLowerCase().split(/\s+/))
      .filter(Boolean);
    if (terms.length === 0 || rest.some((a) => a.startsWith("-"))) {
      fail("Usage: bun run shader studies search <words...> [--json]");
    }
    const scored = index.studies
      .map((s) => {
        const name = s.name.toLowerCase();
        const cat = s.category.toLowerCase();
        const summary = s.summary.toLowerCase();
        let score = 0;
        for (const t of terms) {
          if (s.id.toLowerCase() === t || cat === t) score += 8;
          if (name.includes(t)) score += 5;
          if (s.tags.includes(t)) score += 3;
          if (summary.includes(t)) score += 2;
        }
        return { score, study: s };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.study.id.localeCompare(b.study.id))
      .slice(0, 25);

    if (asJson) {
      console.log(
        JSON.stringify(
          { query: terms, count: scored.length, results: scored.map((x) => x.study) },
          null,
          2,
        ),
      );
      return;
    }
    if (scored.length === 0) {
      console.log("no matches");
      return;
    }
    for (const { study: s } of scored) {
      console.log(`${s.id.padEnd(20)} ${String(s.lines).padStart(4)}L  ${s.name}`);
      console.log(`  ${s.summary} (${s.path})`);
    }
    return;
  }

  if (action === "show") {
    if (rest.length !== 1 || rest[0]?.startsWith("-")) {
      fail("Usage: bun run shader studies show <id> [--json]");
    }
    const study = findStudy(index, rest[0]!);
    if (asJson) {
      console.log(JSON.stringify(study, null, 2));
      return;
    }
    console.log(`${study.id} — ${study.name}`);
    console.log(`category:   ${study.category}`);
    console.log(`path:       vault/glsl-studies/${study.path} (${study.lines} lines)`);
    console.log(`live:       vault/glsl-studies/${study.live} (${study.liveLines} lines)`);
    console.log(`standalone: ${study.standalone}`);
    console.log(`summary:    ${study.summary}`);
    console.log(`tags:       ${study.tags.join(", ")}`);
    return;
  }

  if (action === "source") {
    const live = rest.includes("--live");
    const targets = rest.filter((a) => a !== "--live");
    if (targets.length !== 1 || targets[0]?.startsWith("-")) {
      fail("Usage: bun run shader studies source <id> [--live] [--json]");
    }
    const study = findStudy(index, targets[0]!);
    const rel = live ? study.live : study.path;
    const abs = join(STUDIES_DIR, rel);
    const code = readFileSync(abs, "utf8");
    if (asJson) {
      console.log(JSON.stringify({ id: study.id, file: rel, source: code }, null, 2));
      return;
    }
    process.stdout.write(code.endsWith("\n") ? code : `${code}\n`);
    return;
  }

  fail(`Unknown studies action "${action}". Expected list, search, show, or source.`);
};

const argv = process.argv.slice(2);
if (
  argv.length === 0 ||
  argv.includes("--help") ||
  argv.includes("-h") ||
  argv[0] === "help"
) {
  console.log(HELP);
  process.exit(0);
}

const [sub, ...rest] = argv;
if (sub === "modules") {
  cmdModules(rest);
} else if (sub === "snippet") {
  cmdSnippet(rest);
} else if (sub === "studies") {
  cmdStudies(rest);
} else if (sub === "search") {
  if (rest.length === 0) fail("search requires at least one keyword: bun run shader search water");
  forwardToGlslTools(["search", ...rest]);
} else if (sub === "examples") {
  if (rest.length !== 1 || rest[0]?.startsWith("-")) {
    fail("examples requires one exact function name: bun run shader examples waterWaveD");
  }
  forwardToGlslTools(["examples", rest[0]!]);
} else if (sub === "bundle") {
  if (rest.length === 0) fail("bundle requires a shader file: bun run shader bundle pass.glsl");
  forwardToGlslTools(["bundle", ...rest]);
} else if (sub === "check") {
  forwardToGlslTools(["check", ...rest], 120_000);
} else {
  fail(
    `Unknown subcommand "${sub}". Expected modules, search, examples, snippet, bundle, check, or studies (--help for usage).`,
  );
}
