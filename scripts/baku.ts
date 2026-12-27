import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { cliArgs, resolveFilmDir } from "../packages/live-studio/src/cli.mjs";
import { defaultGpuLockPath, isPidAlive } from "../packages/live-studio/src/gpu-lock.mjs";
import {
  BAKU_CANONICAL_HOST_CONFIG,
  type BakuHostConfigInspection,
  type BakuSkillLocations,
  findBaku,
  findBakuGlobalSkill,
  findBakuSkills,
  inspectBakuHostConfig,
  resolveBakuConfigPath,
  type ToolProbe,
} from "./setup_check_probes.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");

export const BAKU_RECIPE_NAMES = [
  "hero-prop",
  "lightmap-bake",
  "delight-pbr",
  "lint-glb",
] as const;

export type BakuRecipeName = (typeof BAKU_RECIPE_NAMES)[number];

export type BakuExecFn = (
  bin: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
) => { status: number | null; stdout: string; stderr: string; error?: string };

export interface GpuLockStatus {
  path: string;
  active: boolean;
  pid: number | null;
  film: string | null;
  what: string | null;
}

export interface BakuStatusReport {
  installed: boolean;
  ready: boolean;
  ba: { path: string; version: string | null } | null;
  hostConfig: BakuHostConfigInspection;
  skill: { path: string; exists: boolean };
  skills: BakuSkillLocations;
  gpuLock: GpuLockStatus;
  sessions: unknown;
  gpuStatus: unknown;
  warnings: string[];
}

export interface BakuSetupResult {
  ok: boolean;
  dryRun: boolean;
  install: {
    ran: boolean;
    skippedReason?: string;
    command?: string[];
    status: number | null;
    error?: string;
  };
  config: BakuInitConfigResult;
  runtimeDir: {
    dir: string;
    configured: boolean;
    skippedReason?: string;
    error?: string;
  };
  skills: {
    sourceDir: string | null;
    synced: string[];
    skipped: string[];
    error?: string;
  };
  status: BakuStatusReport;
}

export interface BakuInitConfigResult {
  configPath: string;
  written: boolean;
  dryRun: boolean;
  config: Record<string, unknown>;
  runtimeDir: string;
  runtimePathWarning: string | null;
}

export interface BakuRecipeOutput {
  name: BakuRecipeName;
  scriptPath: string;
  scriptCode: string;
  manifestPath: string;
  manifest: Record<string, unknown>;
  cliHints: string[];
  writtenFiles: string[];
}

export interface BakuShutdownResult {
  ran: boolean;
  command: string[];
  status: number | null;
  stdout: string;
  stderr: string;
  error?: string;
  skippedReason?: string;
}

const HELP = `Clean-room wrapper for the optional Baku (ba) headless Blender 5.3 CLI.
Works from the repo root or any films/<name>/ directory.

Detailed objects the shelves lack (machinery, tools, furniture, vehicles, sets) are modelled here and
exported as GLB, not written as Three.js geometry. When and how: bun run skills get core --ref film.
Without ba, use stock Blender 4.2+: blender -b -P <script.py>.

Usage:
  bun run baku setup [--skip-install] [--force] [--dry-run] [--json]
  bun run baku status [--json]
  bun run baku doctor [--json]
  bun run baku init-config [--force] [--dry-run] [--config <path>] [--json]
  bun run baku recipe <hero-prop|lightmap-bake|delight-pbr|lint-glb> [--film <dir>] [--out <dir>] [--slug <name>] [--write] [--json]
  bun run baku shutdown [--all | --session <name>] [--kill] [--json]

Subcommands:
  setup        Fresh-machine setup (alias: bun run setup:baku): install ba, write 17-key config, set BAKU_RUNTIME_DIR=C:\\baku on Windows, sync skills to Claude + Antigravity
  status       Report ba binary, session list, bare ba gpu status, host config, skills, and live GPU lock
  doctor       Full readiness check with warnings and RTX 2060 6GB safety recommendations
  init-config  Write or merge the safe 17-key RTX 2060 6GB host config (%APPDATA%\\baku\\config.json)
  recipe       Generate clean-room Psychoscript (.js) + Three.js handoff manifest templates
  shutdown     Stop running Baku daemon(s) cleanly before starting bun run render

Examples:
  bun run setup:baku
  bun run baku doctor --json
  bun run baku init-config --dry-run
  bun run baku recipe lightmap-bake --film my-film --write
  bun run baku shutdown --all`;

export const defaultExecBa: BakuExecFn = (bin, args, env = process.env) => {
  const res = spawnSync(bin, args, {
    env,
    encoding: "utf8",
    windowsHide: true,
    timeout: 10_000,
  });
  return {
    status: res.status,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
    ...(res.error ? { error: res.error.message } : {}),
  };
};

function tryParseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return trimmed;
  }
}

