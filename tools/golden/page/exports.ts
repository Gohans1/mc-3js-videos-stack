/**
 * Lists what the original's drawing packages export, and what of it the port lacks:
 * `bun page/exports.ts --root <original> --port <checkout> --scenes <scenes.json>`. Prints JSON:
 * `exports`, every function, class and computed constant by the file that defines it, with the scenes that cover it;
 * `data`, constants written as plain data (numbers, strings, tables), which draw nothing by themselves;
 * `unknown`, the `covers` entries that name nothing; `gone`, the `<package>/<subpath>#<name>` the port does not export.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { root: { type: "string" }, port: { type: "string" }, scenes: { type: "string" } } });
if (!values.root || !values.port || !values.scenes) throw new Error("usage: exports.ts --root <original> --port <checkout> --scenes <scenes.json>");

/** Packages with an exports table are read from it. The others are apps: these are the files that draw. */
const PACKAGES = ["film-stage", "film-props", "film-worlds", "real-actor"];
const ENTRIES: Record<string, string> = {
  "film-kit/lens": "packages/film-kit/src/lens.ts",
  "film-kit/shake": "packages/film-kit/src/shake.ts",
  "film-stage/gunfire": "packages/film-stage/src/gunfire.ts",
  "film-worlds/grand-buffet": "packages/film-worlds/src/grand-buffet/index.ts",
  "film-worlds/office-tower": "packages/film-worlds/src/office-tower/index.ts",
  "film-worlds/savanna-highway": "packages/film-worlds/src/savanna-highway/index.ts",
  "camera-lab/engine/CameraLabEngine": "packages/camera-lab/src/engine/CameraLabEngine.ts",
  "camera-lab/engine/skyRig": "packages/camera-lab/src/engine/skyRig.ts",
  "camera-lab/dances/DanceMannequin": "packages/camera-lab/src/dances/DanceMannequin.ts",
  "camera-lab/dances/DancesStageController": "packages/camera-lab/src/dances/DancesStageController.ts",
  "camera-lab/assets/AssetsStageController": "packages/camera-lab/src/assets/AssetsStageController.ts",
  "blood-studio/viewer/blood-viewer": "packages/blood-studio/viewer/src/blood-viewer.ts",
  "film-physics/analytical": "packages/film-physics/src/analytical.ts",
  "film-physics/play": "packages/film-physics/src/play.ts",
  "live-studio/app/picture/nightvision": "packages/live-studio/app/picture/nightvision.ts",
  "live-studio/app/picture/preview-monitor": "packages/live-studio/app/picture/preview-monitor.ts",
  "live-studio/render/accum": "packages/live-studio/render/accum.ts",
  "live-studio/render/pops-picture": "packages/live-studio/render/pops-picture.ts",
  "live-studio/render/seen": "packages/live-studio/render/seen.ts",
  "live-studio/render/target": "packages/live-studio/render/target.ts",
  "templates/real-film/scene": "templates/real-film/src/scene.ts",
  "templates/real-film/world": "templates/real-film/src/world.ts",
};

const slashed = (path: string) => path.replaceAll("\\", "/");
const nameOf = (root: string, file: string) => slashed(relative(root, file)).replace(/^packages\//, "");
const source = (base: string) => [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((path) => /\.tsx?$/.test(path) && existsSync(path));

type Kind = "function" | "class" | "data" | "computed";
type Module = { own: Map<string, Kind>; from: Map<string, [file: string, name: string]>; all: string[] };
const plain = new Bun.Transpiler({ loader: "ts", deadCodeElimination: false });
const DATA = /^(-?\d|"|'|`|\{|\[|new (Set|Map|Float32Array|THREE\.(Vector|Color))\b|Object\.(freeze|keys|entries|fromEntries|values)\(|Math\.|true|false|null)/;

const MODULES = new Map<string, Module>();
function read(file: string): Module {
  const known = MODULES.get(file);
  if (known) return known;
  const module: Module = { own: new Map(), from: new Map(), all: [] };
  MODULES.set(file, module);
  const code = plain.transformSync(readFileSync(file, "utf8"));
  const near = (spec: string) => (spec.startsWith(".") ? source(join(dirname(file), spec)) : undefined);
  const imported = new Map<string, [string, string]>();
  for (const [, names = "", spec = ""] of code.matchAll(/^import (?:\w+, )?\{([^}]*)\} from "([^"]+)"/gm)) {
    const target = near(spec);
    if (target) for (const [name, as] of pairs(names)) imported.set(as, [target, name]);
  }
  const kinds = new Map<string, Kind>();
  for (const [, word, name = ""] of code.matchAll(/^(?:export )?(?:async )?(function\*?|class) ([\w$]+)/gm)) kinds.set(name, word === "class" ? "class" : "function");
  for (const [, name = "", value = ""] of code.matchAll(/^(?:export )?(?:const|let|var) ([\w$]+) = ([^\n]*)/gm))
    kinds.set(name, DATA.test(value) ? "data" : /^(async )?(\(|function|[\w$]+ =>)/.test(value) ? "function" : "computed");
  for (const [, names = ""] of code.matchAll(/^(?:export )?(?:const|let|var) \{([^}]*)\} = /gm)) for (const [, as] of pairs(names.replaceAll(":", " as "))) kinds.set(as, "computed");
  for (const [, name = ""] of code.matchAll(/^export (?:async )?(?:function\*?|class|const|let|var) ([\w$]+)/gm)) module.own.set(name, kinds.get(name) ?? "computed");
  for (const [, names = "", spec] of code.matchAll(/^export \{([^}]*)\}(?: from "([^"]+)")?/gm))
    for (const [name, as] of pairs(names)) {
      const target = spec ? near(spec) : undefined;
      if (target) module.from.set(as, [target, name]);
      else if (imported.has(name)) module.from.set(as, imported.get(name)!);
      else if (!spec && kinds.has(name)) module.own.set(as, kinds.get(name)!);
    }
  for (const [, spec = ""] of code.matchAll(/^export \* from "([^"]+)"/gm)) {
    const target = near(spec);
    if (target) module.all.push(target);
  }
  return module;
}

