import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const VAULT_ROOT = process.env.MC_VAULT_ROOT?.trim()
  ? resolve(REPO_ROOT, process.env.MC_VAULT_ROOT.trim())
  : join(REPO_ROOT, "vault");

export const MEDIA_HOME = resolve(
  process.env.MC_MEDIA_HOME?.trim() || join(VAULT_ROOT, "tools/media"),
);

export const mediaPython = (id) =>
  join(MEDIA_HOME, id, "env", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