function inspectGpuRenderLock(
  lockPath = defaultGpuLockPath(),
  checkAlive: (pid: number) => boolean = isPidAlive,
): GpuLockStatus {
  if (!existsSync(lockPath)) {
    return { path: lockPath, active: false, pid: null, film: null, what: null };
  }
  try {
    const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as {
      pid?: unknown;
      film?: unknown;
      what?: unknown;
    };
    const pid = typeof parsed.pid === "number" && Number.isInteger(parsed.pid) ? parsed.pid : null;
    const active = pid !== null && checkAlive(pid);
    return {
      path: lockPath,
      active,
      pid,
      film: typeof parsed.film === "string" && parsed.film ? parsed.film : null,
      what: typeof parsed.what === "string" && parsed.what ? parsed.what : null,
    };
  } catch {
    return { path: lockPath, active: false, pid: null, film: null, what: null };
  }
}

export function collectBakuStatus(
  opts: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    homeDir?: string;
    repoRoot?: string;
    lockPath?: string;
    probeTool?: (name: string) => ToolProbe | null;
    execBa?: BakuExecFn;
    isAlive?: (pid: number) => boolean;
  } = {},
): BakuStatusReport {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? homedir();
  const repoRoot = opts.repoRoot ?? REPO_ROOT;
  const execBa = opts.execBa ?? defaultExecBa;
  const ba = findBaku(env, { platform, homeDir, probeTool: opts.probeTool });
  const hostConfig = inspectBakuHostConfig(env, { platform, homeDir });
  const skill = findBakuGlobalSkill(homeDir);
  const skills = findBakuSkills(homeDir, repoRoot);
  const gpuLock = inspectGpuRenderLock(opts.lockPath, opts.isAlive);
  const warnings: string[] = [];

  if (!ba) {
    warnings.push(
      "ba binary not found (run bun run setup:baku; checked PATH and %LOCALAPPDATA%\\baku\\current\\bin\\ba.exe)",
    );
  }
  if (!hostConfig.ok) {
    warnings.push(...hostConfig.unsafeReasons);
  }
  if (hostConfig.runtimePathTooLong) {
    warnings.push(
      `BAKU_RUNTIME_DIR "${hostConfig.runtimeDir}" is ${hostConfig.runtimeDir.length} chars (> 80 risks Winsock 107-byte AF_UNIX truncation; run bun run setup:baku or set BAKU_RUNTIME_DIR=C:\\baku)`,
    );
  }
  if (!skills.gemini.exists) {
    warnings.push(`Antigravity Baku skill missing at ${skills.gemini.path} (run bun run setup:baku)`);
  }
  if (!skills.claude.exists) {
    warnings.push(`Claude Baku skill missing at ${skills.claude.path} (run bun run setup:baku)`);
  }
  if (!skills.repo.exists) {
    warnings.push(`repo Baku skill missing at ${skills.repo.path}`);
  }
  if (gpuLock.active) {
    warnings.push(
      `live-studio GPU lock active (pid ${gpuLock.pid ?? "?"} film ${gpuLock.film ?? "unknown"}); avoid concurrent Baku GPU renders on 6GB VRAM`,
    );
  }

  let sessions: unknown = null;
  let gpuStatus: unknown = null;
  if (ba) {
    const sessRes = execBa(ba.path, ["session.list"], env);
    if (sessRes.status === 0) {
      sessions = tryParseJson(sessRes.stdout);
    } else {
      const msg = (sessRes.stderr || sessRes.stdout || sessRes.error || "failed").trim();
      warnings.push(`ba session.list exited ${sessRes.status ?? "err"}: ${msg}`);
    }

    const gpuRes = execBa(ba.path, ["gpu", "status"], env);
    if (gpuRes.status === 0) {
      gpuStatus = tryParseJson(gpuRes.stdout);
    } else {
      const msg = (gpuRes.stderr || gpuRes.stdout || gpuRes.error || "failed").trim();
      warnings.push(`ba gpu status exited ${gpuRes.status ?? "err"}: ${msg}`);
    }
  }

  const ready = Boolean(ba && hostConfig.ok && !hostConfig.runtimePathTooLong);
  return {
    installed: Boolean(ba),
    ready,
    ba,
    hostConfig,
    skill,
    skills,
    gpuLock,
    sessions,
    gpuStatus,
    warnings,
  };
}

