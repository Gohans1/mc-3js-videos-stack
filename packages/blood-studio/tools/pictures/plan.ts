import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import type sharp from "sharp";

import { soundPicture } from "./sound";
import { requestFor } from "./stage/recipe";
import type { PictureRequest } from "./stage/request";
import type { PictureStage } from "./stage/stage";
import { collagePicture, remotePicture, stillPicture } from "./still";
import type { ViewerRecord } from "../../viewer/src/messages";
import { PART_SAMPLES } from "../../viewer/src/kinds/part-samples";
import { KINDS } from "../../viewer/src/registry";
import { type Item, stampOf } from "./store";
import { tileOf, tilePicture } from "./tile";

export type Lane = "disk" | "network" | "stage";

export type Job = {
  item: Item;
  key: string;
  lane: Lane;
  lossless: boolean;
  large: boolean;
  draw: () => Promise<sharp.Sharp>;
};

type Peaks = Record<string, { peaks: number[] }>;

const PICTURE = /\.(png|jpe?g|webp|gif|avif|svg)$/i;
const MAP_NAME = /[_-](nor|normal|nor_gl|normalgl|normaldx|rough|roughness|arm|orm|ao|disp|height|metal|metalness|opacity|alpha)([_.-]|$)/i;
const STUDY_PREVIEWS = "https://raw.githubusercontent.com/gokayfem/glsl-studies/main/previews";
const VERSION: Record<PictureRequest["recipe"], number> = { view: 1, minecraft: 2, mob: 2, "toon-face": 1, code: 3, preset: 4 };
const LOADER_VERSION: Readonly<Record<string, number>> = { gltf: 2, "world-part": 3 };

const BUILT = new Set(["prop", "film-prop", "world-part", "actor", "character", "code", "surface"]);

const keyOf = (recipe: string, input: string) => createHash("sha1").update(`${recipe}\n${input}`).digest("hex").slice(0, 16);

type Drawn = Omit<Job, "large">;

const lacksViewer = (item: Item) => item.kind !== "item" && item.kind !== "block" && !KINDS.some((kind) => kind.matches(item as ViewerRecord));

const thumbOf = ({ kind, file, preview }: Item): string => {
  if (preview?.thumb && existsSync(preview.thumb)) return preview.thumb;
  return kind === "film-asset" && file && PICTURE.test(file) && !MAP_NAME.test(basename(file)) && existsSync(file) ? file : "";
};

function packIds(file: string): string[] {
  const { assets = [], includes = [] } = JSON.parse(readFileSync(file, "utf8")) as { assets?: { id: string }[]; includes?: string[] };
  return [...assets.map(({ id }) => id), ...includes.flatMap((name) => packIds(join(dirname(file), `${name}.json`)))];
}

function hashOf(module: string): string {
  const inner = existsSync(module) ? readdirSync(module, { recursive: true, encoding: "utf8" }) : [];
  const files = existsSync(`${module}.ts`) ? [`${module}.ts`] : inner.filter((name) => /\.(ts|json)$/.test(name)).sort().map((name) => join(module, name));
  const hash = createHash("sha1");
  for (const file of files) hash.update(readFileSync(file));
  return hash.digest("hex");
}

export class Planner {
  readonly #byUid: ReadonlyMap<string, Item>;
  readonly #byFilm = new Map<string, Item[]>();
  readonly #peaks: Peaks;
  readonly #repo: string;
  readonly #sources = new Map<string, string>();
  readonly #stage: PictureStage;
  readonly #drawn: (uid: string) => string;

