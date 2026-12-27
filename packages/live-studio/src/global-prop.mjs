import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";

import { LOCAL, vaultPath } from "../../../scripts/vault.mjs";
import { PROP_CODE_EXTS, PROP_MEDIA_EXTS } from "./prop-library.ts";

const CODE_EXTS = new Set(PROP_CODE_EXTS);
const PROP_EXTS = new Set([...PROP_CODE_EXTS, ...PROP_MEDIA_EXTS]);
const isPropFileName = (name) => {
  const lower = name.toLowerCase();
  return PROP_EXTS.has(extname(lower)) && !lower.endsWith(".d.ts");
};
const isSymlink = (p) => Boolean(lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink());

export class AssetUsageError extends Error {
  constructor(message, code = 2) {
    super(message);
    this.code = code;
  }
}

const resolvedVaultRoot = () =>
  process.env.MC_VAULT_ROOT?.trim() ? vaultPath(process.env.MC_VAULT_ROOT.trim()) : LOCAL;

function assertInsideReal(parentDir, childPath, label) {
  const rp = realpathSync(parentDir);
  const rc = realpathSync(childPath);
  const rel = relative(
    process.platform === "win32" ? rp.toLowerCase() : rp,
    process.platform === "win32" ? rc.toLowerCase() : rc,
  );
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    throw new AssetUsageError(`${label} escapes allowed directory (${childPath})`, 1);
  }
  return rc;
}

export function copyGlobalProp(project, rawId, force = false) {
  const segments = typeof rawId === "string" ? rawId.split("/") : [];
  if (
    !rawId ||
    rawId.includes("\0") ||
    rawId.includes("\\") ||
    rawId.includes(":") ||
    isAbsolute(rawId) ||
    segments.some((s) => !s || s === "." || s === ".." || s.startsWith("."))
  ) {
    throw new AssetUsageError(`Invalid global prop id: ${rawId}`, 2);
  }
  const propsRoot = join(resolvedVaultRoot(), "props");
  if (!existsSync(propsRoot)) {
    throw new AssetUsageError(`No Global props folder in vault (${propsRoot})`, 1);
  }
  const realRoot = realpathSync(propsRoot);
  const relDir = dirname(rawId);
  const stemName = basename(rawId);
  const srcDir = relDir === "." ? realRoot : resolve(realRoot, relDir);
  if (!existsSync(srcDir)) {
    throw new AssetUsageError(`Unknown Global prop prop:global:${rawId}`, 1);
  }
  if (relDir !== ".") assertInsideReal(realRoot, srcDir, "Global prop folder");

  const filesToCopy = readdirSync(srcDir, { withFileTypes: true }).filter((d) => {
    if (!d.isFile() || !isPropFileName(d.name)) return false;
    const ext = extname(d.name).toLowerCase();
    return d.name.slice(0, -ext.length) === stemName;
  });
  if (!filesToCopy.length) {
    throw new AssetUsageError(`Unknown Global prop prop:global:${rawId}`, 1);
  }

  const destRoot = join(project, "src/props");
  if (isSymlink(destRoot)) {
    throw new AssetUsageError(`Refusing symlinked destination ${destRoot}`, 1);
  }
  const destDir = relDir === "." ? destRoot : resolve(destRoot, relDir);
  if (relDir !== ".") {
    let probe = destRoot;
    for (const seg of relDir.split("/")) {
      probe = join(probe, seg);
      if (isSymlink(probe)) {
        throw new AssetUsageError(`Refusing symlinked destination ${probe}`, 1);
      }
    }
  }

  const plan = filesToCopy.map((d) => {
    const srcFile = assertInsideReal(realRoot, join(srcDir, d.name), "Global prop file");
    const destFile = join(destDir, d.name);
    if (isSymlink(destFile)) {
      throw new AssetUsageError(`Refusing symlinked destination ${destFile}`, 1);
    }
    if (existsSync(destFile) && !force) {
      throw new AssetUsageError(
        `Destination already exists (${relative(project, destFile).replaceAll("\\", "/")}); pass --force to overwrite`,
        1,
      );
    }
    return { name: d.name, srcFile, destFile };
  });

  mkdirSync(destRoot, { recursive: true });
  const realDestRoot = realpathSync(destRoot);
  mkdirSync(destDir, { recursive: true });
  if (relDir !== ".") assertInsideReal(realDestRoot, destDir, "Film props destination");

  const copiedFiles = [];
  for (const item of plan) {
    copyFileSync(item.srcFile, item.destFile);
    copiedFiles.push(relative(project, item.destFile).replaceAll("\\", "/"));
  }

  const warnings = [];
  const copiedSet = new Set(filesToCopy.map((d) => resolve(destDir, d.name).toLowerCase()));
  for (const d of filesToCopy) {
    const ext = extname(d.name).toLowerCase();
    if (!CODE_EXTS.has(ext)) continue;
    const destFile = join(destDir, d.name);
    const code = readFileSync(destFile, "utf8");
    const loader = ext === ".tsx" ? "tsx" : "ts";
    try {
      const imports = new Bun.Transpiler({ loader }).scanImports(code);
      for (const imp of imports) {
        if (!imp.path.startsWith(".")) continue;
        const cleanImp = imp.path.split(/[?#]/)[0];
        const targetAbs = resolve(destDir, cleanImp);
        const relToProps = relative(realDestRoot, targetAbs);
        if (relToProps.startsWith("..") || isAbsolute(relToProps)) {
          warnings.push(
            `${relative(project, destFile).replaceAll("\\", "/")} imports "${imp.path}", which escapes src/props/`,
          );
          continue;
        }
        const candidates = [
          targetAbs,
          ...[".ts", ".tsx", ".mts", ".js", ".jsx", ".json"].map((e) => `${targetAbs}${e}`),
        ];
        if (!candidates.some((c) => copiedSet.has(c.toLowerCase()) || existsSync(c))) {
          warnings.push(
            `${relative(project, destFile).replaceAll("\\", "/")} imports relative module "${imp.path}", which was not copied`,
          );
        }
      }
    } catch {}
  }

  const tsEntry = copiedFiles.find((f) => CODE_EXTS.has(extname(f).toLowerCase()));
  const importPath = tsEntry
    ? `./${tsEntry.replace(/^src\//, "").replace(/\.[mc]?[jt]sx?$/i, "")}`
    : undefined;
  return {
    copied: true,
    id: `prop:global:${rawId}`,
    files: copiedFiles,
    ...(importPath ? { importHint: `import { ... } from "${importPath}"` } : {}),
    warnings,
  };
}