export function runBakuInitConfig(
  opts: {
    force?: boolean;
    dryRun?: boolean;
    configPath?: string;
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    homeDir?: string;
    createCacheDir?: boolean;
  } = {},
): BakuInitConfigResult {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? homedir();
  const dryRun = opts.dryRun ?? false;
  const force = opts.force ?? false;
  const configPath = opts.configPath
    ? resolve(opts.configPath)
    : resolveBakuConfigPath(env, { platform, homeDir });

  let existing: Record<string, unknown> = {};
  if (!force && existsSync(configPath)) {
    try {
      const parsed = JSON.parse(readFileSync(configPath, "utf8").replace(/^\uFEFF/, "")) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = { ...(parsed as Record<string, unknown>) };
        delete existing.farm;
      }
    } catch {
      existing = {};
    }
  }

  const merged: Record<string, unknown> = {
    ...BAKU_CANONICAL_HOST_CONFIG,
    ...(platform !== "win32"
      ? { cache_dir: join(homeDir, ".cache", "baku", "shader-cache") }
      : {}),
  };
  if (!force) {
    for (const [k, v] of Object.entries(existing)) {
      if (k === "farm") continue;
      merged[k] = v;
    }
    merged.gpu_slots = 1;
    merged.max_gpu_sessions = 1;
    const prevMinFree = typeof existing.gpu_min_free_mib === "number" ? existing.gpu_min_free_mib : 0;
    merged.gpu_min_free_mib = Math.max(BAKU_CANONICAL_HOST_CONFIG.gpu_min_free_mib, prevMinFree);
    for (const [k, v] of Object.entries(BAKU_CANONICAL_HOST_CONFIG)) {
      if (merged[k] === undefined) merged[k] = v;
    }
  }

  if (!dryRun) {
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(configPath, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
    if (
      opts.createCacheDir !== false &&
      typeof merged.cache_dir === "string" &&
      merged.cache_dir.trim()
    ) {
      try {
        mkdirSync(merged.cache_dir, { recursive: true });
      } catch {}
    }
  }

  const inspection = inspectBakuHostConfig(
    { ...env, BAKU_CONFIG: configPath },
    { platform, homeDir },
  );
  let runtimePathWarning: string | null = null;
  if (inspection.runtimePathTooLong || (platform === "win32" && !env.BAKU_RUNTIME_DIR?.trim())) {
    runtimePathWarning =
      platform === "win32"
        ? `Recommend setting short Windows runtime path: setx BAKU_RUNTIME_DIR C:\\baku (current: ${inspection.runtimeDir}, ${inspection.runtimeDir.length} chars; Winsock AF_UNIX cap is 107 bytes)`
        : `Runtime dir ${inspection.runtimeDir} exceeds 80 chars; set BAKU_RUNTIME_DIR=/tmp/baku`;
  }

  return {
    configPath,
    written: !dryRun,
    dryRun,
    config: merged,
    runtimeDir: inspection.runtimeDir,
    runtimePathWarning,
  };
}

function toPosixAbs(targetPath: string): string {
  return resolve(targetPath).replaceAll("\\", "/");
}