function pairs(names: string): [name: string, as: string][] {
  return names.split(",").map((part) => part.trim()).filter(Boolean).map((part) => {
    const [name = "", as = name] = part.split(/ as /).map((side) => side.trim());
    return [name, as];
  });
}

type Definition = { id: string; kind: Kind };
function definitions(root: string, file: string, seen = new Set<string>()): Map<string, Definition> {
  const found = new Map<string, Definition>();
  if (seen.has(file)) return found;
  seen.add(file);
  const module = read(file);
  for (const [name, kind] of module.own) found.set(name, { id: `${nameOf(root, file)}#${name}`, kind });
  for (const [as, [target, name]] of module.from) {
    const there = definitions(root, target, new Set(seen)).get(name);
    if (there) found.set(as, there);
  }
  for (const target of module.all) for (const [name, there] of definitions(root, target, seen)) if (!found.has(name)) found.set(name, there);
  return found;
}

/** Every file of a checkout that others may import, by `<package>/<subpath>`. */
function entriesOf(root: string): Map<string, string> {
  const entries = new Map(Object.entries(ENTRIES).map(([name, file]) => [name, join(root, file)]));
  for (const name of PACKAGES) {
    const folder = join(root, "packages", name);
    const { exports: table } = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as { exports: Record<string, string> };
    for (const [key, target] of Object.entries(table)) {
      if (!key.includes("*")) entries.set(`${name}/${key.slice(2)}`, join(folder, target));
      else
        for (const file of readdirSync(join(folder, dirname(target))))
          if (/\.ts$/.test(file) && !/\.(test|d)\.ts$/.test(file)) entries.set(`${name}/${key.slice(2).replace("*", file.slice(0, -3))}`, join(folder, dirname(target), file));
    }
  }
  return new Map([...entries].filter(([, file]) => /\.tsx?$/.test(file)));
}

const original = resolve(values.root);
const port = resolve(values.port);
const ported = entriesOf(port);

const exported = new Map<string, Definition>();
const wanted = new Map<string, Definition>();
const gone: string[] = [];
for (const [entry, file] of entriesOf(original)) {
  if (!existsSync(file)) throw new Error(`${entry} names ${file}, which does not exist`);
  const there = ported.get(entry);
  const kept = there && existsSync(there) ? definitions(port, there) : new Map<string, Definition>();
  for (const [name, definition] of definitions(original, file)) {
    exported.set(`${entry}#${name}`, definition);
    wanted.set(definition.id, definition);
    if (!kept.has(name)) gone.push(`${entry}#${name}`);
  }
}

const scenes = JSON.parse(readFileSync(values.scenes, "utf8")) as { id: string; covers: string[] }[];
const drawn = new Map<string, string[]>();
const unknown = new Map<string, string>();
for (const { id, covers } of scenes)
  for (const cover of covers) {
    const there = exported.get(cover);
    if (!there) unknown.set(cover, id);
    else drawn.set(there.id, [...(drawn.get(there.id) ?? []), id]);
  }
const all = [...wanted.values()];
console.log(
  JSON.stringify({
    exports: all.filter(({ kind }) => kind !== "data").map(({ id, kind }) => ({ id, kind, scenes: drawn.get(id) ?? [] })),
    data: all.filter(({ kind }) => kind === "data").map(({ id }) => id),
    unknown: [...unknown].map(([cover, scene]) => ({ cover, scene })),
    gone,
  }),
);
