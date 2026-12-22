import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";

const PACKAGES = resolve(import.meta.dir, "../../packages");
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

const importsOf = (file: string): string[] => {
  const loader = LOADERS[extname(file)];
  if (!loader) return [];
  return new Bun.Transpiler({ loader })
    .scanImports(readFileSync(file, "utf8"))
    .flatMap(({ path }) => {
      const pkg = join(PACKAGES, path.split("/")[0]!);
      const from = path.startsWith(".") ? dirname(file) : existsSync(pkg) ? pkg : null;
      if (!from) return [];
      try {
        return [Bun.resolveSync(path, from)];
      } catch {
        return [];
      }
    });
};

const read = (files: string[]) => files.map((f) => readFileSync(f, "utf8")).join("\n");

export const filmCode = (film: string): { own: string; imported: string } => {
  const own = ["src", "lab", "tools"].flatMap((dir) => codeFiles(join(film, dir)));
  const files = new Set(own);
  for (const file of files) for (const next of importsOf(file)) files.add(next);
  return { own: read(own), imported: read([...files].slice(own.length).filter((f) => CODE.test(f))) };
};

export const buildsAssetPaths = (code: string): boolean =>
  /(?:loadModel|loadSky|loadSurface|castPerson|motionLibrary|fetch)\s*\(\s*(?:`[^`]*\$\{|[^,)\n]*\+)|`(?:cast|demo|hdri|models|motion|textures|vfx)\/[^`\n]*\$\{|\$\{[^`\n]*\.(?:glb|gltf|fbx|hdr|exr|ktx2)/.test(
    code,
  );

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const mentionsPath = (code: string, rel: string): boolean =>
  new RegExp(
    `(?<![A-Za-z0-9._/-])(?:\\.?/|assets/public/)?${escapeRegex(rel)}(?![A-Za-z0-9._-])`,
  ).test(code);

const namesAsset = (code: string, absPath: string): boolean => {
  const file = basename(absPath);
  const name =
    existsSync(absPath) && statSync(absPath).isDirectory()
      ? file
      : basename(file, extname(file));
  return new RegExp(`(?<=["'\`/])${escapeRegex(name)}(?=["'\`/]|\\.[A-Za-z0-9])`).test(code);
};

const TEMPLATE = /`((?:[^`\\\n]|\\.)*)`/g;
const PLACEHOLDER = /\$\{(?:[^{}]|\{[^{}]*\})*\}/;
const MODEL = /\.(glb|gltf|fbx|hdr|exr)$/i;

const stemOf = (file: string) => basename(file, extname(file));

const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => join(dir, f));

const builtNames = (own: string): RegExp[] =>
  [...own.matchAll(TEMPLATE)].flatMap(([, text]) => {
    const parts = text!.replace(/^(?:\.?\/|assets\/public\/)/, "").split(PLACEHOLDER);
    const name = parts.join("\0").split("/").at(-1)!.replace(/\.[A-Za-z0-9]+$/, "");
    const lead = name.split("\0")[0]!;
    if (parts.length < 2 || lead.replace(/[^A-Za-z0-9]/g, "").length < 3) return [];
    return [new RegExp(`(?<![^/])${parts.map(escapeRegex).join("[^/]*")}$`)];
  });

export const assetLoads = (own: string, code: string) => {
  const built = builtNames(own);
  return (absPath: string): boolean => {
    if (namesAsset(code, absPath)) return true;
    const inside = statSync(absPath).isDirectory() ? filesIn(absPath) : [];
    return [absPath, ...inside].some((file) => {
      const path = file.replaceAll("\\", "/");
      const bare = path.slice(0, path.length - extname(path).length);
      return built.some((name) => name.test(path) || name.test(bare));
    });
  };
};

export const unsourcedModels = (
  assets: string,
  sourced: string[],
  loads: (absPath: string) => boolean,
): string[] => {
  if (!existsSync(assets)) return [];
  const stems = new Set(sourced.map(stemOf));
  return filesIn(assets).filter(
    (file) =>
      MODEL.test(file) &&
      !stems.has(stemOf(file)) &&
      !sourced.some((row) => file === row || file.startsWith(row + sep)) &&
      loads(file),
  );
};
