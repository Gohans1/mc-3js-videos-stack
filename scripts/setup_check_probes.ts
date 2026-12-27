import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const CHECK_PROFILES = ["real-film", "minecraft", "full"] as const;
export type CheckProfile = (typeof CHECK_PROFILES)[number];
export type CheckStatus = "ok" | "warn" | "fail" | "skip";

export interface CheckItem {
  id: string;
  label: string;
  status: CheckStatus;
  blocking: boolean;
  detail: string;
  path?: string | null;
  version?: string | null;
  autoFix?: string;
  humanAction?: string;
}

export interface AccountCheckItem {
  id: string;
  label: string;
  kind: "api-key" | "chrome-profile";
  configured: boolean;
  set: boolean;
  source: string | null;
  unlocks: string;
  howToGet: string;
}

export interface HumanActionItem {
  id: string;
  title: string;
  unlocks: string;
  action: string;
}

export interface MachineCheckReport {
  ok: boolean;
  profile: CheckProfile;
  summary: {
    blocking: number;
    warnings: number;
    autoFixable: number;
    humanActions: number;
    configuredKeys: number;
    totalKeys: number;
  };
  sections: {
    core: CheckItem[];
    realFilm: CheckItem[];
    accountsAndKeys: AccountCheckItem[];
    optionalTools: CheckItem[];
    minecraft: CheckItem[];
  };
  autoFixCommands: string[];
  humanActions: HumanActionItem[];
}

export interface ToolProbe {
  path: string;
  version?: string | null;
  exitCode?: number;
}

const DEFAULT_BLENDER_FALLBACK = "C:/Program Files/Blender Foundation/Blender 4.2/blender.exe";

export const isWindowsAppsStub = (binPath: string, platform: NodeJS.Platform): boolean =>
  platform === "win32" && /[\\/]microsoft[\\/]windowsapps[\\/]/i.test(binPath);

export const defaultProbeTool = (name: string, platform: NodeJS.Platform): ToolProbe | null => {
  const found = Bun.which(name);
  if (!found) return null;
  if (name === "python" && isWindowsAppsStub(found, platform)) {
    return { path: found, version: null, exitCode: 9009 };
  }
  const versionFlag = name === "ffmpeg" || name === "ffprobe" ? ["-version"] : ["--version"];
  const res = spawnSync(found, versionFlag, {
    encoding: "utf8",
    windowsHide: true,
    timeout: 8_000,
  });
  const combined = `${res.stdout ?? ""} ${res.stderr ?? ""}`.trim();
  if (name === "python" && /Microsoft Store|WindowsApps/i.test(combined) && res.status !== 0) {
    return { path: found, version: null, exitCode: res.status ?? 9009 };
  }
  const versionMatch =
    name === "ffmpeg" || name === "ffprobe"
      ? /version\s+([0-9]+(?:\.[0-9]+)*)/i.exec(combined)
      : /(\d+\.\d+(?:\.\d+)*)/.exec(combined);
  return {
    path: found,
    version: versionMatch?.[1] ?? null,
    exitCode: res.status ?? (res.error ? 1 : 0),
  };
};

export const defaultProbePythonModules = (
  pythonPath: string,
  modules: string[],
): Record<string, boolean> => {
  const empty: Record<string, boolean> = {};
  for (const mod of modules) empty[mod] = false;
  if (!pythonPath) return empty;
  const code = `import importlib.util, json, sys; print(json.dumps({m: bool(importlib.util.find_spec(m)) for m in sys.argv[1:]}))`;
  const res = spawnSync(pythonPath, ["-B", "-c", code, ...modules], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 15_000,
  });
  if (res.status !== 0 || !res.stdout) return empty;
  try {
    return JSON.parse(res.stdout.trim()) as Record<string, boolean>;
  } catch {
    return empty;
  }
};

export const parseMajorMinor = (version: string | null | undefined): [number, number] | null => {
  if (!version) return null;
  const match = /^(\d+)(?:\.(\d+))?/.exec(version.trim());
  if (!match) return null;
  return [Number.parseInt(match[1]!, 10), Number.parseInt(match[2] ?? "0", 10)];
};

export const probeBinaryVersion = (
  binPath: string,
  args: string[] = ["--version"],
): string | null => {
  try {
    const res = spawnSync(binPath, args, {
      encoding: "utf8",
      windowsHide: true,
      timeout: 8_000,
    });
    if (res.status !== 0) return null;
    const m = /(\d+\.\d+(?:\.\d+)*)/.exec(`${res.stdout ?? ""} ${res.stderr ?? ""}`);
    return m?.[1] ?? null;
  } catch {
    return null;
  }
};

export const resolveProgramFiles = (
  env: NodeJS.ProcessEnv,
  programFiles?: string,
): { pf: string; pf86: string | null } => {
  const pf = programFiles ?? env.ProgramFiles ?? "C:/Program Files";
  const pf86 =
    env["ProgramFiles(x86)"] ??
    (programFiles || env.ProgramFiles ? null : "C:/Program Files (x86)");
  return { pf, pf86 };
};