export function buildBakuRecipe(
  name: BakuRecipeName,
  opts: { outDir: string; filmDir?: string | null; slug?: string; write?: boolean },
): BakuRecipeOutput {
  const outDirAbs = resolve(opts.outDir);
  const filmBaseAbs = opts.filmDir ? resolve(opts.filmDir) : outDirAbs;
  const slug = (opts.slug || "baku-asset").replace(/[^a-zA-Z0-9_-]+/g, "-");
  const scriptPath = toPosixAbs(join(outDirAbs, `${name}.js`));
  const manifestPath = toPosixAbs(
    join(outDirAbs, name === "lightmap-bake" ? "lightmap.manifest.json" : `${name}.manifest.json`),
  );

  let scriptCode = "";
  let manifest: Record<string, unknown> = {};
  let cliHints: string[] = [];

  if (name === "hero-prop") {
    const absGlb = toPosixAbs(join(filmBaseAbs, "assets/public/props", `${slug}.glb`));
    const absBlend = toPosixAbs(join(outDirAbs, `${slug}.blend`));
    const absSources = toPosixAbs(join(filmBaseAbs, "assets/public/props/SOURCES.json"));
    const sourcesSnippet = {
      [`${slug}.glb`]: {
        title: slug,
        author: "local",
        source: "baku-procedural",
        license: "CC0-1.0",
        url: `local:baku-procedural/${slug}`,
      },
    };
    scriptCode = `await ba.session.reset({ width: 1920, height: 1080, fps: 30 });
bpy.ops.mesh.primitive_ico_sphere_add({ subdivisions: 3, radius: 0.4, location: [0, 0, 0.4] });
const prop = C.active_object;
prop.name = "HeroProp";
prop.data.shade_smooth();
await ba.mesh.sculpt_strokes({
  object: "HeroProp",
  space: "world",
  strokes: [{ op: "inflate", at: [0, 0, 0.6], radius: 0.18, strength: 0.015 }],
});
const lint = await ba.scene.lint({ near_gap_mm: 5 });
const exported = await ba.asset.export({
  path: ${JSON.stringify(absGlb)},
  format: "GLB",
  apply_modifiers: true,
  max_texture_edge: 2048,
  budget: { triangles: 50000, materials: 8, max_texture_edge: 2048 },
});
const warnings = Array.isArray(exported.warnings) ? exported.warnings : [];
await ba.session.save({ path: ${JSON.stringify(absBlend)} });
return { glb: exported.path, blend: ${JSON.stringify(absBlend)}, lint, warnings };
`;
    cliHints = [
      `ba script "${scriptPath}" --root "${toPosixAbs(outDirAbs)}"`,
      `bun run real-asset compress "${absGlb}"`,
    ];
    manifest = {
      recipe: "hero-prop",
      glb: absGlb,
      blend: absBlend,
      sourcesJsonPath: absSources,
      sourcesSnippet,
      postExportCommand: `bun run real-asset compress "${absGlb}"`,
      notes: [
        "Exports uncompressed GLB when max_texture_edge is set; run bun run real-asset compress afterwards for Meshopt + KTX2.",
        "Always check result.warnings[] on ba.asset.export.",
      ],
    };
  } else if (name === "lightmap-bake") {
    const absInput = toPosixAbs(join(outDirAbs, `${slug}-source.glb`));
    const absExr = toPosixAbs(join(filmBaseAbs, "assets/public/lightmaps", `${slug}-indirect.exr`));
    const absPng = toPosixAbs(join(filmBaseAbs, "assets/public/lightmaps", `${slug}-indirect.png`));
    const absGlb = toPosixAbs(join(filmBaseAbs, "assets/public/sets", `${slug}.glb`));
    scriptCode = `await ba.session.reset({ width: 1920, height: 1080, fps: 30 });
await ba.asset.import({ path: ${JSON.stringify(absInput)} });
C.scene.render.engine = "CYCLES";
C.scene.cycles.device = "GPU";
C.scene.cycles.denoiser = "OPENIMAGEDENOISE";
C.scene.cycles.samples = 64;
C.scene.render.bake.use_pass_direct = false;
C.scene.render.bake.use_pass_indirect = true;
C.scene.render.bake.use_pass_color = false;
const bakeImage = D.images.new("BakuIndirectLightmap", 1024, 1024, {
  alpha: false,
  float_buffer: true,
});
const target = Array.from(D.objects).find((o) => o.type === "MESH");
if (!target) throw new Error("lightmap-bake requires at least one MESH object");
await bpy.ops.object.select_all({ action: "DESELECT" });
C.view_layer.objects.active = target;
target.select_set(true);
while (target.data.uv_layers.length < 2) {
  target.data.uv_layers.new({ name: "UVMap_Lightmap" });
}
target.data.uv_layers.active_index = 1;
for (const slot of target.material_slots) {
  const mat = slot.material;
  if (!mat || !mat.use_nodes || !mat.node_tree) continue;
  const imgNode = mat.node_tree.nodes.new("ShaderNodeTexImage");
  imgNode.image = bakeImage;
  mat.node_tree.nodes.active = imgNode;
}
await bpy.ops.object.mode_set({ mode: "EDIT" });
await bpy.ops.uv.lightmap_pack({
  PREF_CONTEXT: "ALL_FACES",
  PREF_PACK_IN_ONE: true,
  PREF_NEW_UVLAYER: false,
  PREF_MARGIN_DIV: 0.15,
});
await bpy.ops.object.mode_set({ mode: "OBJECT" });
await bpy.ops.object.bake({ type: "DIFFUSE", pass_filter: ["INDIRECT"], margin: 8 });
await ba.image.save({
  image: bakeImage.name,
  path: ${JSON.stringify(absExr)},
  raw: true,
  bit_depth: 16,
});
const exported = await ba.asset.export({
  path: ${JSON.stringify(absGlb)},
  format: "GLB",
  apply_modifiers: true,
});
return {
  glb: exported.path,
  lightmapExr: ${JSON.stringify(absExr)},
  warnings: exported.warnings ?? [],
};
`;
    cliHints = [`ba script "${scriptPath}" --root "${toPosixAbs(outDirAbs)}"`];
    manifest = {
      recipe: "lightmap-bake",
      input: absInput,
      glb: absGlb,
      lightmapExr: absExr,
      lightmapPng: absPng,
      uvChannel: 1,
      flipY: false,
      recommendedIntensity: 1.0,
      recommendedIblDiffuseScale: 0.3,
    };
  } else if (name === "delight-pbr") {
    const absInput = toPosixAbs(join(outDirAbs, `${slug}-photo.png`));
    const absSurfaceDir = toPosixAbs(join(filmBaseAbs, "assets/public/surfaces", slug));
    const absMesh = toPosixAbs(join(outDirAbs, `${slug}.glb`));
    const absViews = toPosixAbs(join(outDirAbs, "cameras.json"));
    const absMask = toPosixAbs(join(outDirAbs, "uv-mask.png"));
    scriptCode = `const delighted = await ba.texture.delight({
  image: ${JSON.stringify(absInput)},
  out: ${JSON.stringify(absSurfaceDir)},
  pbr: true,
  strength: 0.85,
  specular_suppress: 0.6,
});
return {
  surfaceDir: ${JSON.stringify(absSurfaceDir)},
  files: delighted.files ?? [],
};
`;
    cliHints = [
      `ba script "${scriptPath}" --root "${toPosixAbs(filmBaseAbs)}"`,
      `ba texture delight "${absInput}" --out "${absSurfaceDir}" --pbr --strength 0.85 --specular-suppress 0.6`,
      `ba texture extract "${absInput}" --box 0,0,1023,1023 --out "${absSurfaceDir}" --size 1024 --tileable --delight --pbr`,
      `ba texture project "${absMesh}" --views "${absViews}" --out "${absSurfaceDir}" --material Default --mask "${absMask}" --delight --pbr`,
    ];
    manifest = {
      recipe: "delight-pbr",
      input: absInput,
      surfaceDir: absSurfaceDir,
      cliCommands: cliHints,
      expectedOutputs: ["albedo.png", "normal.png", "roughness.png", "height.png", "cavity.png"],
    };
  } else {
    const absInput = toPosixAbs(join(outDirAbs, `${slug}.glb`));
    const absTempGlb = toPosixAbs(join(outDirAbs, `.${slug}-lint-check.glb`));
    scriptCode = `await ba.session.reset({ width: 1280, height: 720, fps: 30 });
await ba.asset.import({ path: ${JSON.stringify(absInput)} });
const lint = await ba.scene.lint({ near_gap_mm: 5 });
const exported = await ba.asset.export({
  path: ${JSON.stringify(absTempGlb)},
  format: "GLB",
  budget: { triangles: 100000, materials: 16 },
});
const warnings = Array.isArray(exported.warnings) ? exported.warnings : [];
return {
  ok: Boolean(lint.ok) && warnings.length === 0,
  lint,
  gltf: exported.gltf ?? null,
  warnings,
};
`;
    cliHints = [`ba script "${scriptPath}" --root "${toPosixAbs(outDirAbs)}"`];
    manifest = {
      recipe: "lint-glb",
      input: absInput,
      tempExportPath: absTempGlb,
      nearGapMm: 5,
    };
  }

  const writtenFiles: string[] = [];
  if (opts.write) {
    mkdirSync(outDirAbs, { recursive: true });
    writeFileSync(scriptPath, scriptCode, "utf8");
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    writtenFiles.push(scriptPath, manifestPath);
  }

  return {
    name,
    scriptPath,
    scriptCode,
    manifestPath,
    manifest,
    cliHints,
    writtenFiles,
  };
}

