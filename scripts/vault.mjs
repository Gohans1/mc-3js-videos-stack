import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const ESCAPED_DOLLAR = "\uE000";

function parseDotEnvRaw(text) {
  const entries = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(trimmed);
    if (!match) continue;
    const key = match[1];
    const raw = match[2].trim();
    if (!raw) {
      entries.push([key, { val: "", expand: false, allowBackslashDollar: false }]);
      continue;
    }
    const quote = raw[0];
    if (quote === "'" || quote === '"' || quote === "`") {
      let body = raw.slice(1);
      let closed = false;
      let val = "";
      while (true) {
        for (let j = 0; j < body.length; j++) {
          const ch = body[j];
          if (ch === "\\" && quote === '"' && j + 1 < body.length) {
            const next = body[++j];
            val +=
              next === "n"
                ? "\n"
                : next === "r"
                  ? "\r"
                  : next === "t"
                    ? "\t"
                    : next === '"'
                      ? '"'
                      : next === "\\"
                        ? "\\"
                        : next === "$"
                          ? ESCAPED_DOLLAR
                          : `\\${next}`;
            continue;
          }
          if (ch === quote) {
            closed = true;
            break;
          }
          val += ch;
        }
        if (closed || i + 1 >= lines.length) break;
        val += "\n";
        body = lines[++i];
      }
      entries.push([key, { val, expand: quote !== "'", allowBackslashDollar: quote !== '"' }]);
    } else {
      const noComment = raw.startsWith("#") ? "" : raw.replace(/\s+#.*$/, "").trim();
      entries.push([key, { val: noComment, expand: true, allowBackslashDollar: true }]);
    }
  }
  return entries;
}

function expandEnvEntries(rawMap, seed = {}, overrides = {}) {
  const resolved = {};
  const resolving = new Set();
  const resolveKey = (name) => {
    if (overrides[name] !== undefined) return overrides[name];
    if (name in resolved) return resolved[name];
    const entry = rawMap.get(name);
    if (!entry) return seed[name] ?? "";
    if (resolving.has(name)) return seed[name] ?? "";
    resolving.add(name);
    let value;
    if (!entry.expand) {
      value = entry.val;
    } else {
      const pattern = entry.allowBackslashDollar
        ? /\\\$|\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g
        : /\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g;
      value = entry.val
        .replace(pattern, (m, a, b) => (m === "\\$" ? "$" : resolveKey(a ?? b)))
        .replaceAll(ESCAPED_DOLLAR, "$");
    }
    resolving.delete(name);
    resolved[name] = value;
    return value;
  };
  for (const key of rawMap.keys()) resolveKey(key);
  return resolved;
}

export function parseDotEnv(text, seed = {}, overrides = {}) {
  const rawMap = new Map(parseDotEnvRaw(text));
  return expandEnvEntries(rawMap, seed, overrides);
}

function loadRootEnv() {
  const cwd = resolve(process.cwd());
  const sameRoot =
    typeof Bun !== "undefined" &&
    (process.platform === "win32" ? cwd.toLowerCase() === ROOT.toLowerCase() : cwd === ROOT);
  if (
    sameRoot ||
    process.env.MC_ROOT_ENV_LOADED === ROOT ||
    process.execArgv.some(
      (arg) => arg === "--no-env-file" || arg === "--env-file" || arg.startsWith("--env-file="),
    )
  )
    return;
  const nodeEnv = process.env.NODE_ENV || "development";
  const files =
    nodeEnv === "test"
      ? [".env", `.env.${nodeEnv}`, `.env.${nodeEnv}.local`]
      : [".env", `.env.${nodeEnv}`, ".env.local", `.env.${nodeEnv}.local`];
  const rawMap = new Map();
  let loadedAny = false;
  for (const name of files) {
    const filePath = join(ROOT, name);
    if (!existsSync(filePath)) continue;
    loadedAny = true;
    for (const [key, entry] of parseDotEnvRaw(readFileSync(filePath, "utf8"))) {
      rawMap.set(key, entry);
    }
  }
  if (!loadedAny) return;
  const merged = expandEnvEntries(rawMap, {}, process.env);
  for (const [key, value] of Object.entries(merged))
    if (process.env[key] === undefined) process.env[key] = value;
  process.env.MC_ROOT_ENV_LOADED = ROOT;
}
loadRootEnv();
export const config = JSON.parse(readFileSync(resolve(ROOT, "vault.json"), "utf8"));

export function vaultPath(path) {
  return resolve(ROOT, path);
}

export function resolveExternalRoot(
  vaultConfig = config,
  env = process.env,
  localVault = LOCAL,
  existsCheck = existsSync,
) {
  const fromEnv = env?.MC_VAULT_EXTERNAL?.trim();
  if (fromEnv) return vaultPath(fromEnv);
  const raw = vaultConfig?.externalRoot?.trim();
  if (!raw) return localVault;
  const configured = vaultPath(raw);
  if (existsCheck(configured)) return configured;
  const drive = /^([A-Za-z]:)/.exec(raw) ?? /^([A-Za-z]:)/.exec(configured);
  if (drive && !existsCheck(`${drive[1]}\\`) && !existsCheck(`${drive[1]}/`)) {
    return join(localVault, "external");
  }
  return configured;
}

export const LOCAL = vaultPath(process.env.MC_VAULT_ROOT?.trim() || config.root);
export const EXTERNAL = resolveExternalRoot(config, process.env, LOCAL, existsSync);