  constructor(items: readonly Item[], repo: string, stage: PictureStage, drawn: (uid: string) => string = () => "") {
    this.#drawn = drawn;
    this.#byUid = new Map(items.map((item) => [item.uid, item]));
    for (const item of items)
      for (const film of item.films ?? []) this.#byFilm.set(film, [...(this.#byFilm.get(film) ?? []), item]);
    this.#stage = stage;
    this.#repo = repo;
    this.#peaks = Object.assign(
      {},
      ...["vault/sound/PEAKS.json", "vault/mc-sound/PEAKS.json"]
        .map((path) => join(repo, path))
        .filter(existsSync)
        .map((path) => JSON.parse(readFileSync(path, "utf8")) as Peaks),
    );
  }

  plan(item: Item): Job {
    const drawn = this.#picture(item);
    return drawn ? { ...drawn, large: lacksViewer(item) } : this.tile(item);
  }

  tile(item: Item): Job {
    const tile = tileOf(item);
    return { item, key: keyOf("tile-5", `${tile.symbol} ${tile.words}`), lane: "disk", lossless: true, large: true, draw: () => tilePicture(tile) };
  }

  #picture(item: Item): Drawn | null {
    const starred = item.star && item.star !== item.uid ? this.#byUid.get(item.star) : undefined;
    const audio = item.preview?.audio || starred?.preview?.audio;
    if (item.preview?.thumb) return this.#still(item, item.preview.thumb);
    if (item.preview?.video) return this.#still(item, item.preview.video);
    if (item.preview?.loader === "shader" && item.file) return this.#study(item, item.file);
    const request = requestFor(item, this.#byUid);
    if (request) return this.#staged(item, request);
    if (item.file && PICTURE.test(item.file) && !MAP_NAME.test(basename(item.file))) return this.#still(item, item.file);
    if (audio) return this.#sound(item, audio);
    if (item.kind === "film" || item.kind === "pack") return this.#collage(item);
    if (item.file && (PICTURE.test(item.file) || (item.kind === "texture" && item.file.endsWith(".zip")))) return this.#still(item, item.file);
    return null;
  }

  #still(item: Item, source: string): Drawn | null {
    if (!existsSync(source)) return null;
    return { item, key: keyOf(/\.(png|webp)$/i.test(source) ? "still-2" : "still-1", stampOf(source)), lane: "disk", lossless: false, draw: () => stillPicture(source) };
  }

  #collage(item: Item): Drawn | null {
    const film = item.uid.slice(item.uid.indexOf(":") + 1);
    const members =
      item.kind === "film" ? (this.#byFilm.get(film) ?? []) : packIds(item.file!).flatMap((uid) => this.#byUid.get(uid) ?? []);
    const thumbs = [...new Set(members.map((member) => thumbOf(member) || this.#drawn(member.uid)).filter(Boolean))].slice(0, 4);
    if (thumbs.length < 4) return thumbs[0] ? this.#still(item, thumbs[0]) : null;
    return { item, key: keyOf("collage-1", thumbs.map(stampOf).join("\n")), lane: "disk", lossless: false, draw: () => collagePicture(thumbs) };
  }

  #study(item: Item, source: string): Drawn {
    const group = item.uid.slice("shader:".length).split("/")[0];
    const picture = `${group}/${basename(source, ".glsl")}.jpg`;
    const kept = this.#still(item, join(this.#repo, "vault/glsl-studies/previews", picture));
    if (kept) return kept;
    const url = `${STUDY_PREVIEWS}/${picture}`;
    return { item, key: keyOf("still-1", url), lane: "network", lossless: false, draw: () => remotePicture(url) };
  }

  #staged(item: Item, request: PictureRequest): Drawn | null {
    const model = item.preview?.model;
    if (model && !existsSync(model)) return null;
    const sample = PART_SAMPLES[item.import_path?.split(" ")[1] ?? ""];
    const made = BUILT.has(item.preview?.loader ?? "") ? `\n${this.#sourceOf(item)}\n${sample ?? ""}` : "";
    const redrawn = LOADER_VERSION[item.preview?.loader ?? ""];
    const key = keyOf(`${request.recipe}-${VERSION[request.recipe]}${redrawn ? `.${redrawn}` : ""}`, `${model ? stampOf(model) : item.uid}${made}`);
    return { item, key, lane: "stage", lossless: false, draw: () => this.#stage.draw(request) };
  }

  #sourceOf({ about, file, import_path }: Item): string {
    const [path = ""] = (import_path ?? "").split(" ");
    const [name = "", ...rest] = path.split("/");
    const module = join(this.#repo, "packages", name, "src", ...rest);
    const code = this.#sources.get(module) ?? hashOf(module);
    this.#sources.set(module, code);
    return [file && existsSync(file) ? stampOf(file) : "", about, code].join("\n");
  }

  #sound(item: Item, source: string): Drawn | null {
    const network = /^https?:/.test(source);
    if (!network && !existsSync(source)) return null;
    const peaks = this.#peaks[item.uid]?.peaks;
    return {
      item,
      key: keyOf("sound-1", stampOf(source)),
      lane: network ? "network" : "disk",
      lossless: true,
      draw: () => soundPicture(item.kind, source, peaks?.length ? peaks : undefined),
    };
  }
}
