import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const SHELL = process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";

export const mainCheckout = (repoRoot) => {
  try {
    const gitDir = /^gitdir:\s*(.+)$/m.exec(readFileSync(join(repoRoot, ".git"), "utf8"))?.[1];
    const common = gitDir && dirname(dirname(resolve(repoRoot, gitDir.trim())));
    return common && basename(common) === ".git" ? dirname(common) : null;
  } catch {
    return null;
  }
};

export const resolveChrome = (projectDir, configuredChrome, repoRoot = REPO) => {
  const raw = typeof configuredChrome === "string" ? configuredChrome.trim() : "";
  const configuredPath = raw ? resolve(projectDir, raw) : null;
  const baseName = raw ? basename(raw).toLowerCase() : "";
  const isDefault =
    !raw || baseName === "chrome-headless-shell.exe" || baseName === "chrome-headless-shell";
  if (!isDefault) return configuredPath;
  const envChrome = process.env.CHROME?.trim()
    ? resolve(projectDir, process.env.CHROME.trim())
    : null;
  if (envChrome && !existsSync(envChrome)) console.error(`CHROME names no file: ${envChrome}`);
  const vaultRoot = process.env.MC_VAULT_ROOT?.trim()
    ? resolve(repoRoot, process.env.MC_VAULT_ROOT.trim())
    : join(repoRoot, "vault");
  const vaultShell = join(vaultRoot, "tools/chrome-headless-shell", SHELL);
  const main = mainCheckout(repoRoot);
  const which = typeof Bun !== "undefined" ? Bun.which : () => null;
  const candidates = [
    envChrome,
    configuredPath,
    vaultShell,
    main && join(main, "vault/tools/chrome-headless-shell", SHELL),
    ...(process.platform === "win32"
      ? [
          "C:/Program Files/Google/Chrome/Application/chrome.exe",
          "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
          process.env.LOCALAPPDATA
            ? join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe")
            : null,
        ]
      : [which("chromium"), which("google-chrome")]),
  ];
  return candidates.find((p) => p && existsSync(p)) ?? envChrome ?? configuredPath ?? vaultShell;
};
