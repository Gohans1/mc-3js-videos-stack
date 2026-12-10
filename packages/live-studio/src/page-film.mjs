import { createHash } from "node:crypto";
import { readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join, relative } from "node:path";

const FILM_SCENE = "film/scene";
const FILM_EDIT = "film/edit";
const SHELL_STATE = ".shell-page.json";
const NEW_SHARED = "live-studio: the film imports a module the built studio does not share yet";

const posixLower = (p) => p.replaceAll("\\", "/").toLowerCase();

export const sharedSpecifier = (id) =>
  `@live-shared/${createHash("sha256").update(posixLower(id)).digest("hex").slice(0, 12)}/${basename(
    id,
  )
    .replace(/\.[^.]+$/, "")
    .replace(/[^\w-]/g, "_")}`;

export const isNewSharedModuleError = (error) =>
  String(error?.message ?? "").includes(NEW_SHARED) ||
  (error?.errors ?? []).some((e) => String(e?.message ?? "").includes(NEW_SHARED));

const commonJs = new Map();
const isCommonJs = (ctx, id) => {
  if (/\.cjs$/i.test(id)) return true;
  if (!/\.js$/i.test(id)) return false;
  let stamp;
  try {
    const st = statSync(id);
    stamp = `${st.size}-${st.mtimeMs}`;
  } catch {
    return false;
  }
  const known = commonJs.get(id);
  if (known?.stamp === stamp) return known.cjs;
  let cjs = false;
  try {
    cjs = !ctx
      .parse(readFileSync(id, "utf8"))
      .body.some((node) => /^(?:Import|Export\w*)Declaration$/.test(node.type));
  } catch {}
  commonJs.set(id, { stamp, cjs });
  return cjs;
};

const nameOf = (node) => (node.type === "Identifier" ? node.name : String(node.value));

const rootsOf = (project) => {
  const roots = new Set([project]);
  try {
    roots.add(realpathSync.native(project));
  } catch {}
  return [...roots].map((root) => `${posixLower(root).replace(/\/$/, "")}/`);
};

export const filmBoundaryPlugin = ({
  project,
  known = null,
  boundary,
  wanted = [],
  entries = {},
}) => {
  const roots = rootsOf(project);
  const filmSide = (id) => {
    if (id.startsWith("\0") || id.includes("?") || /\.css$/i.test(id)) return true;
    const p = posixLower(id);
    return roots.some(
      (root) => p.startsWith(root) && !p.slice(root.length).startsWith("node_modules/"),
    );
  };
  const sharedBy = new Map();
  const idOfSpecifier = new Map();
  return {
    name: "live-studio:film-boundary",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!importer || !filmSide(importer)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved || resolved.external || filmSide(resolved.id) || isCommonJs(this, resolved.id))
        return resolved;
      if (known && !known.has(resolved.id)) throw new Error(`${NEW_SHARED}: ${resolved.id}`);
      boundary.add(resolved.id);
      if (!sharedBy.has(importer)) sharedBy.set(importer, new Map());
      sharedBy.get(importer).set(source, resolved.id);
      idOfSpecifier.set(sharedSpecifier(resolved.id), resolved.id);
      return { id: sharedSpecifier(resolved.id), external: true };
    },
    moduleParsed(info) {
      if (!info.code || !filmSide(info.id)) return;
      for (const node of this.parse(info.code).body) {
        const id = node.source && sharedBy.get(info.id)?.get(node.source.value);
        if (!id || node.importKind === "type" || node.exportKind === "type") continue;
        for (const spec of node.specifiers ?? []) {
          if (spec.importKind === "type" || spec.exportKind === "type") continue;
          const name =
            spec.type === "ImportSpecifier"
              ? nameOf(spec.imported)
              : spec.type === "ImportDefaultSpecifier"
                ? "default"
                : spec.type === "ExportSpecifier"
                  ? nameOf(spec.local)
                  : null;
          if (name) wanted.push({ id, name, importer: info.id });
        }
      }
    },
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk" || !chunk.isEntry) continue;
        const stars = this.parse(chunk.code)
          .body.filter((node) => node.type === "ExportAllDeclaration" && !node.exported)
          .map((node) => idOfSpecifier.get(node.source.value))
          .filter(Boolean);
        entries[chunk.name] = { exports: chunk.exports, stars };
      }
    },
  };
};

export const shellFilmImportsPlugin = (wants) => ({
  name: "live-studio:shell-film-imports",
  moduleParsed(info) {
    if (!info.code || !/film\/(?:scene|edit)/.test(info.code)) return;
    for (const node of this.parse(info.code).body) {
      if (node.type !== "ImportDeclaration" || node.importKind === "type") continue;
      const entry = { [FILM_SCENE]: "scene", [FILM_EDIT]: "edit" }[node.source.value];
      if (!entry) continue;
      for (const spec of node.specifiers) {
        if (spec.importKind === "type") continue;
        const name =
          spec.type === "ImportSpecifier"
            ? nameOf(spec.imported)
            : spec.type === "ImportDefaultSpecifier"
              ? "default"
              : null;
        if (name) wants.push({ entry, name, importer: info.id });
      }
    }
  },
});

export const missingFilmExportsError = (wants, entries, exportsById, project) => {
  const has = ({ entry, name }) =>
    entries[entry]?.exports.includes(name) ||
    entries[entry]?.stars.some((id) => exportsById[id]?.includes(name));
  const lines = [
    ...new Set(
      wants
        .filter((want) => !has(want))
        .map(
          ({ entry, name, importer }) =>
            `"${name}" is not exported by the film's src/${entry}.ts, imported by "${relative(project, importer).replaceAll("\\", "/")}".`,
        ),
    ),
  ];
  if (!lines.length) return null;
  return Object.assign(new Error(lines.join("\n")), { errors: [{ message: lines[0] }] });
};