export const findSystemChrome = (
  env: NodeJS.ProcessEnv,
  homeDir: string,
  platform: NodeJS.Platform,
  probeTool: (name: string) => ToolProbe | null,
  programFiles?: string,
  localAppData?: string,
): string | null => {
  const envCandidates = [env.REAL_BROWSER_CHROME, env.CHROME_EXE]
    .map((p) => p?.trim())
    .filter((p): p is string => Boolean(p));
  for (const p of envCandidates) {
    if (existsSync(p)) return p;
  }
  if (platform === "win32") {
    const { pf, pf86 } = resolveProgramFiles(env, programFiles);
    const lad = localAppData ?? env.LOCALAPPDATA ?? join(homeDir, "AppData", "Local");
    const candidates = [
      join(pf, "Google/Chrome/Application/chrome.exe"),
      ...(pf86 ? [join(pf86, "Google/Chrome/Application/chrome.exe")] : []),
      join(lad, "Google/Chrome/Application/chrome.exe"),
    ];
    for (const c of candidates) {
      if (existsSync(c)) return c;
    }
    return null;
  }
  if (platform === "darwin") {
    const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
    if (existsSync(mac)) return mac;
  }
  for (const bin of ["google-chrome", "chromium", "chromium-browser"]) {
    const found = probeTool(bin);
    if (found?.path) return found.path;
  }
  return null;
};

export const BAKU_CANONICAL_HOST_CONFIG = {
  gpu: "auto",
  default_engine: "CYCLES",
  cycles_device: "AUTO",
  gpu_slots: 1,
  max_gpu_sessions: 1,
  gpu_min_free_mib: 1024,
  gpu_slots_for_cpu_renders: false,
  idle_shutdown_secs: 180,
  render_stall_secs: 300,
  default_timeout_ms: 600000,
  max_parked_bytes: 2147483648,
  parked_ttl_secs: 21600,
  shader_cache_size: 2147483648,
  cache_dir: "C:\\baku\\shader-cache",
  script_max_source_bytes: 67108864,
  file_rollback_max_bytes: 1073741824,
  tasks: true,
} as const;

export interface BakuHostConfigInspection {
  configPath: string;
  exists: boolean;
  parseError: string | null;
  config: Record<string, unknown> | null;
  runtimeDir: string;
  runtimeDirBytes: number;
  runtimePathTooLong: boolean;
  unsafeReasons: string[];
  ok: boolean;
}

export const findBaku = (
  env: NodeJS.ProcessEnv = process.env,
  opts: {
    platform?: NodeJS.Platform;
    homeDir?: string;
    probeTool?: (name: string) => ToolProbe | null;
  } = {},
): { path: string; version: string | null } | null => {
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? homedir();
  const probeTool = opts.probeTool ?? ((name: string) => defaultProbeTool(name, platform));
  const fromEnv = env.BAKU_BIN?.trim();
  if (fromEnv && existsSync(fromEnv)) {
    return { path: fromEnv, version: probeBinaryVersion(fromEnv) };
  }
  const lad = env.LOCALAPPDATA?.trim() || join(homeDir, "AppData", "Local");
  const candidate = join(lad, "baku", "current", "bin", "ba.exe");
  const exe = platform === "win32" && existsSync(candidate) ? candidate : null;
  const onPath = probeTool("ba");
  if (onPath?.path) {
    const path = exe && /\.cmd$/i.test(onPath.path) ? exe : onPath.path;
    return { path, version: onPath.version ?? null };
  }
  return exe ? { path: exe, version: probeBinaryVersion(exe) } : null;
};

export const resolveBakuConfigPath = (
  env: NodeJS.ProcessEnv = process.env,
  opts: { platform?: NodeJS.Platform; homeDir?: string } = {},
): string => {
  const override = env.BAKU_CONFIG?.trim();
  if (override) return resolve(override);
  const platform = opts.platform ?? process.platform;
  const homeDir = opts.homeDir ?? homedir();
  if (platform === "win32") {
    const appData = env.APPDATA?.trim() || join(homeDir, "AppData", "Roaming");
    return join(appData, "baku", "config.json");
  }
  const xdg = env.XDG_CONFIG_HOME?.trim() || join(homeDir, ".config");
  return join(xdg, "baku", "config.json");
};

export const resolveBakuRuntimeDir = (
  env: NodeJS.ProcessEnv = process.env,
  opts: { homeDir?: string } = {},
): string => env.BAKU_RUNTIME_DIR?.trim() || join(opts.homeDir ?? homedir(), ".baku");

