import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PACKAGES = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export const workspacePackageSources = () =>
  readdirSync(PACKAGES, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== "live-studio")
    .map((e) => resolve(PACKAGES, e.name, "src"))
    .filter((dir) => existsSync(dir))
    .toSorted();
