import { Database } from "bun:sqlite";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ROOT } from "../../../scripts/vault.mjs";
import { collectAnimals } from "./animals.ts";
import { STAGE_PARTS } from "./stage-parts.ts";
import { presetTables } from "./presets.ts";

type Item = {
  uid: string;
  kind: string;
  path: string;
  title: string;
  about?: string;
  tags?: string[];
  aliases?: string[];
  origin?: "downloaded" | "edited" | "home-made";
  author?: string;
  url?: string;
  license?: string;
  cli?: string;
  import_path?: string;
  file?: string;
  files?: string[];
  films?: string[];
  facts?: { key: string; value: string }[];
  preview?: { thumb?: string; audio?: string; video?: string; model?: string; loader?: string };
  star?: string;
};

type Out = {
  records: Item[];
  inputs: string[];
  problems: { source: string; severity: "error" | "warning"; message: string; path: string }[];
  roots?: { repo: string; local: string; external: string };
};

const slashed = (path: string) => path.replaceAll("\\", "/");
const repoPath = (...parts: string[]) => slashed(join(ROOT, ...parts));
const words = (slug: string) => {
  const text = slug.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
};
const facts = (pairs: Record<string, unknown>) =>
  Object.entries(pairs)
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]) => ({ key, value: String(value) }));

const folders = (dir: string): string[] => [
  slashed(dir),
  ...(existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : [])
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => folders(join(dir, entry.name))),
];
const filesIn = (dir: string, name: RegExp) =>
  (existsSync(dir) ? readdirSync(dir) : []).filter((file) => name.test(file)).map((file) => slashed(join(dir, file)));

async function sky(out: Out) {
  const { SKY_PRESETS, SKY_PRESET_IDS } = await import("../../camera-lab/src/engine/skyRig.ts");
  for (const id of SKY_PRESET_IDS) {
    const preset = SKY_PRESETS[id];
    out.records.push({
      uid: `camera-sky:${id}`,
      kind: "sky",
      path: "Camera/Sky",
      title: preset.label,
      origin: "home-made",
      import_path: `camera-lab/src/engine/skyRig SKY_PRESETS.${id}`,
      facts: facts({ "sun elevation": preset.sunElevation, "sun azimuth": preset.sunAzimuth, exposure: preset.exposure }),
      preview: { loader: "sky" },
    });
  }
}

async function characters(out: Out) {
  const { CHARACTER_PRESETS } = await import("../../real-actor/src/characters.ts");
  const casts = filesIn(repoPath("films"), /./).map((film) => `${film}/assets/public/cast`);
  out.inputs.push(repoPath("films"), ...casts);
  const castingFilms = (name: string) =>
    readdirSync(repoPath("films")).filter((film) => {
      const src = repoPath("films", film, "src");
      return (
        existsSync(src) &&
        readdirSync(src, { recursive: true, encoding: "utf8" }).some(
          (file) => file.endsWith(".ts") && new RegExp(`castHuman\\([^)]*\\b${name}\\b`).test(readFileSync(join(src, file), "utf8")),
        )
      );
    });
  for (const [name, spec] of Object.entries(CHARACTER_PRESETS)) {
    const found = (id: string) => casts.map((cast) => `${cast}/${id}.glb`).find((file) => existsSync(file));
    const body = found(spec.body);
    const head = spec.head ? found(spec.head) : undefined;
    const missing = [spec.body, spec.head].filter((id) => id && !found(id));
    out.records.push({
      uid: `character:${name}`,
      kind: "avatar",
      path: "People/Character presets",
      title: words(name.toLowerCase()),
      about: `${spec.body}${spec.head ? ` with the head of ${spec.head}` : ""}, repainted clothes, grown hair and film skin`,
      origin: "home-made",
      author: "Microsoft Rocketbox (dressed by real-actor)",
      license: "MIT",
      cli: missing[0] && `bun run real-cast rocketbox:${missing[0]} --film films/<film>`,
      import_path: `real-actor/characters castHuman(name, CHARACTER_PRESETS.${name})`,
      file: body,
      files: head && [head],
      films: castingFilms(name),
      facts: facts({ body: spec.body, head: spec.head }),
      preview: missing.length === 0 ? { model: body, loader: "character" } : { loader: "character" },
    });
  }
  out.records.push({
    uid: "look:mannequin",
    kind: "mannequin",
    path: "People/Avatars",
    title: "Mannequin",
    about: "Any person as a faceless clay figure",
    origin: "home-made",
    import_path: "real-actor/perform castPerson(url, { mannequin: true })",
    preview: { loader: "character" },
  });
}