export const inspectBakuHostConfig = (
  env: NodeJS.ProcessEnv = process.env,
  opts: { platform?: NodeJS.Platform; homeDir?: string } = {},
): BakuHostConfigInspection => {
  const configPath = resolveBakuConfigPath(env, opts);
  const runtimeDir = resolveBakuRuntimeDir(env, opts);
  const runtimeDirBytes = Buffer.byteLength(runtimeDir, "utf8");
  const runtimePathTooLong = runtimeDir.length > 80 || runtimeDirBytes > 80;
  const exists = existsSync(configPath);
  const unsafeReasons: string[] = [];
  let parseError: string | null = null;
  let config: Record<string, unknown> | null = null;

  if (!exists) {
    unsafeReasons.push("missing host config");
  } else {
    try {
      const parsed = JSON.parse(readFileSync(configPath, "utf8").replace(/^\uFEFF/, "")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        parseError = "expected JSON object";
        unsafeReasons.push(parseError);
      } else {
        config = parsed as Record<string, unknown>;
        const slots = config.gpu_slots;
        const sessions = config.max_gpu_sessions;
        const minFree = config.gpu_min_free_mib;
        if ("farm" in config) {
          unsafeReasons.push("deprecated farm key present (omit farm from host config)");
        }
        if (slots !== 1) {
          unsafeReasons.push(
            `gpu_slots=${typeof slots === "number" ? slots : JSON.stringify(slots ?? "unset")} (must be 1 for 6GB VRAM)`,
          );
        }
        if (sessions !== 1) {
          unsafeReasons.push(
            `max_gpu_sessions=${typeof sessions === "number" ? sessions : JSON.stringify(sessions ?? "unset")} (must be 1 for 6GB VRAM)`,
          );
        }
        const minFreeNum = typeof minFree === "number" ? minFree : 0;
        if (minFreeNum < 768) {
          unsafeReasons.push(`gpu_min_free_mib=${minFreeNum} (< 768 MiB headroom)`);
        }
      }
    } catch (err) {
      parseError = err instanceof Error ? err.message : String(err);
      unsafeReasons.push(`invalid JSON: ${parseError}`);
    }
  }

  return {
    configPath,
    exists,
    parseError,
    config,
    runtimeDir,
    runtimeDirBytes,
    runtimePathTooLong,
    unsafeReasons,
    ok: unsafeReasons.length === 0,
  };
};

export interface BakuSkillLocations {
  repo: { path: string; exists: boolean };
  claude: { path: string; exists: boolean };
  gemini: { path: string; exists: boolean };
  allPresent: boolean;
}

export const findBakuGlobalSkill = (homeDir = homedir()): { path: string; exists: boolean } => {
  const path = join(homeDir, ".gemini", "config", "skills", "baku", "SKILL.md");
  return { path, exists: existsSync(path) };
};

export const findBakuSkills = (homeDir = homedir(), repoRoot?: string): BakuSkillLocations => {
  const geminiPath = join(homeDir, ".gemini", "config", "skills", "baku", "SKILL.md");
  const claudePath = join(homeDir, ".claude", "skills", "baku", "SKILL.md");
  const repoPath = repoRoot
    ? join(repoRoot, ".claude", "skills", "baku", "SKILL.md")
    : join(process.cwd(), ".claude", "skills", "baku", "SKILL.md");
  const repo = { path: repoPath, exists: existsSync(repoPath) };
  const claude = { path: claudePath, exists: existsSync(claudePath) };
  const gemini = { path: geminiPath, exists: existsSync(geminiPath) };
  return {
    repo,
    claude,
    gemini,
    allPresent: repo.exists && claude.exists && gemini.exists,
  };
};

export const findBlender = (
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  probeTool: (name: string) => ToolProbe | null,
  programFiles?: string,
): { path: string; version: string | null } | null => {
  const fromEnv = env.BLENDER?.trim();
  if (fromEnv && existsSync(fromEnv)) {
    return { path: fromEnv, version: probeBinaryVersion(fromEnv) };
  }
  const onPath = probeTool("blender");
  if (onPath?.path) {
    return { path: onPath.path, version: onPath.version ?? null };
  }
  if (platform !== "win32") return null;
  const { pf } = resolveProgramFiles(env, programFiles);
  const isolated = Boolean(programFiles || env.ProgramFiles);
  const candidate = defaultBlender({
    env: { ...env, BLENDER: "" },
    platform,
    which: () => null,
    programFiles: pf,
  });
  if (isolated && candidate === DEFAULT_BLENDER_FALLBACK) {
    const resolvedPf = resolve(pf).toLowerCase();
    const resolvedCand = resolve(candidate).toLowerCase();
    const prefix =
      resolvedPf.endsWith("\\") || resolvedPf.endsWith("/") ? resolvedPf : `${resolvedPf}\\`;
    if (!resolvedCand.startsWith(prefix)) return null;
  }
  if (!existsSync(candidate)) return null;
  const dirVer = /Blender\s+(\d+(?:\.\d+)*)/i.exec(candidate)?.[1] ?? null;
  return { path: candidate, version: dirVer ?? probeBinaryVersion(candidate) };
};

export const checkDriveAvailability = (
  targetPath: string,
  platform: NodeJS.Platform,
): { available: boolean; exists: boolean; root: string } => {
  if (existsSync(targetPath)) {
    return { available: true, exists: true, root: targetPath };
  }
  if (platform === "win32") {
    const m = /^([A-Za-z]:)[\\/]?/.exec(resolve(targetPath));
    const driveRoot = m ? `${m[1]}\\` : dirname(resolve(targetPath));
    return { available: existsSync(driveRoot), exists: false, root: driveRoot };
  }
  let cur = resolve(targetPath);
  while (cur !== dirname(cur)) {
    if (existsSync(cur)) return { available: true, exists: false, root: cur };
    cur = dirname(cur);
  }
  return { available: existsSync(cur), exists: false, root: cur };
};

export const extractNonEmptyEnvKeys = (text: string): Set<string> => {
  const keys = new Set<string>();
  for (const rawLine of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(trimmed);
    if (!match) continue;
    const key = match[1]!;
    const rawVal = match[2]!.trim();
    if (!rawVal) continue;
    const doubleQuoted = /^"([^"]*)"(?:\s+#.*)?$/.exec(rawVal);
    const singleQuoted = /^'([^']*)'(?:\s+#.*)?$/.exec(rawVal);
    const unquoted = doubleQuoted
      ? doubleQuoted[1]!.trim()
      : singleQuoted
        ? singleQuoted[1]!.trim()
        : rawVal.startsWith("#")
          ? ""
          : rawVal.replace(/\s+#.*$/, "").trim();
    if (unquoted.length > 0) keys.add(key);
  }
  return keys;
};

