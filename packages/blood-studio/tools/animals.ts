import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, relative } from "node:path";

import { ACTORS } from "../viewer/src/kinds/actor-casts.ts";

type Origin = "downloaded" | "edited" | "home-made";

export type Animal = {
  uid: string;
  kind: "animal";
  path: string;
  title: string;
  about?: string;
  origin: Origin;
  author?: string;
  url?: string;
  license?: string;
  import_path?: string;
  file?: string;
  files?: string[];
  films: string[];
  facts?: { key: string; value: string }[];
  preview: { model?: string; loader?: string };
};

export type Problem = { source: string; severity: "warning"; message: string; path: string };

const NODES: Record<Origin, string> = {
  downloaded: "Animals/From source",
  edited: "Animals/Edited from source",
  "home-made": "Animals/Home-made",
};
const MODEL = /\.(glb|gltf|fbx)$/i;
const SOURCE_CODE = /(?<!\.d|\.test)\.tsx?$/;
const SKIPPED_FOLDERS = new Set(["node_modules", "renders", "dist", "test", "tests"]);
const NEVER_ANIMALS = new Set(["cast", "motion", "food"]);
const ANIMAL_WORDS = new Set(
  (
    "antelope ant bear bee bird boar buffalo bunny butterfly camel cat cheetah chicken cougar cow crab " +
    "croc crocodile crow deer dog doe dolphin donkey duck eagle egret elephant elk fish fox frog giraffe " +
    "goat goose gorilla hen hippo horse hyena insect kitten kudu lamb leopard lion lizard monkey moose " +
    "octopus owl parrot penguin pig puppy rabbit rat reindeer rhino rooster shark sheep snake spider " +
    "squirrel stag swarm tiger turtle wasp whale wolf zebra"
  ).split(" "),
);
const NOT_ALIVE = /\b(statue|toy|mascot|figurine|sculpture|costume|painting|poster|roast(ed)?|fried|nugget|hot.?dog)\b/i;
const GROUP_WORDS = new Set(["flock", "school", "herd", "colony"]);

const slashed = (path: string) => path.replaceAll("\\", "/");

const words = (text: string) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());

const isAnimalWord = (word: string) =>
  ANIMAL_WORDS.has(word) || (word.endsWith("s") && ANIMAL_WORDS.has(word.slice(0, -1)));

const namesAnimal = (text: string) =>
  !NOT_ALIVE.test(text.replace(/[_-]+/g, " ")) &&
  words(text.replace(/(?<![A-Za-z])[A-Z]{2,}\d+/g, " ")).some(isAnimalWord);

const makesAnimal = (factory: string) => {
  const named = words(factory);
  if (GROUP_WORDS.has(named.at(-1)!)) named.pop();
  return isAnimalWord(named.at(-1)!);
};

const titleOf = (name: string) => {
  const text = words(name.replace(MODEL, "")).join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const dirsIn = (dir: string) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
    : [];

function walk(dir: string, seen: string[]): string[] {
  if (!existsSync(dir)) return [];
  seen.push(dir);
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isFile()) return [path];
    if (!entry.isDirectory() || entry.name.startsWith(".") || SKIPPED_FOLDERS.has(entry.name)) return [];
    return walk(path, seen);
  });
}

type Entry = {
  film: string;
  ledger: string;
  key: string;
  model: string | undefined;
  meta: { title?: string; url?: string; author?: string; license?: string; kind?: string; origin?: string };
};

