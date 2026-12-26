import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";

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

const read = (files: string[]) => files.map((f) => readFileSync(f, "utf8")).join("\n");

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

const filmCode = (film: string) => {
  const { own, imported, lost } = filmFiles(film);
  return { own: read(own), imported: read(imported), lost };
};

const buildsAssetPaths = (code: string): boolean =>
  /(?:loadModel|loadSky|loadSurface|castPerson|motionLibrary|fetch)\s*\(\s*(?:`[^`]*\$\{|[^,)\n]*\+)|`(?:cast|demo|hdri|models|motion|textures|vfx)\/[^`\n]*\$\{|\$\{[^`\n]*\.(?:glb|gltf|fbx|hdr|exr|ktx2)|\+\s*["'`][^"'`\n]*\.(?:glb|gltf|fbx|hdr|exr|ktx2)["'`]/.test(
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

const PLACE_ROOT = /["'`](worlds\/[a-z0-9-]+\/)["'`]/g;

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

const assetUse = (own: string, code: string) => {
  const { names, reaches } = builtPaths(own);
  const places = [...code.matchAll(PLACE_ROOT)].map(([, root]) => `/assets/public/${root}`);
  const pathsOf = (absPath: string) =>
    [absPath, ...(statSync(absPath).isDirectory() ? filesIn(absPath) : [])].map((f) =>
      f.replaceAll("\\", "/"),
    );
  return {
    loads: (absPath: string): boolean =>
      namesAsset(code, absPath) ||
      pathsOf(absPath).some((path) => {
        if (places.some((place) => path.includes(place))) return true;
        const bare = path.slice(0, path.length - extname(path).length);
        return names.some((name) => name.test(path) || name.test(bare));
      }),
    builtBy: (absPath: string): string | undefined => {
      const inPublic = pathsOf(absPath).map((path) => path.split("/assets/public/").at(-1)!);
      return reaches.find(({ at }) => inPublic.some((path) => at.test(path)))?.by;
    },
  };
};

const hasMesh = (file: string): boolean => {
  if (!/\.(glb|gltf|fbx)$/i.test(file)) return false;
  const data = readFileSync(file);
  if (/\.fbx$/i.test(file)) return data.includes("PolygonVertexIndex");
  try {
    const json =
      data.toString("latin1", 0, 4) === "glTF" ? data.subarray(20, 20 + data.readUInt32LE(12)) : data;
    return Boolean(JSON.parse(json.toString("utf8")).meshes?.length);
  } catch {
    return true;
  }
};

const unsourcedModels = (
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

export const filmUse = (film: string, sourced: string[]) => {
  const { own, imported, lost } = filmCode(film);
  const choices = ["choices.json", "sound_choices.json"]
    .map((f) => join(film, f))
    .filter(existsSync);
  const code = `${own}\n${imported}\n${read(choices)}`;
  const { loads, builtBy } = assetUse(own, code);
  const assets = join(film, "assets/public");
  const unrowed = unsourcedModels(assets, sourced, (f) => loads(f) || builtBy(f) !== undefined);
  const warnings = buildsAssetPaths(own)
    ? ["the film's code builds some asset paths at run time, so a file it does not name may be in use"]
    : [];
  if (lost.length) {
    const more = lost.length > 5 ? ` and ${lost.length - 5} more` : "";
    warnings.push(
      `imports that do not resolve, so what they load is not counted: ${lost.slice(0, 5).join(", ")}${more}`,
    );
  }
  const inAssets = (files: string[]) => files.map((f) => relative(assets, f).replaceAll("\\", "/"));
  const [model, ...others] = inAssets(unrowed.filter(hasMesh));
  return {
    code,
    loads,
    warnings,
    unrowed: inAssets(unrowed.filter(loads)),
    reached: inAssets(unrowed.filter((f) => !loads(f))),
    doubt: (absPath: string, credited: boolean): string | undefined => {
      const by = builtBy(absPath);
      if (by) return `${by} is built at run time`;
      if (!model || !credited) return undefined;
      const more = others.length ? ` and ${others.length} more` : "";
      return `possible source of ${model}${more} (no SOURCES.json row)`;
    },
  };
};
