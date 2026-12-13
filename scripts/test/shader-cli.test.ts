import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const SHADER_CLI = join(REPO_ROOT, "scripts/shader.ts");
const SKILLS_CLI = join(REPO_ROOT, "packages/live-studio/skills.mjs");
const REAL_FILM_TEMPLATE = join(REPO_ROOT, "templates/real-film");

const runShader = (args: string[], cwd = REPO_ROOT) =>
  spawnSync("bun", [SHADER_CLI, ...args], { cwd, encoding: "utf8", timeout: 30_000 });

test("shader modules --json lists all 25 GLSL modules with counts and summaries", () => {
  const res = runShader(["modules", "--json"]);
  expect(res.status).toBe(0);
  const parsed = JSON.parse(res.stdout) as {
    modules: { name: string; functionCount: number; summary: string }[];
    totalFunctions: number;
  };
  expect(parsed.modules).toHaveLength(25);
  expect(parsed.totalFunctions).toBeGreaterThan(250);
  const byName = new Map(parsed.modules.map((m) => [m.name, m]));
  expect(byName.get("water")?.functionCount).toBeGreaterThanOrEqual(8);
  expect(byName.get("hash")?.summary).toContain("integer hashes");
  expect(byName.get("atmosphere")?.summary).toContain("skies");
  expect(byName.get("volume")?.functionCount).toBeGreaterThanOrEqual(20);
});

test("shader search and examples forward cleanly to glsl_tools.py", () => {
  const searchRes = runShader(["search", "water", "fresnel"]);
  expect(searchRes.status).toBe(0);
  expect(searchRes.stdout).toContain("water: float fresnelDielectric");

  const exRes = runShader(["examples", "waterWaveD"]);
  expect(exRes.status).toBe(0);
  expect(exRes.stdout).toContain("glsl/water.glsl: vec4 waterWaveD");
  expect(exRes.stdout).toContain("coastal-water.glsl");
});

test("shader snippet extracts transitive dependencies and strips wrapper", () => {
  const res = runShader(["snippet", "waterWaveD", "fresnelDielectric"]);
  expect(res.status).toBe(0);
  expect(res.stderr).toBe("");
  expect(res.stdout).toContain("const float TAU");
  expect(res.stdout).toContain("float waterDispersion(");
  expect(res.stdout).toContain("vec4 waterWaveD(");
  expect(res.stdout).toContain("float fresnelDielectric(");
  expect(res.stdout).not.toContain("mainImage(");
  expect(res.stdout).not.toContain("#version");
  expect(res.stdout).not.toContain("// ---- shader ----");
  expect(res.stdout.indexOf("waterDispersion(")).toBeLessThan(
    res.stdout.indexOf("vec4 waterWaveD("),
  );
});

test("shader snippet warns against double-tonemap and rejects unknown symbols", () => {
  const warnRes = runShader(["snippet", "tonemapAgX", "ditherTPDF", "--json"]);
  expect(warnRes.status).toBe(0);
  expect(warnRes.stderr).toContain("film-stage/post");
  const payload = JSON.parse(warnRes.stdout) as {
    requested: string[];
    warnings: string[];
    glsl: string;
  };
  expect(payload.requested).toEqual(["tonemapAgX", "ditherTPDF"]);
  expect(payload.warnings.length).toBe(1);
  expect(payload.warnings[0]).toContain("double-tonemapping");
  expect(payload.glsl).toContain("vec3 tonemapAgX(");
  expect(payload.glsl).toContain("vec3 ditherTPDF(");
  expect(payload.glsl).toContain("vec2 hash22(");

  const badRes = runShader(["snippet", "nonExistentGlslFnXYZ"]);
  expect(badRes.status).toBe(2);
  expect(badRes.stderr).toContain("nonExistentGlslFnXYZ");
});

test("shader works from template/film subdirs and bundles/checks GLSL files", () => {
  const dir = mkdtempSync(join(tmpdir(), "shader-cli-bundle-"));
  try {
    const src = join(dir, "pass.glsl");
    const out = join(dir, "out.glsl");
    writeFileSync(
      src,
      "void mainImage(out vec4 fragColor, in vec2 fragCoord) {\n  vec2 h = hash22(floor(fragCoord));\n  fragColor = vec4(h, 0.0, 1.0);\n}\n",
      "utf8",
    );
    const helpFromFilm = runShader(["--help"], REAL_FILM_TEMPLATE);
    expect(helpFromFilm.status).toBe(0);
    expect(helpFromFilm.stdout).toContain("film-stage/shaders");

    const bundleRes = runShader(["bundle", src, "-o", out], REAL_FILM_TEMPLATE);
    expect(bundleRes.status).toBe(0);
    expect(existsSync(out)).toBe(true);
    const bundled = readFileSync(out, "utf8");
    expect(bundled).toContain("vec2 hash22(");
    expect(bundled).toContain("uvec3 pcg3d(");

    const checkRes = runShader(["check", out, "--standalone"], REAL_FILM_TEMPLATE);
    expect(checkRes.status).toBe(0);
    expect(checkRes.stdout).toContain("0 error(s)");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("skills list --json parses folded YAML description for shader-art-coding", () => {
  const res = spawnSync("bun", [SKILLS_CLI, "list", "--json"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 15_000,
  });
  expect(res.status).toBe(0);
  const parsed = JSON.parse(res.stdout) as {
    success: boolean;
    data: { name: string; kind: string; description: string }[];
  };
  const skill = parsed.data.find((entry) => entry.name === "shader-art-coding");
  expect(skill?.kind).toBe("skill");
  expect(skill?.description).not.toBe(">-");
  expect(skill?.description).toStartWith(
    "Create, debug, optimize, port and explain procedural GLSL fragment shaders",
  );
  expect(skill?.description).toContain("WebGL2 (GLSL ES 3.00)");
  expect(skill?.description).not.toContain("\n");
});
