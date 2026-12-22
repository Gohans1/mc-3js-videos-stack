import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGES = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

const importable = (name) => {
  const manifest = resolve(PACKAGES, name, "package.json");
  return existsSync(manifest) && "exports" in JSON.parse(readFileSync(manifest, "utf8"));
};

export const workspacePackageSources = () =>
  readdirSync(PACKAGES, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== "live-studio" && importable(e.name))
    .map((e) => resolve(PACKAGES, e.name, "src"))
    .filter((dir) => existsSync(dir))
    .toSorted();