export async function collectAnimals(root: string) {
  const top = slashed(root);
  const records: Animal[] = [];
  const problems: Problem[] = [];
  const inputs: string[] = [`${top}/packages`, `${top}/films`];
  const warn = (message: string, path: string) =>
    problems.push({ source: "export-animals", severity: "warning", message, path });

  const films = dirsIn(`${top}/films`);
  const packages = dirsIn(`${top}/packages`);

  const ledgerEntries: Entry[] = [];
  const unrecorded = new Set<string>();
  const assetRoots = [
    ...films.map((film) => ({ film, dir: `${top}/films/${film}/assets/public` })),
    ...packages.map((pkg) => ({ film: "", dir: `${top}/packages/${pkg}/assets` })),
  ];
  for (const { film, dir } of assetRoots) {
    if (film) inputs.push(`${top}/films/${film}`);
    const folders: string[] = [];
    const files = walk(dir, folders);
    inputs.push(...folders);
    const models = new Map<string, string | undefined>(folders.map((folder) => [folder, undefined]));
    for (const file of files.toSorted()) {
      const model = MODEL.test(file) ? file : undefined;
      models.set(file, model);
      if (model && !models.get(dirname(file))) models.set(dirname(file), model);
    }
    const recorded = new Set<string>();
    for (const ledger of files.filter((file) => basename(file) === "SOURCES.json")) {
      inputs.push(ledger);
      let rows: Record<string, Entry["meta"]>;
      try {
        rows = JSON.parse(readFileSync(ledger, "utf8").replace(/^\uFEFF/, ""));
      } catch {
        warn("this ledger does not parse, so the animals in it are not listed", ledger);
        continue;
      }
      for (const [key, meta] of Object.entries(rows)) {
        const path = `${dirname(ledger)}/${key}`;
        if (!meta || typeof meta !== "object" || !models.has(path)) continue;
        recorded.add(path);
        ledgerEntries.push({ film, ledger, key, model: models.get(path), meta });
      }
    }
    for (const file of files.filter((file) => film && MODEL.test(file))) {
      const below = slashed(relative(dir, file)).split("/");
      if (below.some((part) => NEVER_ANIMALS.has(part))) continue;
      if (below.some((_, i) => recorded.has(`${dir}/${below.slice(0, i + 1).join("/")}`))) continue;
      const name = basename(file);
      if (!namesAnimal(name) || unrecorded.has(name)) continue;
      unrecorded.add(name);
      warn(`${name} looks like an animal and no SOURCES.json beside it records it: add an entry with "kind": "animal"`, file);
    }
  }

  const identity = (entry: Entry) => entry.meta.url || slashed(relative(top, `${dirname(entry.ledger)}/${entry.key}`));
  const copies = Map.groupBy(ledgerEntries.filter((entry) => entry.model), identity);
  const filmsOf = (entries: Entry[]) => [...new Set(entries.map((entry) => entry.film).filter(Boolean))].sort();

  const filmCode = new Map<string, string>();
  const codeOf = (film: string) => {
    if (!filmCode.has(film))
      filmCode.set(
        film,
        walk(`${top}/films/${film}/src`, [])
          .filter((path) => SOURCE_CODE.test(path))
          .map((path) => readFileSync(path, "utf8"))
          .join("\n"),
      );
    return filmCode.get(film)!;
  };

  const castsOf = (raw: Animal, source: string): Animal[] => {
    const { model } = raw.preview;
    const casts = model ? ACTORS.filter((actor) => actor.source === source) : [];
    if (!model || casts.length === 0) return [raw];
    const assets = model.slice(0, model.lastIndexOf("/models/") + 1);
    return casts.map((actor) => ({
      ...raw,
      uid: `animal:${actor.id}`,
      title: actor.title,
      about: actor.about,
      import_path: actor.importPath,
      files: actor.files?.map((file) => `${assets}${file}`),
      films: films.filter((film) => actor.usedIn.test(codeOf(film))),
      preview: { model, loader: "actor" },
    }));
  };

  const inTables: string[] = [];
  const tagged = new Set<string>();
  const seenEntries = new Set<object>();
  for (const [group, names] of [["packages", packages], ["films", films]] as const) {
    for (const name of names) {
      const src = `${top}/${group}/${name}/src`;
      for (const file of walk(src, inputs).filter((path) => SOURCE_CODE.test(path))) {
        inputs.push(file);
        const code = readFileSync(file, "utf8");
        const shown = slashed(relative(top, file));
        const isTable = group === "packages" && /\bkind:\s*["']animal["']/.test(code);
        const declared = new Set<string>();

        const table = /\bconst ANIMALS = \{([^}]*)\}/.exec(code)?.[1] ?? "";
        for (const [, factory, title] of table.matchAll(/([A-Za-z_$][\w$]*):\s*(?:"([^"]*)"|null)/g)) {
          declared.add(factory!);
          const uid = `animal:${shown}#${factory}`;
          if (title === undefined || tagged.has(uid)) continue;
          tagged.add(uid);
          const module = slashed(relative(src, file)).replace(/\.tsx?$/, "");
          records.push({
            uid,
            kind: "animal",
            path: NODES["home-made"],
            title,
            origin: "home-made",
            import_path: group === "packages" ? `${name}/${module} ${factory}` : `${shown} ${factory}`,
            file,
            films: group === "films" ? [name] : [],
            preview: { loader: group === "packages" ? "prop" : "code" },
          });
        }

        if (!isTable && !/\bloadMob\b/.test(code)) {
          for (const found of code.matchAll(/^\s*(?:export\s+)?(?:async\s+)?(?:function\*?|const|class)\s+((?:build|make|create|spawn)[A-Z]\w*)/gm)) {
            const factory = found[1]!;
            if (declared.has(factory) || !makesAnimal(factory)) continue;
            warn(`${factory} looks like an animal: add \`export const ANIMALS = { ${factory}: "<Title>" }\` to its file, or null instead of a title`, file);
          }
        }

        if (!isTable) continue;
        let exported: Record<string, unknown>;
        try {
          exported = await import(file);
        } catch (error) {
          warn(`this module declares animals but does not load: ${error instanceof Error ? error.message : error}`, file);
          continue;
        }
        const module = slashed(relative(src, file)).replace(/\.tsx?$/, "");
        for (const [table, value] of Object.entries(exported)) {
          if (!value || typeof value !== "object") continue;
          for (const [key, row] of Object.entries(value as Record<string, any>)) {
            if (row?.kind !== "animal" || seenEntries.has(row)) continue;
            seenEntries.add(row);
            const id: string = row.id ?? key;
            const origin: Origin = row.origin ?? "downloaded";
            const source: string = row.url ?? row.source?.split(" ")[1] ?? "";
            if (source) inTables.push(source);
            const used = source
              ? [...copies.values()].flat().filter((entry) => entry.meta.url?.includes(source))
              : [];
            const kept = row.path
              ? films.map((film) => `${top}/films/${film}/assets/public/${row.path.replace(/^\//, "")}`).find(existsSync)
              : undefined;
            const model = used[0]?.model ?? kept;
            const raw: Animal = {
              uid: `animal:${id}`,
              kind: "animal",
              path: NODES[origin],
              title: row.title ?? titleOf(id),
              origin,
              author: row.author,
              url: row.url,
              license: row.license,
              import_path: `${name}/${module} ${table}.${key}`,
              file: model,
              films: filmsOf(used),
              facts: row.source ? [{ key: "source", value: row.source }] : [],
              preview: model ? { model, loader: "gltf" } : {},
            };
            records.push(...castsOf(raw, id));
          }
        }
      }
    }
  }

  for (const [id, entries] of copies) {
    const declared = entries.find((entry) => entry.meta.kind === "animal");
    if (declared) {
      const origin = (declared.meta.origin ?? "downloaded") as Origin;
      if (!NODES[origin]) {
        warn(`${declared.key}: "origin" is ${Object.keys(NODES).join(", ")}, not ${origin}`, declared.ledger);
        continue;
      }
      const raw: Animal = {
        uid: `animal:${id}`,
        kind: "animal",
        path: NODES[origin],
        title: declared.meta.title ?? titleOf(declared.key),
        origin,
        author: declared.meta.author,
        url: declared.meta.url,
        license: declared.meta.license,
        file: declared.model,
        films: filmsOf(entries),
        preview: { model: declared.model, loader: "gltf" },
      };
      records.push(...castsOf(raw, id));
      continue;
    }
    if (entries.some((entry) => entry.meta.kind || inTables.some((source) => entry.meta.url?.includes(source)))) continue;
    const suspect = entries.find((entry) => {
      const below = slashed(relative(top, entry.model!)).split("/");
      return !below.some((part) => NEVER_ANIMALS.has(part)) && namesAnimal(`${entry.key} ${entry.meta.title ?? ""}`);
    });
    if (suspect)
      warn(
        `${suspect.key} looks like an animal: add "kind": "animal" (and "origin": "edited" if reshaped) to its entry, or "kind": "prop"`,
        suspect.ledger,
      );
  }

  return { records, problems, inputs };
}
