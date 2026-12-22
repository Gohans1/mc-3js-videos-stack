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

const scan = (file: string, loader: "ts" | "tsx" | "js" | "jsx") => {
  try {
    return new Bun.Transpiler({ loader }).scanImports(readFileSync(file, "utf8"));
  } catch (e: any) {
    const { message, position } = e.errors?.[0] ?? e;
    throw new Error(`${file}:${position?.line ?? 1}: ${message}`, { cause: e });
  }
};

const importsOf = (file: string): string[] => {
  const loader = LOADERS[extname(file)];
  if (!loader) return [];
  return scan(file, loader).flatMap(({ path }) => {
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
  return new RegExp(`(?<=["'\`/}])${escapeRegex(name)}(?=["'\`/]|\\.[A-Za-z0-9])`).test(code);
};

const TEMPLATE =
  /((?:loadModel|loadSky|loadSurface|castPerson|motionLibrary|fetch)\s*\(\s*)?`((?:[^`\\\n]|\\.)*)`/g;
const PLACEHOLDER = /\$\{(?:[^{}]|\{[^{}]*\})*\}/g;
const ASSET_FOLDER =
  /["'`](?:assets\/public\/)?((?:cast|demo|hdri|models|motion|textures|vfx)\/(?:[^"'`$\n]*\/)?)["'`]/g;
const ASSET_PATH = /^(?:cast|demo|hdri|models|motion|textures|vfx)\/|\.(?:glb|gltf|fbx|hdr|exr|ktx2)$/i;
const MODEL = /\.(glb|gltf|fbx|hdr|exr)$/i;

const stemOf = (file: string) => basename(file, extname(file));

const filesIn = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: "utf8" }).map((f) => join(dir, f));

const builtPaths = (own: string) => {
  const templates = [...own.matchAll(TEMPLATE)].flatMap(([, loader, text]) => {
    const path = text!.replace(/^(?:\.?\/|assets\/public\/)/, "");
    const parts = path.split(PLACEHOLDER).map(escapeRegex);
    return parts.length < 2 ? [] : [{ loader, path, parts }];
  });
  const names = templates.flatMap(({ path, parts }) => {
    const name = path.replace(PLACEHOLDER, "\0").split("/").at(-1)!.replace(/\.[A-Za-z0-9]+$/, "");
    return name.split("\0")[0]!.length < 3
      ? []
      : [new RegExp(`(?<![^/])${parts.join("[^/]*")}$`)];
  });
  const reaches = [
    ...templates
      .filter(({ loader, path }) => loader || ASSET_PATH.test(path))
      .map(({ path, parts }) => ({
        by: path,
        at: new RegExp(`^${parts.join(".*")}${/\.[A-Za-z0-9]+$/.test(path) ? "$" : ""}`),
      })),
    ...[...own.matchAll(ASSET_FOLDER)].map(([, folder]) => ({
      by: folder!,
      at: new RegExp(`^${escapeRegex(folder!)}`),
    })),
  ];
  return { names, reaches };
};

export const assetUse = (own: string, code: string) => {
  const { names, reaches } = builtPaths(own);
  const pathsOf = (absPath: string) =>
    [absPath, ...(statSync(absPath).isDirectory() ? filesIn(absPath) : [])].map((f) =>
      f.replaceAll("\\", "/"),
    );
  return {
    loads: (absPath: string): boolean =>
      namesAsset(code, absPath) ||
      pathsOf(absPath).some((path) => {
        const bare = path.slice(0, path.length - extname(path).length);
        return names.some((name) => name.test(path) || name.test(bare));
      }),
    builtBy: (absPath: string): string | undefined => {
      const inPublic = pathsOf(absPath).map((path) => path.split("/assets/public/").at(-1)!);
      return reaches.find(({ at }) => inPublic.some((path) => at.test(path)))?.by;
    },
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