export function runBakuShutdown(
  opts: {
    all?: boolean;
    session?: string;
    kill?: boolean;
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    homeDir?: string;
    probeTool?: (name: string) => ToolProbe | null;
    execBa?: BakuExecFn;
  } = {},
): BakuShutdownResult {
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? homedir();
  const execBa = opts.execBa ?? defaultExecBa;
  const ba = findBaku(env, { platform, homeDir, probeTool: opts.probeTool });
  if (!ba) {
    return {
      ran: false,
      command: [],
      status: 0,
      stdout: "",
      stderr: "",
      skippedReason: "ba binary not found",
    };
  }
  let args: string[];
  if (opts.session) {
    args = opts.kill
      ? ["daemon", "stop", "--session", opts.session, "--kill"]
      : ["--session", opts.session, "session.shutdown"];
  } else {
    args = ["daemon", "stop", "--all", ...(opts.kill ? ["--kill"] : [])];
  }
  const res = execBa(ba.path, args, env);
  return {
    ran: true,
    command: [ba.path, ...args],
    status: res.status,
    stdout: res.stdout,
    stderr: res.stderr,
    ...(res.error ? { error: res.error } : {}),
  };
}

export function runBakuSetup(
  opts: {
    skipInstall?: boolean;
    force?: boolean;
    dryRun?: boolean;
    configPath?: string;
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    homeDir?: string;
    repoRoot?: string;
    lockPath?: string;
    probeTool?: (name: string) => ToolProbe | null;
    execBa?: BakuExecFn;
    execShell?: BakuExecFn;
    isAlive?: (pid: number) => boolean;
  } = {},
): BakuSetupResult {
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? homedir();
  const repoRoot = opts.repoRoot ?? REPO_ROOT;
  const dryRun = opts.dryRun ?? false;
  const force = opts.force ?? false;
  const skipInstall = opts.skipInstall ?? false;
  const baseEnv: NodeJS.ProcessEnv = { ...(opts.env ?? process.env) };
  const execShell: BakuExecFn =
    opts.execShell ??
    ((bin, args, env) => {
      const res = spawnSync(bin, args, {
        env,
        encoding: "utf8",
        windowsHide: true,
        timeout: 600_000,
      });
      return {
        status: res.status,
        stdout: res.stdout ?? "",
        stderr: res.stderr ?? "",
        ...(res.error ? { error: res.error.message } : {}),
      };
    });

  const existingBa = findBaku(baseEnv, { platform, homeDir, probeTool: opts.probeTool });
  let install: BakuSetupResult["install"];
  if (skipInstall) {
    install = { ran: false, skippedReason: "--skip-install", status: 0 };
  } else if (existingBa && !force) {
    install = {
      ran: false,
      skippedReason: `already installed (${existingBa.version ?? existingBa.path})`,
      status: 0,
    };
  } else {
    const cmd =
      platform === "win32"
        ? [
            "powershell.exe",
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            "irm https://anoma.ly/release/baku/cli/stable/install-ps1 | iex",
          ]
        : ["sh", "-c", "curl -fsSL https://anoma.ly/release/baku/cli/stable/install | sh"];
    if (dryRun) {
      install = { ran: false, skippedReason: "dry-run", command: cmd, status: 0 };
    } else {
      const res = execShell(cmd[0]!, cmd.slice(1), baseEnv);
      install = {
        ran: true,
        command: cmd,
        status: res.status,
        ...(res.error || (res.status ?? 1) !== 0
          ? { error: (res.error || res.stderr || res.stdout || "installer failed").trim() }
          : {}),
      };
    }
  }

  const config = runBakuInitConfig({
    force,
    dryRun,
    configPath: opts.configPath,
    env: baseEnv,
    platform,
    homeDir,
    createCacheDir: !dryRun,
  });

  const desiredRuntimeDir = platform === "win32" ? "C:\\baku" : join(homeDir, ".baku");
  const currentRuntimeDir = baseEnv.BAKU_RUNTIME_DIR?.trim() || "";
  let runtimeDir: BakuSetupResult["runtimeDir"];
  if (platform !== "win32") {
    runtimeDir = {
      dir: currentRuntimeDir || desiredRuntimeDir,
      configured: false,
      skippedReason: "not needed on non-Windows",
    };
  } else if (currentRuntimeDir && Buffer.byteLength(currentRuntimeDir, "utf8") <= 80 && !force) {
    if (!dryRun) mkdirSync(currentRuntimeDir, { recursive: true });
    runtimeDir = {
      dir: currentRuntimeDir,
      configured: false,
      skippedReason: `already set (${currentRuntimeDir})`,
    };
  } else if (dryRun) {
    runtimeDir = {
      dir: desiredRuntimeDir,
      configured: false,
      skippedReason: "dry-run (would set User env BAKU_RUNTIME_DIR=C:\\baku)",
    };
  } else {
    mkdirSync(desiredRuntimeDir, { recursive: true });
    const setRes = execShell(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `[Environment]::SetEnvironmentVariable('BAKU_RUNTIME_DIR', '${desiredRuntimeDir}', 'User')`,
      ],
      baseEnv,
    );
    if (setRes.status === 0 && !setRes.error) {
      baseEnv.BAKU_RUNTIME_DIR = desiredRuntimeDir;
      runtimeDir = { dir: desiredRuntimeDir, configured: true };
    } else {
      runtimeDir = {
        dir: desiredRuntimeDir,
        configured: false,
        error: (setRes.error || setRes.stderr || "failed to set User BAKU_RUNTIME_DIR").trim(),
      };
    }
  }

  const bundledSkillDir =
    platform === "win32"
      ? join(
          baseEnv.LOCALAPPDATA?.trim() || join(homeDir, "AppData", "Local"),
          "baku",
          "current",
          "skills",
          "baku",
        )
      : join(homeDir, ".local", "share", "baku", "current", "skills", "baku");
  const repoSkillDir = join(repoRoot, ".claude", "skills", "baku");
  const sourceDir = existsSync(join(bundledSkillDir, "SKILL.md"))
    ? bundledSkillDir
    : existsSync(join(repoSkillDir, "SKILL.md"))
      ? repoSkillDir
      : null;

  const skillTargets = [
    join(homeDir, ".gemini", "config", "skills", "baku"),
    join(homeDir, ".claude", "skills", "baku"),
    ...(!existsSync(join(repoSkillDir, "SKILL.md")) ? [repoSkillDir] : []),
  ];
  const synced: string[] = [];
  const skipped: string[] = [];
  let skillError: string | undefined;
  if (!sourceDir) {
    skillError = `no Baku skill source found at ${bundledSkillDir} or ${repoSkillDir}`;
  } else {
    for (const target of skillTargets) {
      if (resolve(target) === resolve(sourceDir)) {
        skipped.push(target);
        continue;
      }
      if (dryRun) {
        skipped.push(`${target} (dry-run)`);
        continue;
      }
      try {
        mkdirSync(dirname(target), { recursive: true });
        cpSync(sourceDir, target, { recursive: true, force: true, dereference: true });
        synced.push(target);
      } catch (err) {
        skillError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  const status = collectBakuStatus({
    env: baseEnv,
    platform,
    homeDir,
    repoRoot,
    lockPath: opts.lockPath,
    probeTool: opts.probeTool,
    execBa: opts.execBa,
    isAlive: opts.isAlive,
  });

  const ok =
    (install.status === 0 || (!install.ran && !install.error)) &&
    !runtimeDir.error &&
    !skillError &&
    (dryRun || status.ready || skipInstall);

  return {
    ok,
    dryRun,
    install,
    config,
    runtimeDir,
    skills: {
      sourceDir,
      synced,
      skipped,
      ...(skillError ? { error: skillError } : {}),
    },
    status,
  };
}

function formatStatusReport(report: BakuStatusReport): string {
  const lines: string[] = [];
  lines.push(
    `baku: ${report.installed ? `ba ${report.ba?.version ?? "installed"} (${report.ba?.path})` : "not installed"}`,
  );
  lines.push(
    `config: ${report.hostConfig.ok ? "safe" : "unsafe"} (${report.hostConfig.configPath})`,
  );
  lines.push(
    `runtime: ${report.hostConfig.runtimeDir} (${report.hostConfig.runtimeDirBytes} UTF-8 bytes${report.hostConfig.runtimePathTooLong ? " > 80 WARN" : ""})`,
  );
  lines.push(
    `skills: repo=${report.skills.repo.exists ? "ok" : "missing"}, claude=${report.skills.claude.exists ? "ok" : "missing"}, gemini=${report.skills.gemini.exists ? "ok" : "missing"}`,
  );
  lines.push(
    `gpu-lock: ${report.gpuLock.active ? `ACTIVE pid=${report.gpuLock.pid} film=${report.gpuLock.film ?? "unknown"}` : "idle"} (${report.gpuLock.path})`,
  );
  if (report.sessions && typeof report.sessions === "object") {
    const sess = report.sessions as { sessions?: unknown[]; entries?: unknown[] };
    const count = Array.isArray(sess.sessions)
      ? sess.sessions.length
      : Array.isArray(sess.entries)
        ? sess.entries.length
        : null;
    if (count !== null) lines.push(`sessions: ${count}`);
  }
  if (report.gpuStatus && typeof report.gpuStatus === "object") {
    const gs = report.gpuStatus as { slots?: Array<{ taken?: boolean }>; queue?: unknown[] };
    const slots = Array.isArray(gs.slots) ? gs.slots : [];
    const taken = slots.filter((s) => s.taken).length;
    const queued = Array.isArray(gs.queue) ? gs.queue.length : 0;
    if (slots.length > 0 || queued > 0) {
      lines.push(`gpu: ${taken}/${slots.length} slot(s) taken, queue=${queued}`);
    }
  }
  if (report.warnings.length > 0) {
    lines.push("warnings:");
    for (const w of report.warnings) lines.push(`  - ${w}`);
  }
  return lines.join("\n");
}

function parseFlagArgs(argv: string[]): {
  positionals: string[];
  flags: Set<string>;
  values: Map<string, string>;
} {
  const positionals: string[] = [];
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const valueFlags = new Set(["--config", "--film", "--out", "--session", "--slug"]);
  const boolFlags = new Set([
    "--json",
    "--force",
    "--dry-run",
    "--write",
    "--all",
    "--kill",
    "--skip-install",
  ]);
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith("--")) {
      positionals.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    const flagName = eq >= 0 ? token.slice(0, eq) : token;
    if (valueFlags.has(flagName)) {
      const val = eq >= 0 ? token.slice(eq + 1) : argv[++i];
      if (!val || (eq < 0 && val.startsWith("--"))) {
        console.error(`${flagName} requires a value`);
        process.exit(2);
      }
      values.set(flagName, val);
      continue;
    }
    if (boolFlags.has(flagName)) {
      if (eq >= 0) {
        console.error(`${flagName} takes no value`);
        process.exit(2);
      }
      flags.add(flagName);
      continue;
    }
    console.error(`unknown option ${flagName} (--help for usage)`);
    process.exit(2);
  }
  return { positionals, flags, values };
}

function resolveOptionalFilmDir(explicitFilm?: string): string | null {
  if (explicitFilm) {
    const found = resolveFilmDir(explicitFilm);
    if (!found) {
      console.error(`film not found for --film ${explicitFilm} (no src/scene.ts)`);
      process.exit(2);
    }
    return found;
  }
  if (process.env.LIVE_PROJECT && existsSync(join(process.env.LIVE_PROJECT, "src/scene.ts"))) {
    return process.env.LIVE_PROJECT;
  }
  if (existsSync(join(process.cwd(), "src/scene.ts"))) return process.cwd();
  return null;
}

function main(): void {
  const rawArgs = cliArgs(HELP, null, Infinity);
  const { positionals, flags, values } = parseFlagArgs(rawArgs);
  const sub = positionals[0];
  if (!sub) {
    console.log(HELP.trim());
    process.exit(0);
  }

  if (sub === "setup") {
    const res = runBakuSetup({
      skipInstall: flags.has("--skip-install"),
      force: flags.has("--force"),
      dryRun: flags.has("--dry-run"),
      configPath: values.get("--config"),
    });
    if (flags.has("--json")) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `${res.dryRun ? "[dry-run] " : ""}baku setup: ${res.ok ? "ready" : "incomplete"}`,
      );
      console.log(
        `  install: ${res.install.ran ? `exit ${res.install.status ?? "err"}` : `skipped (${res.install.skippedReason ?? "ok"})`}${res.install.error ? ` — ${res.install.error}` : ""}`,
      );
      console.log(
        `  config: ${res.config.written ? "written" : "preview"} (${res.config.configPath})`,
      );
      console.log(
        `  runtimeDir: ${res.runtimeDir.dir}${res.runtimeDir.configured ? " (User env updated)" : res.runtimeDir.skippedReason ? ` (${res.runtimeDir.skippedReason})` : ""}${res.runtimeDir.error ? ` — ${res.runtimeDir.error}` : ""}`,
      );
      console.log(
        `  skills: synced=${res.skills.synced.length}, source=${res.skills.sourceDir ?? "none"}${res.skills.error ? ` — ${res.skills.error}` : ""}`,
      );
      console.log(formatStatusReport(res.status));
    }
    process.exit(res.ok ? 0 : 1);
  }

  if (sub === "status" || sub === "doctor") {
    const report = collectBakuStatus();
    if (flags.has("--json")) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(formatStatusReport(report));
    }
    process.exit(0);
  }

  if (sub === "init-config") {
    const res = runBakuInitConfig({
      force: flags.has("--force"),
      dryRun: flags.has("--dry-run"),
      configPath: values.get("--config"),
    });
    if (flags.has("--json")) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `${res.dryRun ? "[dry-run] " : ""}config ${res.written ? "written" : "preview"}: ${res.configPath}`,
      );
      console.log(JSON.stringify(res.config, null, 2));
      if (res.runtimePathWarning) console.log(`note: ${res.runtimePathWarning}`);
    }
    process.exit(0);
  }

  if (sub === "recipe") {
    const recipeName = positionals[1] as BakuRecipeName | undefined;
    if (!recipeName || !(BAKU_RECIPE_NAMES as readonly string[]).includes(recipeName)) {
      console.error(
        `unknown recipe ${JSON.stringify(recipeName ?? "")}: expected ${BAKU_RECIPE_NAMES.join(" | ")}`,
      );
      process.exit(2);
    }
    const filmDir = resolveOptionalFilmDir(values.get("--film"));
    const write = flags.has("--write");
    const explicitOut = values.get("--out");
    if (write && !explicitOut && !filmDir) {
      console.error("recipe --write outside a film requires --film <name|path> or --out <dir>");
      process.exit(2);
    }
    const outDir = explicitOut
      ? resolve(explicitOut)
      : filmDir
        ? join(filmDir, "lab", "baku", recipeName)
        : join(REPO_ROOT, "films", "example-film", "lab", "baku", recipeName);
    const output = buildBakuRecipe(recipeName, {
      outDir,
      filmDir,
      slug: values.get("--slug"),
      write,
    });
    if (flags.has("--json")) {
      console.log(JSON.stringify(output, null, 2));
    } else {
      if (output.writtenFiles.length > 0) {
        console.log(`wrote ${output.writtenFiles.join(", ")}`);
      }
      console.log(`# ${output.scriptPath}\n${output.scriptCode}`);
      console.log(`# ${output.manifestPath}\n${JSON.stringify(output.manifest, null, 2)}`);
      console.log(`cli:\n${output.cliHints.map((h) => `  ${h}`).join("\n")}`);
    }
    process.exit(0);
  }

  if (sub === "shutdown") {
    const res = runBakuShutdown({
      all: flags.has("--all") || !values.has("--session"),
      session: values.get("--session"),
      kill: flags.has("--kill"),
    });
    if (flags.has("--json")) {
      console.log(JSON.stringify(res, null, 2));
    } else if (!res.ran) {
      console.log(`baku shutdown skipped: ${res.skippedReason}`);
    } else {
      if (res.stdout.trim()) console.log(res.stdout.trim());
      if (res.stderr.trim()) console.error(res.stderr.trim());
      if (res.error) console.error(res.error);
    }
    process.exit(res.ran ? (res.status ?? 1) : 0);
  }

  console.error(`unknown subcommand ${JSON.stringify(sub)} (--help for usage)`);
  process.exit(2);
}

if (import.meta.main) {
  main();
}
