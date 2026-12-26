import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { HdriSun } from "../../packages/film-stage/src/hdri-sun";
import type { ClipFacts } from "../../packages/real-actor/src/clip-facts";
import { LOCAL } from "../vault.mjs";
import { writeAtomic } from "./atomic";

type ShelfEntry = {
  id: string;
  facts?: ClipFacts;
  sun?: HdriSun;
  name: string;
  type: "model" | "hdri" | "texture" | "motion";
  inplace?: boolean;
  res?: string;
  categories: string[];
  tags: string[];
  size?: string;
  polycount?: number;
  license: string;
  licenseUrl?: string;
  author?: string;
  url: string;
  files: string[];
  MB: number;
};

const sunTag = (sun?: HdriSun) =>
  sun &&
  (sun.hard
    ? `hard sun at azimuth ${sun.azimuth.toFixed(0)}, elevation ${sun.elevation.toFixed(0)}`
    : "soft light");

const entryKey = (e: ShelfEntry) => `${e.id}${e.inplace ? "#in-place" : ""}`;

export const MODELS = {
  "Snowflake/snowflake-arctic-embed-m-v1.5": {
    query: "Represent this sentence for searching relevant passages: ",
    pooling: "cls",
    floor: 0.25,
    perSecond: 30,
    MB: 110,
  },
  "Xenova/bge-small-en-v1.5": {
    query: "Represent this sentence for searching relevant passages: ",
    pooling: "cls",
    floor: 0.55,
    perSecond: 60,
    MB: 35,
  },
} as const;
export type MeaningModel = keyof typeof MODELS;
export const MEANING_MODEL: MeaningModel = "Snowflake/snowflake-arctic-embed-m-v1.5";
export const MEANING_DIR = join(LOCAL, "cache", "shelf-meaning");
const MODEL_CACHE = join(LOCAL, "cache", "models");
const BATCH = 64;
const SAVE_EVERY = 8;

const POSTURE = { stand: "standing", low: "sitting or crouching", lying: "lying down" };
const motionWords = (f?: ClipFacts) =>
  !f
    ? ""
    : [
        f.pose ? "a held pose" : f.loops ? "a looping motion" : "a motion played once",
        f.moves === "in place" ? "in place" : `travelling ${f.moves}`,
        f.from === f.to ? POSTURE[f.from] : `from ${POSTURE[f.from]} to ${POSTURE[f.to]}`,
        f.turn ? "turning" : "",
      ]
        .filter(Boolean)
        .join(", ");

export const meaningText = (e: ShelfEntry) =>
  e.type === "motion"
    ? `${e.name}. Character animation: ${motionWords(e.facts)}.`
    : [
        e.name,
        e.type === "hdri" ? "sky and lighting" : e.type,
        ...e.categories,
        ...e.tags,
        sunTag(e.sun),
      ]
        .filter(Boolean)
        .join(", ");

type Embed = (texts: string[]) => Promise<Float32Array[]>;
const embedder = async (model: MeaningModel): Promise<Embed> => {
  const { env, pipeline } = await import("@huggingface/transformers");
  env.cacheDir = MODEL_CACHE;
  const extract = await pipeline("feature-extraction", model, { dtype: "q8", device: "cpu" });
  return async (texts) => {
    const out = await extract(texts, { pooling: MODELS[model].pooling, normalize: true });
    const [n, dims] = out.dims as [number, number];
    const data = out.data as Float32Array;
    return Array.from({ length: n }, (_, i) => data.slice(i * dims, (i + 1) * dims));
  };
};

type Stored = { model: string; rows: Record<string, { hash: string; vector: string }> };
const hashOf = (model: string, text: string) =>
  createHash("sha1").update(`${model}\n${text}`).digest("hex");
const toBase64 = (v: Float32Array) =>
  Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64");
const fromBase64 = (s: string) =>
  new Float32Array(Uint8Array.from(Buffer.from(s, "base64")).buffer);

export type Meaning = { scores: (query: string) => Promise<Float32Array> };

export async function openMeaning(
  entries: readonly ShelfEntry[],
  {
    model = MEANING_MODEL,
    dir = MEANING_DIR,
    log = (line: string) => console.error(line),
  }: { model?: MeaningModel; dir?: string; log?: (line: string) => void } = {},
): Promise<Meaning> {
  const file = join(dir, `${model.replaceAll("/", "__")}.json`);
  const stored: Stored = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : { model, rows: {} };
  if (!existsSync(join(MODEL_CACHE, model)))
    log(
      `meaning search: downloading ${model} (about ${MODELS[model].MB} MB) once into ${MODEL_CACHE}`,
    );
  const embed = await embedder(model);
  const wanted = entries.map((e) => {
    const text = meaningText(e);
    return { key: entryKey(e), text, hash: hashOf(model, text) };
  });
  const missing = wanted.filter((w) => stored.rows[w.key]?.hash !== w.hash);
  const keep = new Set(wanted.map((w) => w.key));
  const save = () => {
    const rows = Object.fromEntries(Object.entries(stored.rows).filter(([k]) => keep.has(k)));
    mkdirSync(dirname(file), { recursive: true });
    writeAtomic(file, JSON.stringify({ model, rows }));
  };
  if (missing.length > 50)
    log(
      `meaning index: embedding ${missing.length} shelf entries once (about ${Math.ceil(missing.length / MODELS[model].perSecond)} s, progress is saved)`,
    );
  for (let i = 0; i < missing.length; i += BATCH) {
    const batch = missing.slice(i, i + BATCH);
    const vectors = await embed(batch.map((w) => w.text));
    batch.forEach((w, j) => (stored.rows[w.key] = { hash: w.hash, vector: toBase64(vectors[j]!) }));
    if ((i / BATCH) % SAVE_EVERY === SAVE_EVERY - 1) save();
  }
  if (missing.length || Object.keys(stored.rows).some((k) => !keep.has(k))) save();
  const vectors = wanted.map((w) => fromBase64(stored.rows[w.key]!.vector));
  return {
    scores: async (query) => {
      const [q] = await embed([`${MODELS[model].query}${query}`]);
      return Float32Array.from(vectors, (v) => v.reduce((s, x, i) => s + x * q![i]!, 0));
    },
  };
}
