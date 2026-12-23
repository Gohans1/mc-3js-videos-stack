import { createHash } from "node:crypto";

import { type Material, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, type KHRMaterialsPBRSpecularGlossiness } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import sharp, { type OverlayOptions } from "sharp";

import type { DrawnMap } from "../../packages/film-stage/src/check-page";
import { SPEC_GLOSS } from "./glb";

export interface ColourMap {
  materials: string[];
  width: number;
  height: number;
  unreadable?: string;
}

export interface ColourMapSource {
  materials: string[];
  bytes: Uint8Array | null;
  missing: string;
  size?: [number, number];
  ktx2Url?: string;
}

export const drawnSource = (drawn: DrawnMap, missing: string): ColourMapSource => ({
  materials: drawn.materials,
  bytes: drawn.pngBase64 ? new Uint8Array(Buffer.from(drawn.pngBase64, "base64")) : null,
  missing,
  ...(drawn.width ? { size: [drawn.width, drawn.height] as [number, number] } : {}),
});

export async function gltfColourMaps(path: string): Promise<ColourMapSource[]> {
  await MeshoptDecoder.ready;
  const doc = await new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ "meshopt.decoder": MeshoptDecoder })
    .read(path);
  const root = doc.getRoot();
  const used = new Set(
    root.listMeshes().flatMap((mesh) => mesh.listPrimitives().map((prim) => prim.getMaterial())),
  );
  const found = new Map<string, { names: Set<string>; bytes: Uint8Array | null; ktx2: boolean }>();
  root.listMaterials().forEach((mat: Material, index) => {
    if (!used.has(mat)) return;
    const specGloss = mat.getExtension<ReturnType<KHRMaterialsPBRSpecularGlossiness["createPBRSpecularGlossiness"]>>(
      SPEC_GLOSS,
    );
    for (const texture of [mat.getBaseColorTexture(), mat.getEmissiveTexture(), specGloss?.getDiffuseTexture()]) {
      if (!texture) continue;
      const bytes = texture.getImage();
      const key = bytes ? createHash("sha1").update(bytes).digest("hex") : texture.getURI() || texture.getName();
      const map = found.get(key) ?? { names: new Set(), bytes, ktx2: texture.getMimeType() === "image/ktx2" };
      map.names.add(mat.getName() || `#${index}`);
      found.set(key, map);
    }
  });
  return [...found.values()].map(({ names, bytes, ktx2 }, i) => ({
    materials: [...names],
    bytes,
    missing: "no image data",
    ...(ktx2 ? { ktx2Url: `/__map/${i}.ktx2` } : {}),
  }));
}

const SHEET = 1536;
const MIN_TILE = 256;
const MAX_TILE = 1024;
const LINE = 18;
const CHAR = 7.4;

const escXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function wrap(names: string[], chars: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const name of names) {
    const next = line ? `${line}, ${name}` : name;
    if (next.length <= chars) {
      line = next;
      continue;
    }
    if (line) lines.push(`${line},`);
    line = name;
    while (line.length > chars) {
      lines.push(line.slice(0, chars));
      line = line.slice(chars);
    }
  }
  return line ? [...lines, line] : lines;
}

async function readTile(source: ColourMapSource, edge: number) {
  let [width, height] = source.size ?? [0, 0];
  const unreadable = (why: string) => ({ tile: null, width, height, unreadable: why });
  if (!source.bytes) return unreadable(source.missing);
  try {
    const image = sharp(source.bytes);
    if (!source.size) {
      const meta = await image.metadata();
      [width, height] = [meta.width!, meta.height!];
    }
    const tile = await image
      .resize(edge, edge, { fit: "inside", ...(Math.max(width, height) < edge ? { kernel: "nearest" as const } : {}) })
      .flatten({ background: "#808080" })
      .png({ compressionLevel: 1 })
      .toBuffer();
    return { tile, width, height, unreadable: undefined };
  } catch (err) {
    return unreadable(err instanceof Error ? err.message.split("\n")[0]! : String(err));
  }
}

export const tileEdge = (count: number) =>
  Math.min(MAX_TILE, Math.max(MIN_TILE, Math.floor(SHEET / Math.ceil(Math.sqrt(count)))));

export async function writeColourMapSheet(sources: ColourMapSource[], outPath: string): Promise<ColourMap[]> {
  const cols = Math.ceil(Math.sqrt(sources.length));
  const edge = tileEdge(sources.length);
  const tiles = await Promise.all(
    sources.map(async (source) => {
      const read = await readTile(source, edge);
      const size = read.width ? `${read.width} x ${read.height}` : "size unknown";
      const label = [
        read.unreadable ? `${size}  CANNOT BE READ` : size,
        ...wrap(source.materials, Math.floor((edge - 12) / CHAR)),
      ];
      return { ...read, materials: source.materials, label };
    }),
  );

  const composites: OverlayOptions[] = [];
  let top = 0;
  for (let row = 0; row < tiles.length; row += cols) {
    const inRow = tiles.slice(row, row + cols);
    const labelHeight = Math.max(...inRow.map((t) => t.label.length)) * LINE + 10;
    inRow.forEach((t, col) => {
      const left = col * edge;
      if (t.tile) composites.push({ input: t.tile, top, left });
      const text = t.label
        .map((line, n) => `<text x="6" y="${(n + 1) * LINE}" fill="${n === 0 && t.unreadable ? "#ff7a7a" : n === 0 ? "#9fb0c3" : "#f0f4f8"}">${escXml(line)}</text>`)
        .join("");
      composites.push({
        input: Buffer.from(
          `<svg width="${edge}" height="${labelHeight}" xmlns="http://www.w3.org/2000/svg" font-family="Consolas, monospace" font-size="13">${text}</svg>`,
        ),
        top: top + edge,
        left,
      });
    });
    top += edge + labelHeight;
  }

  await sharp({
    create: { width: cols * edge, height: top, channels: 3, background: { r: 26, g: 29, b: 35 } },
    limitInputPixels: false,
  })
    .composite(composites)
    .jpeg({ quality: 90 })
    .toFile(outPath);

  return tiles.map((t) => ({
    materials: t.materials,
    width: t.width,
    height: t.height,
    ...(t.unreadable ? { unreadable: t.unreadable } : {}),
  }));
}
