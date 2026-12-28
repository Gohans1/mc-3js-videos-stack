import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "../..");
const PACKAGES = join(REPO, "packages");
const CODE = /\.(tsx?|jsx?|mjs|json|py)$/;
const LOADERS: Record<string, "ts" | "tsx" | "js" | "jsx"> = {
  ".ts": "ts",
  ".tsx": "tsx",
  ".js": "js",
  ".jsx": "jsx",
  ".mjs": "js",
};

const codeFiles = (dir: string): string[] =>
  !existsSync(dir)
    ? []
    : readdirSync(dir, { recursive: true, encoding: "utf8" })
        .filter((f) => CODE.test(f) && !/node_modules|__pycache__/.test(f))
        .map((f) => join(dir, f));

const scan = (file: string, loader: "ts" | "tsx" | "js" | "jsx") => {
  try {
    return new Bun.Transpiler({ loader }).scanImports(readFileSync(file, "utf8"));
  } catch (e: any) {
    const { message, position } = e.errors?.[0] ?? e;
    throw new Error(`${file}:${position?.line ?? 1}: ${message}`, { cause: e });
  }
};

const resolved = (path: string, from: string): string | undefined => {
  try {
    return Bun.resolveSync(path, from);
  } catch {
    return undefined;
  }
};

const importsOf = (file: string): { found: string[]; lost: string[] } => {
  const found: string[] = [];
  const lost: string[] = [];
  const loader = LOADERS[extname(file)];
  for (const { path } of loader ? scan(file, loader) : []) {
    const pkg = join(PACKAGES, path.split("/")[0]!);
    const relativePath = path.startsWith(".");
    const ours = relativePath || existsSync(pkg);
    const froms = relativePath ? [dirname(file)] : [dirname(file), REPO, ...(ours ? [pkg] : [])];
    const at = froms.map((from) => resolved(path.split("?")[0]!, from)).find(Boolean);
    if (!at) lost.push(path);
    else if (ours) found.push(at);
  }
  return { found, lost };
};

export const filmFiles = (film: string) => {
  const own = ["src", "lab", "tools"].flatMap((dir) => codeFiles(join(film, dir)));
  const files = new Set(own);
  const lost: string[] = [];
  for (const file of files) {
    const imports = importsOf(file);
    for (const next of imports.found) files.add(next);
    const inFilm = relative(film, file);
    const at = (inFilm.startsWith("..") ? relative(REPO, file) : inFilm).replaceAll("\\", "/");
    lost.push(...imports.lost.map((path) => `${at} "${path}"`));
  }
  return { own, imported: [...files].slice(own.length).filter((f) => CODE.test(f)), lost };
};