export const readEnvLocalKeySet = (repoRoot: string): Set<string> => {
  const envLocalPath = join(repoRoot, ".env.local");
  if (!existsSync(envLocalPath)) return new Set();
  try {
    return extractNonEmptyEnvKeys(readFileSync(envLocalPath, "utf8"));
  } catch {
    return new Set();
  }
};

export const secretEnvFileHasKey = (filePath: string, keyNames: string[]): boolean => {
  if (!existsSync(filePath)) return false;
  try {
    const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    const keys = extractNonEmptyEnvKeys(raw);
    for (const name of keyNames) {
      if (keys.has(name)) return true;
    }
    return raw.split(/\r?\n/).some((line) => {
      const trimmed = line.trim();
      return Boolean(
        trimmed && !trimmed.startsWith("#") && !trimmed.includes("=") && /^\S+$/.test(trimmed),
      );
    });
  } catch {
    return false;
  }
};

export const gmnConfigHasKeys = (filePath: string): boolean => {
  if (!existsSync(filePath)) return false;
  try {
    const data = JSON.parse(readFileSync(filePath, "utf8").replace(/^\uFEFF/, "")) as unknown;
    const hasEntries = (value: unknown): boolean => {
      if (Array.isArray(value)) {
        return value.some((item) =>
          typeof item === "string"
            ? item.trim().length > 0
            : Boolean(item && typeof item === "object" && Object.keys(item as object).length > 0),
        );
      }
      if (value && typeof value === "object") {
        return Object.values(value as Record<string, unknown>).some((v) =>
          typeof v === "string" ? v.trim().length > 0 : Boolean(v),
        );
      }
      return false;
    };
    if (Array.isArray(data)) return hasEntries(data);
    if (data && typeof data === "object") {
      const obj = data as Record<string, unknown>;
      return hasEntries(obj.keys) || hasEntries(obj.accounts);
    }
    return false;
  } catch {
    return false;
  }
};

export const hasChromeProfileData = (profileDir: string): boolean => {
  if (!existsSync(profileDir)) return false;
  const def = join(profileDir, "Default");
  if (!existsSync(def)) return false;
  return (
    existsSync(join(def, "Preferences")) ||
    existsSync(join(def, "Cookies")) ||
    existsSync(join(def, "Network", "Cookies")) ||
    existsSync(join(def, "Local Storage"))
  );
};

export const countDirFiles = (dir: string, suffix?: string): number => {
  if (!existsSync(dir)) return 0;
  try {
    const entries = readdirSync(dir);
    return suffix
      ? entries.filter((name) => name.toLowerCase().endsWith(suffix.toLowerCase())).length
      : entries.length;
  } catch {
    return 0;
  }
};

const findRhubarb = (
  env: NodeJS.ProcessEnv,
  vaultRoot: string,
  probeTool: (name: string) => ToolProbe | null,
): string | null => {
  if (env.RHUBARB?.trim() && existsSync(env.RHUBARB.trim())) return env.RHUBARB.trim();
  const toolsDir = join(vaultRoot, "tools");
  if (existsSync(toolsDir)) {
    for (const entry of readdirSync(toolsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !/^Rhubarb-Lip-Sync/i.test(entry.name)) continue;
      for (const bin of ["rhubarb.exe", "rhubarb"]) {
        const candidate = join(toolsDir, entry.name, bin);
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return probeTool("rhubarb")?.path ?? null;
};

const findRubberbandInDir = (dir: string, bin: string): string | null => {
  if (!existsSync(dir)) return null;
  const direct = join(dir, "rubberband", bin);
  if (existsSync(direct)) return direct;
  try {
    const dirs = readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^rubberband(?:-|$)/i.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }));
    for (const name of dirs) {
      for (const candidate of [join(dir, name, bin), join(dir, name, "bin", bin)]) {
        if (existsSync(candidate)) return candidate;
      }
    }
  } catch {}
  return null;
};

const findRubberband = (
  env: NodeJS.ProcessEnv,
  vaultRoot: string,
  homeDir: string,
  platform: NodeJS.Platform,
  probeTool: (name: string) => ToolProbe | null,
): string | null => {
  if (env.RUBBERBAND?.trim() && existsSync(env.RUBBERBAND.trim())) return env.RUBBERBAND.trim();
  const onPath = probeTool("rubberband");
  if (onPath?.path) return onPath.path;
  const bin = platform === "win32" ? "rubberband.exe" : "rubberband";
  return (
    findRubberbandInDir(join(vaultRoot, "tools"), bin) ??
    findRubberbandInDir(join(homeDir, ".local", "share", "live-studio", "tools"), bin)
  );
};

