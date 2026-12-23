import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { cliArgs } from "../packages/live-studio/src/cli.mjs";
import { findMpfbDataDir } from "./real-cast/browse.ts";
import {
  type AccountCheckItem,
  CHECK_PROFILES,
  checkDriveAvailability,
  type CheckItem,
  type CheckProfile,
  type CheckStatus,
  collectAccountsAndKeys,
  collectOptionalTools,
  countDirFiles,
  defaultProbePythonModules,
  defaultProbeTool,
  extractNonEmptyEnvKeys,
  findBaku,
  findBlender,
  findSystemChrome,
  gmnConfigHasKeys,
  type HumanActionItem,
  inspectBakuHostConfig,
  isWindowsAppsStub,
  type MachineCheckReport,
  parseMajorMinor,
  readConfiguredExternalRoot,
  resolveProgramFiles,
  secretEnvFileHasKey,
  type ToolProbe,
} from "./setup_check_probes.ts";
import { mainCheckout } from "../packages/live-studio/src/chrome-path.mjs";
import { findChromeHeadlessShell } from "./setup_chrome.ts";
import { loadOpticsManifest, OPTICS_ASSET_GROUPS } from "./setup_optics.ts";
import { config, EXTERNAL, LOCAL, ROOT } from "./vault.mjs";

export {
  type AccountCheckItem,
  CHECK_PROFILES,
  type CheckItem,
  type CheckProfile,
  type CheckStatus,
  extractNonEmptyEnvKeys,
  findBaku,
  gmnConfigHasKeys,
  type HumanActionItem,
  inspectBakuHostConfig,
  isWindowsAppsStub,
  type MachineCheckReport,
  parseMajorMinor,
  secretEnvFileHasKey,
  type ToolProbe,
};

export interface MachineCheckOptions {
  profile?: CheckProfile;
  env?: NodeJS.ProcessEnv;
  repoRoot?: string;
  vaultRoot?: string;
  externalRoot?: string;
  homeDir?: string;
  platform?: NodeJS.Platform;
  programFiles?: string;
  localAppData?: string;
  probeTool?: (name: string) => ToolProbe | null;
  probePythonModules?: (pythonPath: string, modules: string[]) => Record<string, boolean>;
}

const HELP = `Checks whether this machine is ready to build, preview, and render films.
Reports blocking core tools, real-film assets, 3rd-party API keys/Chrome logins (boolean only, never prints secrets), optional tools, and Minecraft legacy vault status.

Usage (from the repo root):
  bun run setup:check                                   check real-film readiness (default)
  bun run setup:check --profile real-film --json        structured JSON for AI onboarding
  bun run setup:check --profile minecraft               include legacy Minecraft vault requirements
  bun run setup:check --profile full                    check both real-film and legacy Minecraft

Options:
  --profile <real-film|minecraft|full>  Check profile (default: real-film)
  --json                                Print structured JSON report to stdout`;

const GLOBAL_PY_MODULES = ["numpy", "PIL", "scipy", "librosa", "soundfile"] as const;
const SCENEDETECT_PY_MODULE = "scenedetect";
const QC_PY_MODULES = ["cv2", "numpy", "scipy"] as const;
const CORE_PY_MODULES = [...GLOBAL_PY_MODULES, SCENEDETECT_PY_MODULE] as const;

