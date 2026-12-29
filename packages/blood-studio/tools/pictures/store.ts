import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import sharp from "sharp";

export const WIDTH = 360;
export const HEIGHT = 225;
export const BACKGROUND = "#1d1e22";

export type Item = {
  uid: string;
  kind: string;
  path: string;
  title: string;
  about?: string;
  file?: string;
  files?: string[];
  films?: string[];
  star?: string;
  cli?: string;
  import_path?: string;
  facts?: { key: string; value: string }[];
  preview?: { thumb?: string; audio?: string; video?: string; model?: string; loader?: string };
};

type Entry = { name: string; key: string };

export function picturesDir(): string {
  const chosen = process.env.BLOOD_STUDIO_PICTURES;
  if (chosen) return chosen;
  const local = process.env.LOCALAPPDATA;
  if (!local) throw new Error("no LOCALAPPDATA: set BLOOD_STUDIO_PICTURES to a folder for the pictures");
  return join(local, "blood-studio", "pictures");
}

export function readItems(catalog: string): Item[] {
  const items: Item[] = [];
  for (const name of readdirSync(catalog)) {
    if (!name.endsWith(".json") || name === "roots.json") continue;
    items.push(...(JSON.parse(readFileSync(join(catalog, name), "utf8")).records as Item[]));
  }
  return items;
}

export function stampOf(path: string): string {
  if (/^https?:/.test(path)) return path;
  const { mtimeMs, size } = statSync(path);
  return `${path}:${Math.round(mtimeMs)}:${size}`;
}

export class PictureStore {
  readonly dir: string;
  readonly #entries = new Map<string, Entry>();
  readonly #failed = new Map<string, string>();
  readonly failures: string;
  #pending: string[] = [];

  constructor(dir: string) {
    this.dir = dir;
    this.failures = join(dir, "failures.tsv");
    mkdirSync(dir, { recursive: true });
    if (existsSync(this.failures))
      for (const line of readFileSync(this.failures, "utf8").split("\n")) {
        const [uid, key] = line.split("\t");
        if (uid && key) this.#failed.set(uid, key);
      }
    const text = existsSync(this.#index) ? readFileSync(this.#index, "utf8") : "";
    for (const line of text.split("\n")) {
      const [uid, name, key] = line.split("\t");
      if (uid && name && key) this.#entries.set(uid, { name, key });
    }
  }

  get #index(): string {
    return join(this.dir, "index.tsv");
  }

  has(uid: string, key: string): boolean {
    return this.#entries.get(uid)?.key === key;
  }

  pictureOf(uid: string): string {
    const entry = this.#entries.get(uid);
    return entry && !this.#failed.has(uid) ? join(this.dir, `${entry.name}.webp`) : "";
  }

  failed(uid: string, key: string): boolean {
    return this.#failed.get(uid) === key;
  }

  fail(uid: string, key: string, reason: string): void {
    this.#failed.set(uid, key);
    appendFileSync(this.failures, `${uid}\t${key}\t${reason.replace(/\s+/g, " ").slice(0, 300)}\n`);
  }

  async put(uid: string, key: string, picture: sharp.Sharp, { lossless, large }: { lossless: boolean; large: boolean }): Promise<void> {
    const options: sharp.WebpOptions = lossless ? { lossless: true, effort: 3 } : { quality: 78, effort: 4 };
    const sized = (scale: number) =>
      picture.clone().resize(WIDTH * scale, HEIGHT * scale, { fit: "cover" }).flatten({ background: BACKGROUND }).webp(options).toBuffer();
    const bytes = await sized(1);
    const name = new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 20);
    this.#write(`${name}.webp`, bytes);
    if (large) this.#write(`${name}-2x.webp`, await sized(2));
    this.#entries.set(uid, { name, key });
    this.#pending.push(`${uid}\t${name}\t${key}\n`);
    if (this.#pending.length >= 200) this.flush();
  }

  #write(name: string, bytes: Buffer): void {
    const file = join(this.dir, name);
    if (existsSync(file)) return;
    writeFileSync(`${file}.${process.pid}`, bytes);
    renameSync(`${file}.${process.pid}`, file);
  }

  flush(): void {
    if (this.#pending.length === 0) return;
    appendFileSync(this.#index, this.#pending.join(""));
    this.#pending = [];
  }

  publish(): void {
    this.flush();
    const dir = `${this.dir}-index`;
    const file = join(dir, "index.tsv");
    const text = [...this.#entries].map(([uid, { name }]) => `${uid}\t${name}\n`).join("");
    if (existsSync(file) && readFileSync(file, "utf8") === text) return;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.tmp"), text);
    renameSync(join(dir, "index.tmp"), file);
  }

  compact(known: ReadonlySet<string>): void {
    this.flush();
    const lines = [...this.#entries].filter(([uid]) => known.has(uid)).map(([uid, { name, key }]) => `${uid}\t${name}\t${key}\n`);
    writeFileSync(`${this.#index}.next`, lines.join(""));
    renameSync(`${this.#index}.next`, this.#index);
  }
}
