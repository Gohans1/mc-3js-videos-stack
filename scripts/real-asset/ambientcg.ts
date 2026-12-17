import { closeSync, mkdirSync, openSync, rmSync, writeSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { promisify } from "node:util";

import { Unzip, UnzipInflate, UnzipPassThrough } from "fflate";

import { awaitZipClose, trackZipClose } from "../zip-close.mjs";
import { partPath, renameWithRetrySync } from "./ledger";

interface YauzlEntry {
  fileName: string;
  uncompressedSize: number;
  crc32: number;
}

interface YauzlZipFile {
  isOpen: boolean;
  on(event: "entry", cb: (entry: YauzlEntry) => void): void;
  on(event: "end", cb: () => void): void;
  on(event: "error", cb: (err: Error) => void): void;
  once(event: "close" | "error", cb: (...args: unknown[]) => void): void;
  off(event: "close" | "error", cb: (...args: unknown[]) => void): void;
  readEntry(): void;
  openReadStream(
    entry: YauzlEntry,
    cb: (
      err: Error | null,
      stream?: AsyncIterable<Uint8Array> & { destroy?: () => void },
    ) => void,
  ): void;
  close(): void;
}

interface YauzlModule {
  open(
    path: string,
    opts: { lazyEntries: boolean; autoClose?: boolean },
    cb: (err: Error | null, zip?: YauzlZipFile) => void,
  ): void;
}

const require = createRequire(import.meta.url);
const yauzl = require("yauzl") as YauzlModule;
const { crc32 } = require("node:zlib") as {
  crc32: (data: Uint8Array, value?: number) => number;
};

export const ACG = "https://ambientcg.com/api/v3/assets";
export const ACG_TYPES = "material,decal,atlas";
export const ACG_FIELDS =
  "downloads,title,tags,type,dimensions,maps,url,thumbnails,downloadStatistics";

export type AcgFile = {
  attributes: string;
  extension: string;
  url: string;
  size: number;
};
export type AcgAsset = {
  id: string;
  title: string;
  type: string;
  tags?: string[];
  maps?: string[];
  url: string;
  dimensions?: { width: number; height: number; depth: number };
  downloads?: AcgFile[];
  thumbnails?: Record<string, string>;
  downloadStatistics?: { total: number };
};

const RESOLUTIONS = ["1k", "2k", "4k", "8k"];
const THREE_MAPS = [
  "Color",
  "NormalGL",
  "Roughness",
  "AmbientOcclusion",
  "Metalness",
  "Opacity",
  "Displacement",
  "Emission",
];

export function acgDownload(offered: AcgFile[], want: string) {
  const idx = RESOLUTIONS.indexOf(want);
  const res = RESOLUTIONS.slice(0, idx < 0 ? RESOLUTIONS.length : idx + 1)
    .reverse()
    .find((r) => offered.some((f) => f.attributes === `${r.toUpperCase()}-JPG`));
  if (!res)
    throw new Error(
      `no ${want} or smaller JPG set on offer; it has ${offered.map((f) => f.attributes).join(", ")}`,
    );
  const file = offered.find((f) => f.attributes === `${res.toUpperCase()}-JPG`)!;
  return { ...file, res };
}

export function acgMaps(zip: Uint8Array, name: string) {
  const maps: Record<string, Uint8Array> = {};
  const entries: string[] = [];
  const unzipper = new Unzip((file) => {
    entries.push(file.name);
    const map = /_([A-Za-z]+)\.jpg$/.exec(file.name)?.[1];
    if (!map || !THREE_MAPS.includes(map)) return;
    const chunks: Uint8Array[] = [];
    file.ondata = (err, data, final) => {
      if (err) throw err;
      if (data && data.byteLength > 0) chunks.push(data);
      if (final) {
        if (chunks.length === 1) {
          maps[`${name}_${map}.jpg`] = chunks[0]!;
        } else {
          const total = chunks.reduce((n, c) => n + c.byteLength, 0);
          const out = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            out.set(c, off);
            off += c.byteLength;
          }
          maps[`${name}_${map}.jpg`] = out;
        }
      }
    };
    file.start();
  });
  unzipper.register(UnzipInflate);
  unzipper.register(UnzipPassThrough);
  unzipper.push(zip, true);
  if (!maps[`${name}_Color.jpg`])
    throw new Error(`the zip holds no Color map, only ${entries.join(", ")}`);
  return maps;
}