export function runMachineCheck(opts: MachineCheckOptions = {}): MachineCheckReport {
  const profile: CheckProfile = opts.profile ?? "real-film";
  const env = opts.env ?? process.env;
  const repoRoot = resolve(opts.repoRoot ?? ROOT);
  const vaultRoot = resolve(opts.vaultRoot ?? LOCAL);
  const externalRoot = resolve(opts.externalRoot ?? EXTERNAL);
  const homeDir = opts.homeDir ?? homedir();
  const platform = opts.platform ?? process.platform;
  const programFiles = opts.programFiles;
  const localAppData = opts.localAppData;
  const { pf, pf86 } = resolveProgramFiles(env, programFiles);
  const probeTool = opts.probeTool ?? ((name: string) => defaultProbeTool(name, platform));
  const probePyMods = opts.probePythonModules ?? defaultProbePythonModules;

  const core: CheckItem[] = [];
  const realFilm: CheckItem[] = [];
  const minecraft: CheckItem[] = [];

  const bunProbe = probeTool("bun");
  const bunOk = Boolean(bunProbe && bunProbe.exitCode === 0);
  core.push({
    id: "bun",
    label: "Bun runtime",
    status: bunOk ? "ok" : "fail",
    blocking: !bunOk,
    path: bunProbe?.path ?? null,
    version: bunProbe?.version ?? null,
    detail: bunOk
      ? `bun ${bunProbe?.version ?? "installed"}`
      : bunProbe
        ? `bun exited with status ${bunProbe.exitCode ?? "unknown"}`
        : "missing bun on PATH",
    humanAction: bunOk
      ? undefined
      : "Install Bun: https://bun.sh (powershell: irm bun.sh/install.ps1 | iex)",
  });

  const gitProbe = probeTool("git");
  const gitOk = Boolean(gitProbe && gitProbe.exitCode === 0);
  core.push({
    id: "git",
    label: "Git",
    status: gitOk ? "ok" : "fail",
    blocking: !gitOk,
    path: gitProbe?.path ?? null,
    version: gitProbe?.version ?? null,
    detail: gitOk
      ? `git ${gitProbe?.version ?? "installed"}`
      : gitProbe
        ? `git exited with status ${gitProbe.exitCode ?? "unknown"}`
        : "missing git on PATH",
    humanAction: gitOk ? undefined : "Install Git (>= 2.54): winget install Git.Git",
  });

  const ffmpegProbe = probeTool("ffmpeg");
  const ffmpegVer = parseMajorMinor(ffmpegProbe?.version);
  const ffmpegOk = Boolean(
    ffmpegProbe && ffmpegProbe.exitCode === 0 && (!ffmpegVer || ffmpegVer[0] >= 7),
  );
  core.push({
    id: "ffmpeg",
    label: "FFmpeg (>= 7)",
    status: ffmpegOk ? "ok" : "fail",
    blocking: !ffmpegOk,
    path: ffmpegProbe?.path ?? null,
    version: ffmpegProbe?.version ?? null,
    detail: !ffmpegProbe
      ? "missing ffmpeg on PATH"
      : ffmpegOk
        ? `ffmpeg ${ffmpegProbe.version ?? "installed"}`
        : ffmpegProbe.exitCode !== 0
          ? `ffmpeg exited with status ${ffmpegProbe.exitCode ?? "unknown"}`
          : `ffmpeg ${ffmpegProbe.version ?? "unknown"} is older than 7.0`,
    humanAction: ffmpegOk
      ? undefined
      : "Install FFmpeg >= 7: scoop install ffmpeg (or winget install Gyan.FFmpeg)",
  });

  const ffprobeProbe = probeTool("ffprobe");
  const ffprobeOk = Boolean(ffprobeProbe && ffprobeProbe.exitCode === 0);
  core.push({
    id: "ffprobe",
    label: "FFprobe",
    status: ffprobeOk ? "ok" : "fail",
    blocking: !ffprobeOk,
    path: ffprobeProbe?.path ?? null,
    version: ffprobeProbe?.version ?? null,
    detail: ffprobeOk ? `ffprobe ${ffprobeProbe?.version ?? "installed"}` : "missing ffprobe on PATH",
    humanAction: ffprobeOk
      ? undefined
      : "Install FFmpeg/FFprobe: scoop install ffmpeg (or winget install Gyan.FFmpeg)",
  });

  const curlProbe = probeTool(platform === "win32" ? "curl.exe" : "curl") ?? probeTool("curl");
  const curlOk = Boolean(curlProbe && curlProbe.exitCode === 0);
  core.push({
    id: "curl",
    label: "curl",
    status: curlOk ? "ok" : "fail",
    blocking: !curlOk,
    path: curlProbe?.path ?? null,
    version: curlProbe?.version ?? null,
    detail: curlOk ? `curl ${curlProbe?.version ?? "installed"}` : "missing curl on PATH",
    humanAction: curlOk ? undefined : "Install curl: scoop install curl",
  });

  const pyProbe = probeTool("python") ?? (platform !== "win32" ? probeTool("python3") : null);
  const pyIsStub = Boolean(pyProbe && isWindowsAppsStub(pyProbe.path, platform));
  const pyVer = parseMajorMinor(pyProbe?.version);
  const pyVersionOk = !pyVer || pyVer[0] > 3 || (pyVer[0] === 3 && pyVer[1] >= 11);
  const pyTooOld = Boolean(pyProbe && !pyIsStub && pyProbe.exitCode === 0 && !pyVersionOk);
  const pyOk = Boolean(pyProbe && !pyIsStub && pyProbe.exitCode === 0 && pyVersionOk);
  core.push({
    id: "python",
    label: "Python (3.11+, non-Store stub)",
    status: pyOk ? "ok" : "fail",
    blocking: !pyOk,
    path: pyProbe?.path ?? null,
    version: pyProbe?.version ?? null,
    detail: pyIsStub
      ? `WindowsApps Store stub detected at ${pyProbe?.path} (not a real Python install)`
      : pyTooOld
        ? `python ${pyProbe?.version} is older than 3.11`
        : pyOk
          ? `python ${pyProbe?.version ?? "installed"}`
          : "missing real python on PATH",
    humanAction: pyOk
      ? undefined
      : "Install Python 3.12+ (winget install Python.Python.3.12 or scoop install python) and disable WindowsApps python aliases",
  });

  const uvProbe = probeTool("uv");
  const uvOk = Boolean(uvProbe && uvProbe.exitCode === 0);
  core.push({
    id: "uv",
    label: "uv",
    status: uvOk ? "ok" : "fail",
    blocking: !uvOk,
    path: uvProbe?.path ?? null,
    version: uvProbe?.version ?? null,
    detail: uvOk ? `uv ${uvProbe?.version ?? "installed"}` : "missing uv on PATH",
    humanAction: uvOk
      ? undefined
      : 'Install uv: powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"',
  });

  const globalMods = pyOk && pyProbe ? probePyMods(pyProbe.path, [...CORE_PY_MODULES, "cv2"]) : {};
  const mergedMods: Record<string, boolean> = {};
  for (const mod of CORE_PY_MODULES) mergedMods[mod] = Boolean(globalMods[mod]);
  const venvPy = join(
    repoRoot,
    ".venv",
    platform === "win32" ? join("Scripts", "python.exe") : join("bin", "python"),
  );
  const scenedetectPy = env.SCENEDETECT_PYTHON?.trim();
  const extraPy = [scenedetectPy, existsSync(venvPy) ? venvPy : null].filter((p): p is string =>
    Boolean(p && existsSync(p)),
  );
  let qcPyPath: string | null =
    pyOk && pyProbe && QC_PY_MODULES.every((m) => Boolean(globalMods[m])) ? pyProbe.path : null;
  if (pyOk && (!mergedMods[SCENEDETECT_PY_MODULE] || !qcPyPath)) {
    for (const altPy of extraPy) {
      const altMods = probePyMods(altPy, [SCENEDETECT_PY_MODULE, ...QC_PY_MODULES]);
      if (!mergedMods[SCENEDETECT_PY_MODULE] && altMods[SCENEDETECT_PY_MODULE]) {
        mergedMods[SCENEDETECT_PY_MODULE] = true;
      }
      if (!qcPyPath && QC_PY_MODULES.every((m) => Boolean(altMods[m]))) {
        qcPyPath = altPy;
      }
    }
  }
  const missingPyMods = CORE_PY_MODULES.filter((m) => !mergedMods[m]);
  const pyModsOk = pyOk && missingPyMods.length === 0;
  core.push({
    id: "python-modules",
    label: "Core Python modules",
    status: pyModsOk ? "ok" : "fail",
    blocking: !pyModsOk,
    detail: pyModsOk
      ? `all ${CORE_PY_MODULES.length} available (${CORE_PY_MODULES.join(", ")})`
      : `missing: ${missingPyMods.join(", ")}`,
    autoFix: pyModsOk ? undefined : "uv pip install --system -r scripts/requirements.txt",
  });
  const qcPyOk = pyOk && Boolean(qcPyPath);
  core.push({
    id: "python-qc-modules",
    label: "QC Python modules (cv2 + numpy + scipy)",
    status: qcPyOk ? "ok" : "fail",
    blocking: !qcPyOk,
    path: qcPyPath,
    detail: qcPyOk
      ? `co-located in ${qcPyPath}`
      : "cv2, numpy, and scipy must be importable by a single Python interpreter (not split across venvs)",
    autoFix: qcPyOk ? undefined : "uv pip install --system -r scripts/requirements.txt",
  });

  const shellIn = (local: string) =>
    findChromeHeadlessShell({ local, platform, probeVersion: false });
  const own = shellIn(vaultRoot);
  const main = mainCheckout(repoRoot);
  const mains = main ? shellIn(join(main, "vault")) : null;
  const headless = !own.installed && mains?.installed ? mains : own;
  const envRenderChrome =
    env.CHROME?.trim() && existsSync(env.CHROME.trim()) ? env.CHROME.trim() : null;
  const systemChrome = findSystemChrome(env, homeDir, platform, probeTool, programFiles, localAppData);
  const renderReady = headless.installed || Boolean(envRenderChrome);
  const chromeCoreOk = renderReady || Boolean(systemChrome);
  core.push({
    id: "chrome-headless-shell",
    label: "Headless Chrome (render)",
    status: renderReady ? "ok" : systemChrome ? "warn" : "fail",
    blocking: !chromeCoreOk,
    path: headless.installed ? headless.binaryPath : (envRenderChrome ?? systemChrome),
    version: headless.installed ? headless.version : null,
    detail: headless.installed
      ? `chrome-headless-shell ready (${headless.binaryPath})`
      : envRenderChrome
        ? `CHROME env override ready (${envRenderChrome})`
        : systemChrome
          ? `chrome-headless-shell missing; falling back to system Chrome (${systemChrome})`
          : "neither chrome-headless-shell nor system Chrome found",
    autoFix: renderReady ? undefined : "bun run setup:chrome",
  });

  const drive = checkDriveAvailability(externalRoot, platform);
  const configuredExt = readConfiguredExternalRoot(
    repoRoot,
    opts.repoRoot ? null : (config.externalRoot ?? null),
  );
  const configuredDrive = configuredExt ? (/^([A-Za-z]:)/.exec(configuredExt)?.[1] ?? null) : null;
  const expectedFallback = resolve(vaultRoot, "external");
  const isFallbackExternal = Boolean(
    !env.MC_VAULT_EXTERNAL?.trim() &&
      configuredExt &&
      configuredDrive &&
      (platform === "win32"
        ? externalRoot.toLowerCase() === expectedFallback.toLowerCase()
        : externalRoot === expectedFallback) &&
      !existsSync(`${configuredDrive}\\`) &&
      !existsSync(`${configuredDrive}/`),
  );
  const fallbackSuffix = isFallbackExternal
    ? ` (automatic vault/external fallback active because configured ${configuredExt} drive ${configuredDrive} does not exist)`
    : "";
  core.push({
    id: "external-root",
    label: "External vault drive",
    status: drive.available ? "ok" : "fail",
    blocking: !drive.available,
    path: externalRoot,
    detail: drive.exists
      ? `${externalRoot} ready${fallbackSuffix}`
      : drive.available
        ? `${externalRoot} drive available (${drive.root}; folder will be created on demand)${fallbackSuffix}`
        : `drive ${drive.root} for ${externalRoot} does not exist on this PC`,
    humanAction: drive.available
      ? undefined
      : `Set MC_VAULT_EXTERNAL=<existing-drive-path> in .env.local (current externalRoot: ${externalRoot})`,
  });

  const blender = findBlender(env, platform, probeTool, programFiles);
  const blenderVer = parseMajorMinor(blender?.version);
  const blenderOk = Boolean(
    blender && (!blenderVer || blenderVer[0] > 4 || (blenderVer[0] === 4 && blenderVer[1] >= 2)),
  );
  realFilm.push({
    id: "blender",
    label: "Blender (>= 4.2)",
    status: blenderOk ? "ok" : "warn",
    blocking: false,
    path: blender?.path ?? null,
    version: blender?.version ?? null,
    detail: blender
      ? `Blender ${blender.version ?? "installed"} (${blender.path})`
      : "Blender not found (needed for real-cast MPFB/Rocketbox builds)",
    humanAction: blenderOk
      ? undefined
      : "Install Blender 4.2+ from https://www.blender.org/download/ (or winget install BlenderFoundation.Blender)",
  });

  const mpfbDataDir = findMpfbDataDir({ env, platform, home: homeDir });
  const mpfbZipsDir = join(vaultRoot, "tools", "mpfb");
  const mpfbZipCount = countDirFiles(mpfbZipsDir, ".zip");
  const mpfbOk = Boolean(mpfbDataDir) && mpfbZipCount >= 35;
  realFilm.push({
    id: "mpfb",
    label: "MPFB addon + 35 packs",
    status: mpfbOk ? "ok" : "warn",
    blocking: false,
    path: mpfbDataDir ?? mpfbZipsDir,
    detail: `${mpfbDataDir ? "addon installed" : "addon missing"}, ${mpfbZipCount} pack zip(s) in vault/tools/mpfb`,
    autoFix: mpfbOk ? undefined : "bun run setup:real --only mpfb",
  });

  realFilm.push({
    id: "google-chrome",
    label: "Google Chrome (login browser)",
    status: systemChrome ? "ok" : "warn",
    blocking: false,
    path: systemChrome,
    detail: systemChrome
      ? `Chrome ready (${systemChrome})`
      : "Google Chrome not found (needed for Fab, Mixamo, and AI Studio browser logins)",
    humanAction: systemChrome
      ? undefined
      : "Install Google Chrome: https://www.google.com/chrome/ (or winget install Google.Chrome)",
  });

  const opticsManifest = loadOpticsManifest();
  const missingOpticsGroups: string[] = [];
  let opticsFileCount = 0;
  let opticsFileTotal = 0;
  for (const g of OPTICS_ASSET_GROUPS) {
    const spec = opticsManifest.groups[g];
    opticsFileTotal += spec.assets.length;
    const dir = join(vaultRoot, spec.dir);
    let present = 0;
    for (const asset of spec.assets) {
      if (existsSync(join(dir, asset.file))) present++;
    }
    opticsFileCount += present;
    if (present < spec.assets.length) missingOpticsGroups.push(g);
  }
  const studiesIndexPath = join(vaultRoot, opticsManifest.glslStudies.dir, "index.json");
  if (!existsSync(studiesIndexPath)) missingOpticsGroups.push("glsl-studies");
  realFilm.push({
    id: "optics-and-studies",
    label: "Optics, LUTs, IES, gobos & GLSL studies",
    status: missingOpticsGroups.length === 0 ? "ok" : "warn",
    blocking: false,
    path: vaultRoot,
    detail:
      missingOpticsGroups.length === 0
        ? `${opticsFileCount}/${opticsFileTotal} optics assets + glsl-studies indexed`
        : `missing groups: ${missingOpticsGroups.join(", ")} (${opticsFileCount}/${opticsFileTotal} optics files)`,
    autoFix: missingOpticsGroups.length === 0 ? undefined : "bun run setup:optics",
  });

  const realDir = join(externalRoot, "real");
  const realSubs = ["polyhaven", "ambientcg", "sketchfab", "rocketbox", "fab"] as const;
  const realCatalogOk = existsSync(join(realDir, "catalog.json"));
  const presentRealSubs = realSubs.filter((sub) => existsSync(join(realDir, sub)));
  const missingRealSubs = realSubs.filter((sub) => !existsSync(join(realDir, sub)));
  realFilm.push({
    id: "real-shelf",
    label: "Shared real-asset shelf",
    status: realCatalogOk && presentRealSubs.length >= 3 ? "ok" : "warn",
    blocking: false,
    path: realDir,
    detail: `catalog=${realCatalogOk ? "yes" : "no"}, present=[${presentRealSubs.join(",") || "none"}]${missingRealSubs.length ? `, missing=[${missingRealSubs.join(",")}]` : ""}`,
    autoFix:
      realCatalogOk && presentRealSubs.includes("polyhaven") && presentRealSubs.includes("ambientcg")
        ? undefined
        : "bun run setup:real --only files,shelf",
  });

  const motionDir = join(vaultRoot, "motion");
  const ual1Ok = existsSync(join(motionDir, "ual1"));
  const ual2Ok = existsSync(join(motionDir, "ual2"));
  const mixamoFbx = countDirFiles(join(motionDir, "mixamo"), ".fbx");
  const motionOk = ual1Ok && ual2Ok && mixamoFbx > 0;
  realFilm.push({
    id: "motion-vault",
    label: "Motion vault (ual1, ual2, mixamo)",
    status: motionOk ? "ok" : "warn",
    blocking: false,
    path: motionDir,
    detail: `ual1=${ual1Ok ? "yes" : "no"}, ual2=${ual2Ok ? "yes" : "no"}, mixamo=${mixamoFbx} fbx`,
    humanAction: motionOk
      ? undefined
      : !ual1Ok
        ? "Copy vault/motion (or restore pack:vault --part core) for ual1, ual2, and 1,632 Mixamo clips (ual1/ual2 come from the Quaternius Universal Animation Library in vault/motion), or run: bun run real-asset login mixamo; bun run real-asset stock scripts/real-asset/stock/mixamo.json"
        : "Copy vault/motion (or restore pack:vault --part core) for ual2 + 1,632 Mixamo clips, or run: bun run real-asset login mixamo; bun run real-asset stock scripts/real-asset/stock/mixamo.json",
  });

  const soundPeaks = join(vaultRoot, "sound", "PEAKS.json");
  const soundOk = existsSync(soundPeaks);
  realFilm.push({
    id: "sound-vault",
    label: "Sound vault (PEAKS.json)",
    status: soundOk ? "ok" : "warn",
    blocking: false,
    path: join(vaultRoot, "sound"),
    detail: soundOk ? "vault/sound/PEAKS.json ready" : "vault/sound/PEAKS.json missing",
    humanAction: soundOk
      ? undefined
      : "Restore pack:vault --part heavy (fastest) or run bun run setup:sound (Sonniss torrents from https://sonniss.com/gameaudiogdc/ for full bank)",
  });

  const tailscaleWin = join(pf, "Tailscale", "tailscale.exe");
  const tsBin =
    (env.LIVE_TAILSCALE_BIN?.trim() && existsSync(env.LIVE_TAILSCALE_BIN.trim())
      ? env.LIVE_TAILSCALE_BIN.trim()
      : null) ??
    probeTool("tailscale")?.path ??
    (platform === "win32" && existsSync(tailscaleWin) ? tailscaleWin : null);
  realFilm.push({
    id: "tailscale",
    label: "Tailscale (studio:lite remote preview)",
    status: tsBin ? "ok" : "warn",
    blocking: false,
    path: tsBin,
    detail: tsBin ? `tailscale installed (${tsBin})` : "tailscale not found",
    humanAction: tsBin
      ? undefined
      : "Install Tailscale (https://tailscale.com/download) and sign in for studio:lite tailnet URLs",
  });

  const accountsAndKeys = collectAccountsAndKeys({ env, repoRoot, homeDir });
  const optionalTools = collectOptionalTools({
    env,
    repoRoot,
    vaultRoot,
    homeDir,
    platform,
    pf,
    pf86,
    probeTool,
  });

  const mcRequired = profile === "minecraft" || profile === "full";
  const mcChecks: Array<{ id: string; rel: string; kind: "dir" | "file"; fix?: string; human?: string }> = [
    { id: "mc-packs", rel: "packs", kind: "dir", human: "Restore pack:vault --part core zip via bun run setup --vault-zip <core.zip>" },
    { id: "mc-motion", rel: "motion", kind: "dir", human: "Restore pack:vault --part core zip via bun run setup --vault-zip <core.zip>" },
    { id: "mc-sound", rel: "mc-sound", kind: "dir", fix: "bun run setup:mc-sound" },
    { id: "mc-client-assets", rel: "jar/client_assets.zip", kind: "file", fix: "bun run setup:vault" },
    { id: "mc-mcasset", rel: "mcasset", kind: "dir", fix: "bun run setup:vault" },
    { id: "mc-player-glb", rel: "mcprep/player.glb", kind: "file", fix: "bun run setup:vault" },
  ];
  for (const mc of mcChecks) {
    const full = join(vaultRoot, mc.rel);
    const exists =
      mc.kind === "dir"
        ? existsSync(full) && statSync(full).isDirectory()
        : existsSync(full) && statSync(full).isFile();
    minecraft.push({
      id: mc.id,
      label: `vault/${mc.rel}`,
      status: exists ? "ok" : mcRequired ? "fail" : "skip",
      blocking: mcRequired && !exists,
      path: full,
      detail: exists
        ? "present"
        : mcRequired
          ? `missing vault/${mc.rel}`
          : `not checked (profile=${profile})`,
      autoFix: !exists && mcRequired ? mc.fix : undefined,
      humanAction: !exists && mcRequired ? mc.human : undefined,
    });
  }

  const allItems = [...core, ...realFilm, ...optionalTools, ...minecraft];
  const blockingItems = allItems.filter((item) => item.blocking);
  const warningItems = allItems.filter((item) => !item.blocking && item.status === "warn");

  const autoFixSet = new Set<string>();
  for (const item of allItems) {
    if (item.autoFix) autoFixSet.add(item.autoFix);
  }
  const autoFixCommands = [...autoFixSet];

  const humanActions: HumanActionItem[] = [];
  for (const item of [...core, ...realFilm, ...minecraft]) {
    if (item.humanAction) {
      humanActions.push({
        id: item.id,
        title: item.label,
        unlocks: item.detail,
        action: item.humanAction,
      });
    }
  }
  for (const acct of accountsAndKeys) {
    if (!acct.configured) {
      humanActions.push({
        id: acct.id,
        title: acct.label,
        unlocks: acct.unlocks,
        action: acct.howToGet,
      });
    }
  }

  return {
    ok: blockingItems.length === 0,
    profile,
    summary: {
      blocking: blockingItems.length,
      warnings: warningItems.length,
      autoFixable: autoFixCommands.length,
      humanActions: humanActions.length,
      configuredKeys: accountsAndKeys.filter((a) => a.configured).length,
      totalKeys: accountsAndKeys.length,
    },
    sections: {
      core,
      realFilm,
      accountsAndKeys,
      optionalTools,
      minecraft,
    },
    autoFixCommands,
    humanActions,
  };
}

