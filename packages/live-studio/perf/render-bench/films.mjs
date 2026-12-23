import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import { dirname, join, posix, relative } from "node:path";

import { assertBenchHome } from "./home.mjs";

const SKIP = new Set(["node_modules", "renders", ".studio", "__pycache__", "logs", "notes", "references", "retired"]);
const SMALL_ASSET = 64 * 1024;
export const WORK_PREFIX = "_rb-";

const walk = (root, under = "") => {
  const dir = join(root, under);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (SKIP.has(e.name)) return [];
    const rel = under ? posix.join(under, e.name) : e.name;
    if (e.isDirectory()) return walk(root, rel);
    return e.isFile() ? [rel] : [];
  });
};

const json = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
};

const served = (film) => {
  const renders = join(film, "renders");
  const urls = new Set();
  if (!existsSync(renders)) return urls;
  for (const name of readdirSync(renders, { recursive: true })) {
    if (!/(\.review|\.stamps[\\/].*)\.json$/.test(name)) continue;
    for (const url of Object.keys(json(join(renders, name), {}).assetInputs ?? {}))
      urls.add(`assets/public/${url.replace(/^\//, "")}`);
  }
  return urls;
};

const gltfParts = (film, rel) => {
  if (!rel.endsWith(".gltf")) return [];
  const gltf = json(join(film, rel), {});
  return [...(gltf.buffers ?? []), ...(gltf.images ?? [])]
    .map((part) => part.uri)
    .filter((uri) => uri && !uri.startsWith("data:"))
    .map((uri) => posix.join(posix.dirname(rel), decodeURIComponent(uri)));
};

const loadedFiles = (film) => {
  const files = walk(film).filter((rel) => !rel.startsWith("voice/") && !rel.startsWith("tools/"));
  const assets = files.filter((rel) => rel.startsWith("assets/"));
  const urls = served(film);
  if (!urls.size) throw new Error(`${film} has no render record naming the files it loads: render it once first`);
  const conf = json(join(film, "package.json"), {})["live-studio"] ?? {};
  const narration = Object.values(conf.soundSources ?? {});
  const wanted = new Set([
    ...files.filter((rel) => !rel.startsWith("assets/")),
    ...assets.filter((rel) => urls.has(rel) || narration.includes(rel) || statSync(join(film, rel)).size < SMALL_ASSET),
  ]);
  const parts = [...wanted].flatMap((rel) => gltfParts(film, rel));
  for (const part of parts) wanted.add(part);
  return [...wanted].filter((rel) => existsSync(join(film, rel)));
};

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

const copyInto = (from, to, rel) => {
  mkdirSync(dirname(join(to, rel)), { recursive: true });
  copyFileSync(join(from, rel), join(to, rel));
};

export const frozenDir = (home, name) => join(home, "films", name);
const manifestFile = (home, name) => join(home, "films", `${name}.manifest.json`);

export const freezeFilm = ({ home, name, spec, from }) => {
  assertBenchHome(home);
  const source = join(from, spec.from);
  const frozen = frozenDir(home, name);
  const saved = json(manifestFile(home, name), null);
  if (saved) {
    for (const [rel, [size, hash]] of Object.entries(saved.files)) {
      const file = join(frozen, rel);
      if (statSync(file, { throwIfNoEntry: false })?.size !== size || sha256(file) !== hash)
        throw new Error(`frozen film ${name} changed at ${rel}: delete ${frozen} and its manifest to freeze again`);
    }
    return saved;
  }
  if (!existsSync(source)) throw new Error(`no film to freeze at ${source} (--films-from names the checkout)`);
  const files = spec.template ? walk(source) : loadedFiles(source);
  rmSync(frozen, { recursive: true, force: true });
  const manifest = { film: name, from: source, at: new Date().toISOString(), bytes: 0, files: {} };
  for (const rel of files) {
    copyInto(source, frozen, rel);
    if (rel === "package.json") {
      const text = readFileSync(join(frozen, rel), "utf8");
      writeFileSync(join(frozen, rel), text.replaceAll("__NAME__", name).replaceAll("__PORT__", "5990"));
    }
    const size = statSync(join(frozen, rel)).size;
    manifest.bytes += size;
    manifest.files[rel] = [size, sha256(join(frozen, rel))];
  }
  writeFileSync(manifestFile(home, name), JSON.stringify(manifest, null, 1));
  return manifest;
};

export const workDir = (checkout, side, name) => join(checkout, "films", `${WORK_PREFIX}${side}-${name}`);

export const assertCleanCheckout = (checkout) => {
  const films = join(checkout, "films");
  const own = existsSync(films) ? readdirSync(films).filter((f) => !f.startsWith("_rb")) : [];
  if (own.length)
    throw new Error(
      `${checkout} holds films of its own (${own.slice(0, 3).join(", ")}): the bench writes into films/, so give it a worktree nobody makes films in (git worktree add --detach <path> <sha>, then bun install)`,
    );
};

const installed = (checkout, name) => {
  const packages = join(checkout, "packages");
  const owners = [checkout, ...readdirSync(packages).map((pkg) => join(packages, pkg))];
  for (const owner of owners) {
    const dir = join(owner, "node_modules", name);
    if (existsSync(dir)) return realpathSync(dir);
  }
  throw new Error(`${name} is not installed in ${checkout}: run bun install there`);
};

const linkDependencies = (checkout, work) => {
  const { dependencies = {} } = json(join(work, "package.json"), {});
  for (const [name, version] of Object.entries(dependencies)) {
    const target = version.startsWith("workspace:") ? join(checkout, "packages", name) : installed(checkout, name);
    const link = join(work, "node_modules", name);
    if (lstatSync(link, { throwIfNoEntry: false })) continue;
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(target, link, "junction");
  }
};

export const prepareWork = ({ home, checkout, side, name, manifest, as = name }) => {
  const work = workDir(checkout, side, as);
  for (const [rel, [, hash]] of Object.entries(manifest.files))
    if (!existsSync(join(work, rel)) || sha256(join(work, rel)) !== hash) copyInto(frozenDir(home, name), work, rel);
  linkDependencies(checkout, work);
  return work;
};

export const resetWork = ({ home, name, work }) => {
  for (const sub of ["renders", ".studio", "node_modules/.vite"])
    rmSync(join(work, sub), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  copyInto(frozenDir(home, name), work, "src/scene.ts");
};

const MARK_PICTURE =
  '  scene.add(Object.assign(new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.ShaderMaterial({ vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }", fragmentShader: "void main() { gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0); }", depthTest: false })), { frustumCulled: false, renderOrder: 1e9 }));';

export const editWork = ({ work, anchor }) => {
  const file = join(work, "src/scene.ts");
  const code = readFileSync(file, "utf8");
  const at = code.indexOf(anchor);
  if (at < 0) throw new Error(`${file} has no "${anchor}" to put the visible edit after`);
  const end = code.indexOf("\n", at + anchor.length) + 1;
  writeFileSync(file, `${code.slice(0, end)}${MARK_PICTURE}\n${code.slice(end)}`);
};

export const isEdited = ({ work, manifest }) => sha256(join(work, "src/scene.ts")) !== manifest.files["src/scene.ts"][1];

const unlinkJunctions = (dir) => {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isSymbolicLink()) rmdirSync(join(dir, e.name));
    else if (e.isDirectory()) unlinkJunctions(join(dir, e.name));
  }
};

export const removeWork = (work) => {
  unlinkJunctions(join(work, "node_modules"));
  rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  return relative(dirname(dirname(work)), work);
};