async function wardrobe(out: Out) {
  const { findMpfbDataDir, scanMpfbAssets, MPFB_KINDS } = await import("../../../scripts/real-cast/browse.ts");
  const dir = findMpfbDataDir();
  if (!dir) {
    out.problems.push({
      source: "export-wardrobe",
      severity: "warning",
      message: "no MPFB data folder found; set MPFB_DATA or run bun run setup:real",
      path: "",
    });
    return;
  }
  out.inputs.push(slashed(dir), ...MPFB_KINDS.map((kind) => slashed(join(dir, kind))));
  for (const asset of scanMpfbAssets(dir).filter((a) => a.ok)) {
    out.records.push({
      uid: `wardrobe:${asset.kind}/${asset.name}`,
      kind: "wardrobe",
      path: `People/Wardrobe/${words(asset.kind)}`,
      title: words(asset.name),
      tags: asset.tags,
      aliases: [asset.name],
      origin: "downloaded",
      author: asset.author,
      license: asset.license!,
      cli: `bun run real-cast assets ${asset.name}`,
      preview: asset.thumb ? { thumb: slashed(asset.thumb) } : {},
    });
  }
}

async function faceAndHands(out: Out) {
  const { EXPRESSION_PRESET_IDS, ARKIT_EXPRESSIONS } = await import("../../real-actor/src/expressions.ts");
  const { HAND_POSES } = await import("../../real-actor/src/fortnite-dances/hands.ts");
  for (const id of EXPRESSION_PRESET_IDS) {
    out.records.push({
      uid: `expression:${id}`,
      kind: "face",
      path: "People/Face expressions",
      title: words(id),
      origin: "home-made",
      import_path: `real-actor/expressions "${id}"`,
      facts: facts({ "ARKit shapes": Object.keys(ARKIT_EXPRESSIONS[id]).join(", ") }),
      preview: { loader: "expression" },
    });
  }
  for (const [name, pose] of Object.entries(HAND_POSES)) {
    out.records.push({
      uid: `hand:${name}`,
      kind: "hand",
      path: "People/Hands",
      title: words(name.toLowerCase()),
      origin: "home-made",
      import_path: `real-actor/fortnite-dances/hands HAND_POSES.${name}`,
      facts: facts(pose),
      preview: { loader: "hand" },
    });
  }
}

async function beats(out: Out) {
  const { listActingBeats } = await import("../../real-actor/src/beats/index.ts");
  for (const beat of listActingBeats()) {
    out.records.push({
      uid: `beat/${beat.id}`,
      star: `beat:beat/${beat.id}`,
      kind: "beat",
      path: "Motion/Acting beats",
      title: beat.title,
      about: beat.description,
      tags: [...beat.tags],
      aliases: [...beat.aliases],
      origin: "home-made",
      cli: `bun run find --show beat/${beat.id}`,
      import_path: "real-actor/beats",
      facts: facts({ category: beat.category, mood: beat.mood, cast: beat.defaultCast }),
      preview: { loader: "beat" },
    });
  }
}

async function animals(out: Out) {
  const found = await collectAnimals(ROOT);
  out.records.push(...found.records);
  out.problems.push(...found.problems);
  out.inputs.push(...found.inputs);
}

async function filmProps(out: Out) {
  const { filmPropsEntries } = await import("../../../scripts/find.ts");
  const { ASSET_BY_ID } = await import("../../camera-lab/src/assets/catalog.ts");
  for (const dir of folders(repoPath("packages/film-props/src"))) out.inputs.push(dir, ...filesIn(dir, /\.ts$/));
  for (const entry of filmPropsEntries()) {
    const data = entry.data as { subpath: string; factory: string };
    out.records.push({
      uid: entry.id,
      kind: "prop",
      path: `Assets/Props/Film props/${words(entry.cat)}`,
      title: entry.title,
      about: entry.about,
      origin: "home-made",
      license: "MIT",
      cli: `bun run find --show ${entry.id}`,
      import_path: `film-props/${data.subpath} ${data.factory}`,
      preview: { loader: ASSET_BY_ID[entry.id.slice("film-props:".length)] ? "film-prop" : "prop" },
    });
  }
}