export async function acgMapsFromFile(
  zipPath: string,
  destDir: string,
  name: string,
  opts: {
    alreadyHeld?: (files: { file: string; size: number }[]) => boolean;
    prepareDest?: () => string;
    skipIfHeld?: (filePath: string, size: number) => boolean;
  } = {},
): Promise<{ files: string[]; downloaded: boolean }> {
  const opened = await promisify(yauzl.open)(zipPath, { lazyEntries: true, autoClose: false });
  if (!opened) throw new Error(`${zipPath}: failed to open zip`);
  const zf = opened;
  trackZipClose(zf);
  try {
    const entryNames: string[] = [];
    const matched = new Map<string, YauzlEntry>();
    await new Promise<void>((resolve, reject) => {
      zf.on("error", reject);
      zf.on("end", resolve);
      zf.on("entry", (entry) => {
        entryNames.push(entry.fileName);
        const map = /_([A-Za-z]+)\.jpg$/.exec(entry.fileName)?.[1];
        if (map && THREE_MAPS.includes(map)) {
          matched.set(`${name}_${map}.jpg`, entry);
        }
        zf.readEntry();
      });
      zf.readEntry();
    });

    if (!matched.has(`${name}_Color.jpg`)) {
      throw new Error(`the zip holds no Color map, only ${entryNames.join(", ")}`);
    }

    const files = [...matched.keys()];
    const fileInfos = [...matched.entries()].map(([file, entry]) => ({
      file,
      size: entry.uncompressedSize,
    }));

    if (opts.alreadyHeld?.(fileInfos)) {
      return { files, downloaded: false };
    }

    const targetDir = opts.prepareDest
      ? opts.prepareDest()
      : (mkdirSync(destDir, { recursive: true }), destDir);
    let downloaded = false;

    for (const [file, entry] of matched.entries()) {
      const destPath = join(targetDir, file);
      if (opts.skipIfHeld?.(destPath, entry.uncompressedSize)) continue;
      mkdirSync(targetDir, { recursive: true });
      const tmpPath = partPath(destPath);
      let fd: number | undefined;
      let stream: (AsyncIterable<Uint8Array> & { destroy?: () => void }) | undefined;
      let streamDone = false;
      let actualCrc = 0;
      let written = 0;
      try {
        fd = openSync(tmpPath, "w");
        stream = await promisify(zf.openReadStream.bind(zf))(entry);
        if (!stream) throw new Error(`${zipPath}: failed to read ${entry.fileName}`);
        for await (const chunk of stream) {
          if (chunk.byteLength > 0) {
            actualCrc = crc32(chunk, actualCrc);
            let offset = 0;
            while (offset < chunk.byteLength) {
              offset += writeSync(fd, chunk, offset, chunk.byteLength - offset);
            }
            written += chunk.byteLength;
          }
        }
        streamDone = true;
        closeSync(fd);
        fd = undefined;
        if (written !== entry.uncompressedSize || actualCrc !== entry.crc32) {
          throw new Error(`${zipPath}: corrupt zip entry ${entry.fileName}`);
        }
        renameWithRetrySync(tmpPath, destPath);
        downloaded = true;
      } catch (err) {
        if (!streamDone) {
          try {
            stream?.destroy?.();
          } catch {}
        }
        if (fd !== undefined) {
          try {
            closeSync(fd);
          } catch {}
        }
        try {
          rmSync(tmpPath, { force: true, maxRetries: 6, retryDelay: 50 });
        } catch {}
        throw err;
      }
    }

    return { files, downloaded };
  } finally {
    await awaitZipClose(zf);
  }
}

export const acgKinds = ({ type, maps }: Pick<AcgAsset, "type" | "maps">) =>
  type === "decal" && !maps?.includes("opacity") ? [type, "no cut-out"] : [type];

export const acgTile = (d?: AcgAsset["dimensions"]) =>
  d?.width ? `${(d.width / 100).toFixed(2)} x ${(d.height / 100).toFixed(2)} m` : undefined;
