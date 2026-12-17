import { existsSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

import { STUDIO, threeFromOf } from "./film.mjs";

export const BASIS_URL_PREFIX = "/__basis/";

export const resolveBasisDir = (project) => {
  const candidates = [];
  if (project) {
    candidates.push(join(threeFromOf(project), "node_modules/three/examples/jsm/libs/basis"));
  }
  candidates.push(join(STUDIO, "node_modules/three/examples/jsm/libs/basis"));
  candidates.push(resolve(STUDIO, "../../node_modules/three/examples/jsm/libs/basis"));
  for (const dir of candidates) {
    try {
      if (existsSync(dir) && statSync(dir).isDirectory()) return dir;
    } catch {}
  }
  return null;
};

export const basisAssetFile = (project, urlPath) => {
  if (typeof urlPath !== "string" || !urlPath.startsWith(BASIS_URL_PREFIX)) return null;
  let relRaw = urlPath.slice(BASIS_URL_PREFIX.length);
  try {
    relRaw = decodeURIComponent(relRaw);
  } catch {
    return null;
  }
  if (
    !relRaw ||
    relRaw.includes("\0") ||
    relRaw.includes("\\") ||
    relRaw.startsWith("/") ||
    relRaw.split("/").includes("..")
  ) {
    return null;
  }
  const root = resolveBasisDir(project);
  if (!root) return null;
  const file = resolve(root, relRaw);
  const rel = relative(root, file);
  if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) return null;
  try {
    return statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
};