async function takes(out: Out) {
  const playground = repoPath("voice/playground");
  const archive = `${playground}/archive.sqlite`;
  out.inputs.push(archive, `${archive}-wal`);
  if (!existsSync(archive)) return;
  type Take = {
    id: string;
    title?: string;
    text?: string;
    voiceName?: string;
    modelId?: string;
    provider?: string;
    durationSeconds?: number;
    audioFile?: string;
    tags?: string[];
  };
  const db = new Database(archive, { readonly: true });
  const row = db.query("select data from collections where name = 'items'").get() as { data: string } | null;
  db.close();
  for (const take of row ? (JSON.parse(row.data) as Take[]) : []) {
    const audio = take.audioFile ? `${playground}/audio/${take.audioFile}` : "";
    out.records.push({
      uid: `take:${take.id}`,
      kind: "take",
      path: "Voices/Takes",
      title: take.title || take.text || take.id,
      about: take.text,
      tags: take.tags,
      file: audio,
      facts: facts({ voice: take.voiceName, model: take.modelId, provider: take.provider, seconds: take.durationSeconds }),
      preview: audio && existsSync(audio) ? { audio } : {},
    });
  }
}

async function scripts(out: Out) {
  const file = repoPath("packages/script-desk/.data/scripts.sqlite");
  out.inputs.push(file, `${file}-wal`);
  if (!existsSync(file)) return;
  const db = new Database(file, { readonly: true });
  const rows = db.query("select id, title, updatedAt, content from scripts order by updatedAt desc").all() as {
    id: string;
    title: string;
    updatedAt: string;
    content: string;
  }[];
  db.close();
  for (const row of rows) {
    const beats = (JSON.parse(row.content) as { beats?: { text?: string }[] }).beats ?? [];
    out.records.push({
      uid: `script:${row.id}`,
      kind: "script",
      path: "Scripts",
      title: row.title || row.id,
      about: beats.map((beat) => beat.text ?? "").join(" ").slice(0, 300),
      cli: `bun packages/script-desk/cli.ts read ${row.id}`,
      facts: facts({ beats: beats.length, updated: row.updatedAt }),
      preview: { loader: "script" },
    });
  }
}

const LOOK_GROUPS: [prefix: string, group: string][] = [
  ["transition", "Transitions"],
  ["anim", "Animations"],
  ["text", "Text"],
  ["shape", "Shapes"],
  ["font", "Fonts"],
  ["adjust", "Adjustments"],
  ["look", "Looks"],
  ["lens", "Lenses"],
  ["shake", "Camera shake"],
  ["velocity", "Velocity"],
  ["ease", "Eases"],
];

async function looks(out: Out) {
  const { presetEntries, starOf } = await import("../../../scripts/find.ts");
  for (const entry of presetEntries()) {
    const uid = starOf(entry).id;
    const group = LOOK_GROUPS.find(([prefix]) => entry.kind.startsWith(prefix))?.[1] ?? words(entry.kind);
    const isFace = entry.kind === "face";
    out.records.push({
      uid,
      kind: entry.kind,
      path: isFace ? "Minecraft legacy/Toon faces" : `Look & FX/${group}`,
      title: entry.title || words(entry.id),
      about: entry.about,
      tags: entry.cat ? [entry.cat] : [],
      origin: "home-made",
      cli: `bun run find --show ${entry.id} --kind ${entry.kind}`,
      import_path: entry.src,
      preview: { loader: isFace ? "toon-face" : "preset" },
    });
  }
}