export const missingSharedExportsError = (wanted, exportsById, project) => {
  const shown = (id) => relative(project, id).replaceAll("\\", "/");
  const lines = [
    ...new Set(
      wanted
        .filter(({ id, name }) => !exportsById[id]?.includes(name))
        .map(
          ({ id, name, importer }) =>
            `"${name}" is not exported by "${shown(id)}", imported by "${shown(importer)}".`,
        ),
    ),
  ];
  if (!lines.length) return null;
  const importer = wanted.find(({ id, name }) => !exportsById[id]?.includes(name)).importer;
  return Object.assign(new Error(lines.join("\n")), {
    errors: [{ message: lines[0], id: importer }],
  });
};

export const captureShellPlugin = (into) => ({
  name: "live-studio:capture-shell",
  enforce: "post",
  generateBundle: {
    order: "post",
    handler(_, bundle) {
      into.files = Object.keys(bundle).map((fileName) => basename(fileName));
      const html = bundle["index.html"];
      if (html?.type !== "asset") return;
      into.html =
        typeof html.source === "string" ? html.source : new TextDecoder().decode(html.source);
      delete bundle["index.html"];
    },
  },
});

export const sharedFacadesPlugin = (ids, fileNames, exportsById, cssById) => ({
  name: "live-studio:shared-facades",
  buildStart() {
    fileNames.clear();
    for (const id of ids)
      this.emitFile({
        type: "chunk",
        id,
        name: `shared-${basename(id)
          .replace(/\.[^.]+$/, "")
          .replace(/[^\w-]/g, "_")}`,
        preserveSignature: "strict",
      });
  },
  generateBundle(_, bundle) {
    const facades = new Map();
    for (const item of Object.values(bundle))
      if (item.type === "chunk" && item.isEntry && item.facadeModuleId)
        facades.set(posixLower(item.facadeModuleId), item);
    for (const id of ids) {
      const chunk = facades.get(posixLower(id));
      if (!chunk) throw new Error(`live-studio: the studio build made no chunk for ${id}`);
      fileNames.set(id, chunk.fileName);
      exportsById[id] = chunk.exports;
      const css = new Set();
      const seen = new Set();
      const walk = (fileName) => {
        const item = bundle[fileName];
        if (item?.type !== "chunk" || seen.has(fileName)) return;
        seen.add(fileName);
        for (const sheet of item.viteMetadata?.importedCss ?? []) css.add(sheet);
        for (const dep of item.imports) walk(dep);
      };
      walk(chunk.fileName);
      cssById[id] = [...css];
    }
  },
});

export const filmOutputOf = (result) => {
  const output = (Array.isArray(result) ? result : [result]).flatMap((r) => r?.output ?? []);
  const chunks = output.filter((item) => item.type === "chunk");
  const entry = (name) => chunks.find((c) => c.isEntry && c.name === name);
  const scene = entry("scene"),
    edit = entry("edit");
  if (!scene || !edit) throw new Error("live-studio: the film build made no scene or edit entry");
  return {
    scene: `/${scene.fileName}`,
    edit: `/${edit.fileName}`,
    preload: chunks.map((c) => `/${c.fileName}`),
    css: [...new Set(chunks.flatMap((c) => [...(c.viteMetadata?.importedCss ?? [])]))].map(
      (fileName) => `/${fileName}`,
    ),
  };
};

const importMapPattern = /<script type="importmap"[^>]*>([\s\S]*?)<\/script>/;

export const composeFilmPage = (shellHtml, { shared, css, film }) => {
  const found = importMapPattern.exec(shellHtml);
  const current = found ? JSON.parse(found[1]) : {};
  const imports = { ...current.imports };
  const actual = (fileName) => current.imports?.[`/${fileName}`] ?? `/${fileName}`;
  for (const [id, fileName] of Object.entries(shared))
    imports[sharedSpecifier(id)] = actual(fileName);
  imports[FILM_SCENE] = film.scene;
  imports[FILM_EDIT] = film.edit;
  const map = `<script type="importmap">${JSON.stringify({ ...current, imports }).replace(/</g, "\\u003c")}</script>`;
  const preload = [
    ...new Set([...Object.keys(shared).map((id) => imports[sharedSpecifier(id)]), ...film.preload]),
  ]
    .map((href) => `<link rel="modulepreload" crossorigin href="${href}">`)
    .join("");
  const sheets = [
    ...new Set([...Object.values(css).flatMap((files) => files.map((f) => `/${f}`)), ...film.css]),
  ]
    .filter((href) => !shellHtml.includes(`href="${href}"`))
    .map((href) => `<link rel="stylesheet" crossorigin href="${href}">`)
    .join("");
  const withFilm = found
    ? shellHtml.replace(found[0], () => map + preload)
    : shellHtml.replace(/<head>/i, (head) => head + map + preload);
  return withFilm.replace(/<\/head>/i, (end) => sheets + end);
};

export const writeShellState = (outDir, state) => {
  const file = join(outDir, SHELL_STATE);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state));
  renameSync(tmp, file);
};

export const readShellState = (outDir) => {
  try {
    const state = JSON.parse(readFileSync(join(outDir, SHELL_STATE), "utf8"));
    return typeof state?.shellHtml === "string" &&
      state.shared &&
      typeof state.shared === "object" &&
      state.exports &&
      typeof state.exports === "object" &&
      state.css &&
      typeof state.css === "object" &&
      Array.isArray(state.filmWants) &&
      Array.isArray(state.files) &&
      Array.isArray(state.boundary)
      ? state
      : null;
  } catch {
    return null;
  }
};