const findAsrPython = (
  env: NodeJS.ProcessEnv,
  vaultRoot: string,
  platform: NodeJS.Platform,
): { path: string | null; legacy: boolean } => {
  if (env.ASR_PYTHON?.trim() && existsSync(env.ASR_PYTHON.trim())) {
    return { path: env.ASR_PYTHON.trim(), legacy: false };
  }
  const pyRel = platform === "win32" ? join("Scripts", "python.exe") : join("bin", "python");
  const vaultAsr = join(vaultRoot, "tools", "asr-venv", pyRel);
  if (existsSync(vaultAsr)) return { path: vaultAsr, legacy: false };
  const labRoots = env.THREEJS_LAB?.trim()
    ? [env.THREEJS_LAB.trim()]
    : platform === "win32"
      ? ["E:/threejs_lab"]
      : [];
  for (const lab of labRoots) {
    const candidate = join(lab, "py", "asr-venv", pyRel);
    if (existsSync(candidate)) return { path: candidate, legacy: true };
  }
  return { path: null, legacy: false };
};

const countMediaTools = (
  repoRoot: string,
  vaultRoot: string,
  env: NodeJS.ProcessEnv,
): { installed: number; total: number } => {
  const mediaHome = resolve(env.MC_MEDIA_HOME?.trim() || join(vaultRoot, "tools", "media"));
  const catalogPath = join(repoRoot, "scripts", "media", "tools.json");
  let ids: string[] = [];
  if (existsSync(catalogPath)) {
    try {
      ids = Object.keys(JSON.parse(readFileSync(catalogPath, "utf8")) as Record<string, unknown>);
    } catch {
      ids = [];
    }
  }
  let installed = 0;
  for (const id of ids) {
    if (existsSync(join(mediaHome, id))) installed++;
  }
  return { installed, total: ids.length };
};

export const readConfiguredExternalRoot = (
  repoRoot: string,
  fallbackExternalRoot?: string | null,
): string | null => {
  const vaultJsonPath = join(repoRoot, "vault.json");
  if (existsSync(vaultJsonPath)) {
    try {
      const parsed = JSON.parse(readFileSync(vaultJsonPath, "utf8")) as { externalRoot?: string };
      return parsed.externalRoot?.trim() || null;
    } catch {
      return null;
    }
  }
  return fallbackExternalRoot?.trim() || null;
};

export function collectAccountsAndKeys(opts: {
  env: NodeJS.ProcessEnv;
  repoRoot: string;
  homeDir: string;
}): AccountCheckItem[] {
  const { env, repoRoot, homeDir } = opts;
  const items: AccountCheckItem[] = [];
  const envLocalKeys = readEnvLocalKeySet(repoRoot);
  const secretsDir = join(homeDir, ".secrets");
  const gmnPath = join(env.GMN_CONFIG_DIR?.trim() || join(homeDir, ".config", "gmn"), "config.json");

  const checkKey = (
    keys: string[],
    secretFiles: Array<{ path: string; label: string; keyNames: string[] }> = [],
    gmnFile?: string,
  ): { configured: boolean; source: string | null } => {
    for (const k of keys) {
      if (envLocalKeys.has(k)) return { configured: true, source: ".env.local" };
    }
    for (const k of keys) {
      if (env[k]?.trim()) return { configured: true, source: "env" };
    }
    for (const sf of secretFiles) {
      if (secretEnvFileHasKey(sf.path, sf.keyNames)) return { configured: true, source: sf.label };
    }
    if (gmnFile && gmnConfigHasKeys(gmnFile)) {
      return { configured: true, source: "~/.config/gmn/config.json" };
    }
    return { configured: false, source: null };
  };

  const pushApiKey = (
    id: string,
    label: string,
    state: { configured: boolean; source: string | null },
    unlocks: string,
    howToGet: string,
  ) => {
    items.push({
      id,
      label,
      kind: "api-key",
      configured: state.configured,
      set: state.configured,
      source: state.source,
      unlocks,
      howToGet,
    });
  };

  pushApiKey(
    "SKETCHFAB_API_TOKEN",
    "Sketchfab API token",
    checkKey(["SKETCHFAB_API_TOKEN"]),
    "473 Sketchfab 3D models in setup:real & bun run real-asset --source sketchfab",
    "Copy API token from https://sketchfab.com/settings/password and add SKETCHFAB_API_TOKEN=... to .env.local",
  );
  pushApiKey(
    "GENVOICE_API_KEY",
    "GenVoice API key",
    checkKey(["GENVOICE_API_KEY"], [
      { path: join(secretsDir, "genvoice.env"), label: "~/.secrets/genvoice.env", keyNames: ["GENVOICE_API_KEY"] },
    ]),
    "bun run voice:gen, bun run setup:voices, Voice Playground, voice:mobile",
    "Get API key from https://genvoice.pro and set GENVOICE_API_KEY in .env.local (recommended for all commands; ~/.secrets/genvoice.env is read by Voice Playground / voice:mobile)",
  );
  pushApiKey(
    "ELEVENLABS_API_KEY",
    "ElevenLabs API key",
    checkKey(["ELEVENLABS_API_KEY"]),
    "Direct ElevenLabs TTS and bun run voice:gen --guide (Speech-to-Speech)",
    "Create API key at https://elevenlabs.io/app/settings/api-keys and set ELEVENLABS_API_KEY in .env.local",
  );
  pushApiKey(
    "GEMINI_API_KEY",
    "Gemini / Google API key (or gmn pool)",
    checkKey(["GEMINI_API_KEY", "GOOGLE_API_KEY"], [], gmnPath),
    "bun run assets:semantic, Gemini TTS, aistudio-tts --backend api, channel-dna",
    "Create key at https://aistudio.google.com/apikey and set GEMINI_API_KEY in .env.local (or key pool in ~/.config/gmn/config.json)",
  );
  pushApiKey(
    "OPENCODE_API_KEY",
    "OpenCode Zen API key",
    checkKey(["OPENCODE_API_KEY"], [
      { path: join(secretsDir, "opencode_zen.env"), label: "~/.secrets/opencode_zen.env", keyNames: ["OPENCODE_API_KEY"] },
    ]),
    "Free Jev ranking in bun run find --jev and clip-catalog",
    "Create key at https://opencode.ai/auth and set OPENCODE_API_KEY in .env.local or ~/.secrets/opencode_zen.env",
  );
  pushApiKey(
    "OPENROUTER_API_KEY",
    "OpenRouter API key",
    checkKey(["OPENROUTER_API_KEY"], [
      { path: join(secretsDir, "openrouter.env"), label: "~/.secrets/openrouter.env", keyNames: ["OPENROUTER_API_KEY"] },
    ]),
    "Paid Jev fallback and OpenRouter semantic embeddings",
    "Create key at https://openrouter.ai/keys and set OPENROUTER_API_KEY in .env.local or ~/.secrets/openrouter.env",
  );

  const assetsProfileDir =
    env.REAL_BROWSER_PROFILE?.trim() || join(homeDir, ".agent-browser", "profiles", "assets");
  const assetsProfileReady = hasChromeProfileData(assetsProfileDir);
  items.push({
    id: "chrome-profile-assets",
    label: "Chrome profile: assets (Fab + Mixamo, port 9334)",
    kind: "chrome-profile",
    configured: assetsProfileReady,
    set: assetsProfileReady,
    source: assetsProfileReady ? assetsProfileDir : null,
    unlocks: "86 Fab Megascans (fab.json) and 1,632 Mixamo clips (mixamo.json)",
    howToGet:
      "Run bun run real-asset login fab and bun run real-asset login mixamo, then sign in once in Chrome",
  });

  const aistudioProfileDir = join(homeDir, ".agent-browser", "profiles", "aistudio");
  const aistudioProfileReady = hasChromeProfileData(aistudioProfileDir);
  items.push({
    id: "chrome-profile-aistudio",
    label: "Chrome profile: aistudio (Google AI Studio, port 9333)",
    kind: "chrome-profile",
    configured: aistudioProfileReady,
    set: aistudioProfileReady,
    source: aistudioProfileReady ? aistudioProfileDir : null,
    unlocks: "aistudio, aistudio-tts --backend web, analyze-ref-video, compare-video, channel-dna",
    howToGet:
      "Run bun .claude/skills/aistudio/scripts/studio.ts chrome --show, sign in to Google AI Studio, and set UI language to English",
  });

  return items;
}