async function filmStage(out: Out) {
  const found = readFileSync(repoPath("scripts/find.ts"), "utf8").matchAll(
    /import \{([^}]*)\} from "\.\.\/packages\/film-stage\//g,
  );
  const skip = new Set([...found].flatMap((match) => match[1]!.split(",").map((name) => name.trim())));
  const { rows, inputs } = await presetTables(repoPath("packages/film-stage/src"), skip);
  out.inputs.push(repoPath("scripts/find.ts"), ...inputs);
  for (const row of rows) {
    const [module, table] = row.from.split(" ");
    out.records.push({
      uid: row.uid,
      kind: row.kind,
      path: `Look & FX/${row.group}`,
      title: row.title,
      about: row.about,
      origin: "home-made",
      import_path: `film-stage/${module} ${table} "${row.uid.slice(row.kind.length + 1)}"`,
      preview: { loader: "preset" },
    });
  }
  for (const { module, factory, group, title, about } of STAGE_PARTS) {
    out.inputs.push(repoPath(`packages/film-stage/src/${module}.ts`));
    out.records.push({
      uid: `film-stage:${module}#${factory}`,
      kind: "prop",
      path: `Assets/Props/Film stage/${group}`,
      title,
      about,
      origin: "home-made",
      license: "MIT",
      import_path: `film-stage/${module} ${factory}`,
      preview: { loader: "prop" },
    });
  }
}

async function minecraft(out: Out) {
  const { objectEntries, foldObjectEntries } = await import("../../../scripts/find.ts");
  const { LOCAL, vaultPath } = await import("../../../scripts/vault.mjs");
  const named = process.env.MC_VAULT_ROOT?.trim();
  const vault = slashed(named ? vaultPath(named) : LOCAL);
  const blockstates = repoPath("packages/mc-assets/pack/assets/gohans/blockstates");
  out.inputs.push(
    repoPath("vault.json"),
    blockstates,
    ...filesIn(blockstates, /\.json$/),
    `${vault}/jar/client_assets.zip`,
    `${vault}/packs_index.json`,
    `${vault}/packs`,
    ...filesIn(`${vault}/packs`, /\.(jar|zip)$/i),
    `${vault}/mcasset`,
    ...filesIn(`${vault}/mcasset`, /./).flatMap((version) => folders(`${version}/entity-models/minecraft`)),
    ...folders(`${vault}/props`),
  );
  const groups: Record<string, string> = { block: "Blocks", item: "Items", mob: "Mobs", prop: "Props" };
  const own = (await objectEntries({ quiet: true })).filter(
    (entry) => entry.src !== "film-props" && entry.src !== "film-worlds" && entry.data?.renderable !== false,
  );
  for (const entry of foldObjectEntries(own)) {
    const variants = (entry.data?.variants ?? []) as { id: string }[];
    out.records.push({
      uid: entry.id,
      kind: entry.kind,
      path: `Minecraft legacy/${groups[entry.kind] ?? words(entry.kind)}`,
      title: entry.title || words(entry.id),
      about: entry.about,
      aliases: variants.map((v) => v.id).filter((id) => id !== entry.id),
      cli: `bun run find --show ${entry.id}`,
      preview: { loader: "minecraft" },
    });
  }
}

async function paths(out: Out) {
  const { LOCAL, EXTERNAL } = await import("../../../scripts/vault.mjs");
  out.roots = { repo: slashed(ROOT), local: slashed(LOCAL), external: slashed(EXTERNAL) };
  out.inputs.push(repoPath("vault.json"), repoPath(".env.local"), repoPath("scripts/vault.mjs"));
}

const REGISTRIES: Record<string, (out: Out) => Promise<void>> = {
  paths,
  sky,
  characters,
  wardrobe,
  "face-and-hands": faceAndHands,
  beats,
  animals,
  "film-props": filmProps,
  takes,
  scripts,
  looks,
  "film-stage": filmStage,
  minecraft,
};

function loadedSources(): string[] {
  const root = slashed(resolve(ROOT));
  return Object.keys(require.cache)
    .map(slashed)
    .filter((path) => path.startsWith(`${root}/`) && !path.includes("/node_modules/"));
}

const [name, target] = process.argv.slice(2);
const registry = name ? REGISTRIES[name] : undefined;
if (!registry || !target) {
  console.error(`usage: bun export.ts <${Object.keys(REGISTRIES).join("|")}> <outfile>`);
  process.exit(2);
}
const out: Out = { records: [], inputs: [], problems: [] };
await registry(out);
out.inputs = [...new Set([...out.inputs, ...loadedSources()])];
writeFileSync(target, JSON.stringify(out));
process.exit(0);