export const formatReport = (report: MachineCheckReport): string => {
  const lines: string[] = [];
  lines.push(
    `setup:check [profile=${report.profile}] ${report.ok ? "READY" : `BLOCKED (${report.summary.blocking} blocking)`}`,
  );
  lines.push(
    `summary: blocking=${report.summary.blocking} warnings=${report.summary.warnings} autoFix=${report.summary.autoFixable} keys/logins=${report.summary.configuredKeys}/${report.summary.totalKeys}`,
  );

  const blocking = [
    ...report.sections.core,
    ...report.sections.realFilm,
    ...report.sections.minecraft,
  ].filter((i) => i.blocking);

  if (blocking.length) {
    lines.push("\nBLOCKING:");
    for (const item of blocking) {
      lines.push(`  [FAIL] ${item.label}: ${item.detail}`);
      if (item.autoFix) lines.push(`         fix: ${item.autoFix}`);
      if (item.humanAction) lines.push(`         action: ${item.humanAction}`);
    }
  }

  const warnings = [
    ...report.sections.core,
    ...report.sections.realFilm,
    ...report.sections.optionalTools,
    ...report.sections.minecraft,
  ].filter((i) => !i.blocking && i.status === "warn");

  if (warnings.length) {
    lines.push("\nWARNINGS:");
    for (const item of warnings) {
      lines.push(`  [WARN] ${item.label}: ${item.detail}`);
    }
  }

  if (report.autoFixCommands.length) {
    lines.push("\nAUTO-FIXABLE BY AI:");
    for (const cmd of report.autoFixCommands) {
      lines.push(`  - ${cmd}`);
    }
  }

  if (report.humanActions.length) {
    lines.push("\nHUMAN ACTIONS NEEDED (login / API key / manual download):");
    report.humanActions.forEach((act, idx) => {
      lines.push(`  ${idx + 1}. ${act.title}`);
      lines.push(`     unlocks: ${act.unlocks}`);
      lines.push(`     how:     ${act.action}`);
    });
  }

  const sectionLine = (name: string, items: Array<{ status: CheckStatus }>) => {
    const ok = items.filter((i) => i.status === "ok").length;
    const warn = items.filter((i) => i.status === "warn").length;
    const fail = items.filter((i) => i.status === "fail").length;
    const skip = items.filter((i) => i.status === "skip").length;
    lines.push(
      `  ${name.padEnd(16)} ok=${ok} warn=${warn} fail=${fail}${skip ? ` skip=${skip}` : ""}`,
    );
  };
  lines.push("\nSECTIONS:");
  sectionLine("core", report.sections.core);
  sectionLine("realFilm", report.sections.realFilm);
  lines.push(
    `  ${"accountsAndKeys".padEnd(16)} configured=${report.summary.configuredKeys}/${report.summary.totalKeys}`,
  );
  sectionLine("optionalTools", report.sections.optionalTools);
  sectionLine("minecraft", report.sections.minecraft);

  return lines.join("\n");
};

if (import.meta.main) {
  const argv = cliArgs(HELP, ["--profile NAME", "--json"], 0);
  let profileArg: string | undefined;
  let asJson = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") asJson = true;
    else if (a === "--profile") profileArg = argv[++i];
  }
  const profile = (profileArg ?? "real-film") as CheckProfile;
  if (!CHECK_PROFILES.includes(profile)) {
    console.error(
      `unknown --profile ${JSON.stringify(profileArg)}: expected ${CHECK_PROFILES.join(", ")} (--help for everything)`,
    );
    process.exit(2);
  }
  const report = runMachineCheck({ profile });
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatReport(report));
  }
  process.exit(report.ok ? 0 : 1);
}