export function collectOptionalTools(opts: {
  env: NodeJS.ProcessEnv;
  repoRoot: string;
  vaultRoot: string;
  homeDir: string;
  platform: NodeJS.Platform;
  pf: string;
  pf86: string | null;
  probeTool: (name: string) => ToolProbe | null;
}): CheckItem[] {
  const { env, repoRoot, vaultRoot, homeDir, platform, pf, pf86, probeTool } = opts;
  const items: CheckItem[] = [];
  const existing = (...paths: Array<string | null | undefined>) =>
    paths.find((p): p is string => Boolean(p?.trim() && existsSync(p.trim())))?.trim() ?? null;
  const pushOpt = (
    id: string,
    label: string,
    ok: boolean,
    detail: string,
    extra: { path?: string | null; version?: string | null; autoFix?: string } = {},
  ) => items.push({ id, label, status: ok ? "ok" : "warn", blocking: false, detail, ...extra });

  const pyRel = platform === "win32" ? join("Scripts", "python.exe") : join("bin", "python");
  const earshotBin =
    probeTool("earshot")?.path ??
    existing(join(homeDir, ".local", "bin", platform === "win32" ? "earshot.exe" : "earshot"));
  const earshotHome = existing(env.EARSHOT_HOME, join(vaultRoot, "tools", "earshot-home-win"));
  const earshotPy = existing(
    env.EARSHOT_PYTHON,
    join(homeDir, ".local", "share", "earshot-venv", pyRel),
  );
  pushOpt("earshot", "earshot + EARSHOT_HOME + EARSHOT_PYTHON", Boolean(earshotBin && earshotHome),
    `cli=${earshotBin ? "yes" : "no"}, EARSHOT_HOME=${earshotHome ? "yes" : "no"}, EARSHOT_PYTHON=${earshotPy ? "yes" : "no"}`,
    { path: earshotBin });

  const rhubarbPath = findRhubarb(env, vaultRoot, probeTool);
  pushOpt("rhubarb", "Rhubarb Lip Sync (voice:lips)", Boolean(rhubarbPath),
    rhubarbPath ? `rhubarb ready (${rhubarbPath})` : "not installed (download Rhubarb Lip Sync into vault/tools/ or set RHUBARB)",
    { path: rhubarbPath });

  const rubberbandPath = findRubberband(env, vaultRoot, homeDir, platform, probeTool);
  pushOpt("rubberband", "Rubber Band (tempo/pitch stretch)", Boolean(rubberbandPath),
    rubberbandPath ? `rubberband ready (${rubberbandPath})` : "not installed (optional for mix.py speed/pitch)",
    { path: rubberbandPath });

  const asr = findAsrPython(env, vaultRoot, platform);
  pushOpt(
    "asr-venv",
    "ASR venv (voice:align)",
    Boolean(asr.path) && !asr.legacy,
    asr.path
      ? asr.legacy
        ? `legacy E:/threejs_lab fallback active (${asr.path}); prefer vault/tools/asr-venv or ASR_PYTHON`
        : `asr-venv ready (${asr.path})`
      : "not installed (see INSTALL.md for Cohere Transcribe 2 Nano venv)",
    { path: asr.path },
  );

  const ytdlp = probeTool("yt-dlp");
  pushOpt("yt-dlp", "yt-dlp (reference / channel-dna)", Boolean(ytdlp),
    ytdlp ? `yt-dlp ${ytdlp.version ?? "installed"}` : "not installed (scoop install yt-dlp)",
    { path: ytdlp?.path ?? null, version: ytdlp?.version ?? null });

  const aria2c = probeTool("aria2c");
  pushOpt("aria2c", "aria2c (Sonniss torrents)", Boolean(aria2c),
    aria2c ? `aria2c ready (${aria2c.path})` : "not installed (scoop install aria2)",
    { path: aria2c?.path ?? null });

  const agentBrowserBin = platform === "win32" ? "agent-browser.exe" : "agent-browser";
  const agentBrowserPath =
    existing(env.AGENT_BROWSER_EXE) ??
    probeTool("agent-browser")?.path ??
    existing(join(homeDir, ".bun", "bin", agentBrowserBin));
  pushOpt("agent-browser", "agent-browser (aistudio web skill)", Boolean(agentBrowserPath),
    agentBrowserPath ? `agent-browser ready (${agentBrowserPath})` : "not installed",
    { path: agentBrowserPath });

  const glslangPath =
    probeTool("glslangValidator")?.path ??
    (platform === "win32"
      ? existing(join(homeDir, "scoop", "apps", "glslang", "current", "bin", "glslangValidator.exe"))
      : null);
  pushOpt("glslangValidator", "glslangValidator (shader check)", Boolean(glslangPath),
    glslangPath ? `glslangValidator ready (${glslangPath})` : "not installed (optional: scoop install glslang)",
    { path: glslangPath });

  const toktx = probeTool("toktx");
  pushOpt("toktx", "toktx (KTX2 texture compression)", Boolean(toktx),
    toktx ? `toktx ready (${toktx.path})` : "not installed (optional: KTX-Software for real-asset compress --ktx2)",
    { path: toktx?.path ?? null });

  const cmake = probeTool("cmake");
  const mingw = probeTool("mingw32-make") ?? probeTool("gcc");
  pushOpt("cmake-mingw", "cmake + MinGW (media caption build)", Boolean(cmake && mingw),
    `cmake=${cmake ? "yes" : "no"}, mingw/gcc=${mingw ? "yes" : "no"}`);

  const nodeProbe = probeTool("node");
  pushOpt("node", "Node.js", Boolean(nodeProbe),
    nodeProbe ? `node ${nodeProbe.version ?? "installed"}` : "not installed (optional: yt-dlp js runtime, real-sound mux)",
    { path: nodeProbe?.path ?? null, version: nodeProbe?.version ?? null });

  const gitBash =
    platform === "win32"
      ? existing(join(pf, "Git/bin/bash.exe"), pf86 ? join(pf86, "Git/bin/bash.exe") : null)
      : (probeTool("bash")?.path ?? null);
  pushOpt("git-bash", "Git Bash", Boolean(gitBash),
    gitBash ? `bash ready (${gitBash})` : "Git Bash not found",
    { path: gitBash });

  const pyUtf8 = env.PYTHONUTF8 === "1";
  pushOpt("PYTHONUTF8", "PYTHONUTF8=1 (Windows UTF-8 safety)", pyUtf8 || platform !== "win32",
    pyUtf8 ? "PYTHONUTF8=1 set"
      : platform === "win32"
        ? "unset (recommended: set PYTHONUTF8=1 on Windows for Vietnamese/UTF-8 Python logs)"
        : "not needed on non-Windows");

  const mediaCount = countMediaTools(repoRoot, vaultRoot, env);
  pushOpt("media-tools", "Optional media tools (vault/tools/media)", mediaCount.installed > 0,
    `${mediaCount.installed}/${mediaCount.total} installed (install on demand via bun run media setup <tool>)`,
    { path: resolve(env.MC_MEDIA_HOME?.trim() || join(vaultRoot, "tools", "media")) });

  const bakuProbe = findBaku(env, { platform, homeDir, probeTool });
  pushOpt(
    "baku",
    "Baku (ba CLI + headless Blender 5.3)",
    Boolean(bakuProbe),
    bakuProbe
      ? `ba ${bakuProbe.version ?? "installed"} (${bakuProbe.path})`
      : "not installed (optional: run bun run setup:baku for Cycles UV2 lightmaps, sculpting, delighting)",
    {
      path: bakuProbe?.path ?? null,
      version: bakuProbe?.version ?? null,
      autoFix: !bakuProbe ? "bun run setup:baku" : undefined,
    },
  );

  const bakuCfg = inspectBakuHostConfig(env, { platform, homeDir });
  pushOpt(
    "baku-config",
    "Baku host config (RTX 2060 6GB safety)",
    bakuCfg.ok,
    bakuCfg.ok
      ? `safe (${bakuCfg.configPath})`
      : `${bakuCfg.unsafeReasons.join("; ")} (${bakuCfg.configPath})`,
    {
      path: bakuCfg.configPath,
      autoFix: bakuProbe && !bakuCfg.ok ? "bun run baku init-config" : undefined,
    },
  );

  pushOpt(
    "baku-runtime-path",
    "Baku runtime socket path (Winsock <= 80 bytes)",
    !bakuCfg.runtimePathTooLong,
    bakuCfg.runtimePathTooLong
      ? `runtime dir ${bakuCfg.runtimeDir} is ${bakuCfg.runtimeDirBytes} UTF-8 bytes (> 80 risks Winsock 107-byte AF_UNIX truncation; run bun run setup:baku or set BAKU_RUNTIME_DIR=C:\\baku)`
      : `${bakuCfg.runtimeDir} (${bakuCfg.runtimeDirBytes} UTF-8 bytes)`,
    {
      path: bakuCfg.runtimeDir,
      autoFix: bakuCfg.runtimePathTooLong ? "bun run setup:baku" : undefined,
    },
  );

  const bakuSkills = findBakuSkills(homeDir, repoRoot);
  const missingSkills = [
    ...(!bakuSkills.repo.exists ? ["repo (.claude/skills/baku)"] : []),
    ...(!bakuSkills.claude.exists ? ["Claude (~/.claude/skills/baku)"] : []),
    ...(!bakuSkills.gemini.exists ? ["Antigravity (~/.gemini/config/skills/baku)"] : []),
  ];
  pushOpt(
    "baku-skill",
    "Baku skills (repo + Claude + Antigravity)",
    bakuSkills.allPresent,
    bakuSkills.allPresent
      ? `skills synced (repo, ~/.claude/skills/baku, ~/.gemini/config/skills/baku)`
      : `missing ${missingSkills.join(", ")} (run bun run setup:baku to sync)`,
    {
      path: bakuSkills.gemini.path,
      autoFix: !bakuSkills.allPresent ? "bun run setup:baku" : undefined,
    },
  );

  return items;
}

function parseBlenderVersion(dirName: string): [number, number] | null {
  const match = /^Blender\s+(\d+)(?:\.(\d+))?(?:\b|$)/i.exec(dirName.trim());
  if (!match) return null;
  const major = Number.parseInt(match[1]!, 10);
  const minor = match[2] ? Number.parseInt(match[2], 10) : 0;
  if (!Number.isFinite(major) || !Number.isFinite(minor)) return null;
  return [major, minor];
}

export function defaultBlender(opts?: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  which?: (cmd: string) => string | null;
  programFiles?: string;
}): string {
  const env = opts?.env ?? process.env;
  const platform = opts?.platform ?? process.platform;
  const which = opts?.which ?? Bun.which;
  const fromEnv = env.BLENDER?.trim();
  if (fromEnv) return fromEnv;
  const onPath = which("blender");
  if (onPath) return onPath;
  if (platform !== "win32") return "blender";
  const base = join(opts?.programFiles ?? env.ProgramFiles ?? "C:/Program Files", "Blender Foundation");
  if (existsSync(base)) {
    const found = readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const version = parseBlenderVersion(d.name);
        return version ? { name: d.name, major: version[0], minor: version[1] } : null;
      })
      .filter(
        (entry): entry is { name: string; major: number; minor: number } =>
          entry !== null && (entry.major > 4 || (entry.major === 4 && entry.minor >= 2)),
      )
      .sort((a, b) => b.major - a.major || b.minor - a.minor);
    for (const entry of found) {
      const exe = join(base, entry.name, "blender.exe");
      if (existsSync(exe)) return exe;
    }
  }
  return "C:/Program Files/Blender Foundation/Blender 4.2/blender.exe";
}

function compareVersionsDesc(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10));
  const pb = b.split(".").map((n) => Number.parseInt(n, 10));
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = Number.isFinite(pa[i]) ? pa[i]! : -1;
    const nb = Number.isFinite(pb[i]) ? pb[i]! : -1;
    if (na !== nb) return nb - na;
  }
  return b.localeCompare(a);
}

export function findMpfbDataDir(opts?: {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
}): string | undefined {
  const env = opts?.env ?? process.env;
  const platform = opts?.platform ?? process.platform;
  const home = opts?.home ?? homedir();

  if (env.MPFB_DATA && existsSync(env.MPFB_DATA)) return env.MPFB_DATA;

  const blenderBase =
    platform === "win32"
      ? join(env.APPDATA ?? join(home, "AppData", "Roaming"), "Blender Foundation", "Blender")
      : platform === "darwin"
        ? join(home, "Library", "Application Support", "Blender")
        : join(env.XDG_CONFIG_HOME ?? join(home, ".config"), "blender");

  if (!existsSync(blenderBase)) return undefined;

  const versions = readdirSync(blenderBase, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort(compareVersionsDesc);

  for (const ver of versions) {
    const candidate = join(blenderBase, ver, "extensions", ".user", "user_default", "mpfb", "data");
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}
