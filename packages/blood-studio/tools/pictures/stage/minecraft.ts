import * as THREE from "three";

import { configure, type PreparedAssets, prepareAssets, readFile, renderBlock, renderItem, type VirtualHandler, zipAssetsFromSlices } from "../../../../mc-assets/node_modules/block-model-renderer/dist/block-model-renderer.min.js";
import { props } from "../../../../mc-assets/src/pack";
import type { PictureRequest } from "./request";

const SIZE = 400;

let assets: Promise<PreparedAssets> | null = null;

async function zip(name: string): Promise<VirtualHandler> {
  const url = `mc/${encodeURIComponent(name)}`;
  const size = Number((await fetch(url, { method: "HEAD" })).headers.get("content-length"));
  const slice = async (start: number, end: number) => {
    const response = await fetch(url, { headers: { range: `bytes=${start}-${end - 1}` } });
    return new Uint8Array(await response.arrayBuffer());
  };
  return zipAssetsFromSlices(slice, size);
}

async function prepare(): Promise<PreparedAssets> {
  configure({ THREE, assetsUrl: "vendor/bmr_assets.zip" });
  const names = (await (await fetch("mc/")).json()) as string[];
  return prepareAssets([props as VirtualHandler, ...(await Promise.all(names.map(zip)))], { cache: false });
}

async function modelOf(kind: "item" | "block", id: string, sources: PreparedAssets): Promise<HTMLCanvasElement> {
  const options = { id, assets: sources, width: SIZE, height: SIZE };
  return copyOf((await (kind === "item" ? renderItem(options) : renderBlock(options))) as HTMLCanvasElement);
}

async function textureOf(id: string, sources: PreparedAssets): Promise<HTMLCanvasElement> {
  const [space, name = ""] = id.split(":");
  const bare = name.replace(/_(wall_)?(hanging_)?sign$/, "_planks").replace(/^wall_|_in_hand$|_blocking$|_throwing$/g, "");
  for (const folder of ["item", "block", "entity", "entity/signs", `entity/${bare}`, `block/${bare}`])
    for (const file of new Set([name, bare])) {
      const bytes = await readFile(`assets/${space}/textures/${folder}/${file}.png`, sources);
      if (bytes) return copyOf(await createImageBitmap(new Blob([bytes as BlobPart], { type: "image/png" })));
    }
  throw new Error("no model and no texture to draw");
}

export async function drawModel(host: HTMLElement, { kind, id }: Extract<PictureRequest, { recipe: "minecraft" }>): Promise<string> {
  assets ??= prepare();
  const sources = await assets;
  const tries = [() => modelOf(kind, id, sources), () => modelOf(kind === "item" ? "block" : "item", id, sources), () => textureOf(id, sources)];
  for (const attempt of tries) {
    const drawn = await attempt().catch(() => null);
    const box = drawn && inkOf(drawn);
    if (box) return onCard(host, drawn, box);
  }
  throw new Error("no model and no texture to draw");
}

type Box = { left: number; top: number; width: number; height: number };

function copyOf(drawn: CanvasImageSource & { width: number; height: number }): HTMLCanvasElement {
  const read = document.createElement("canvas");
  read.width = drawn.width;
  read.height = drawn.height;
  read.getContext("2d", { willReadFrequently: true })!.drawImage(drawn, 0, 0);
  return read;
}

function inkOf(canvas: HTMLCanvasElement): Box | null {
  const { data, width, height } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (data[(y * width + x) * 4 + 3]! > 8) {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
  return right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

function onCard(host: HTMLElement, drawn: HTMLCanvasElement, { left, top, width: w, height: h }: Box): string {
  const card = document.createElement("canvas");
  card.width = host.clientWidth;
  card.height = host.clientHeight;
  const paper = card.getContext("2d")!;
  paper.fillStyle = "#1d1e22";
  paper.fillRect(0, 0, card.width, card.height);
  const scale = Math.min((card.width * 0.72) / w, (card.height * 0.76) / h, w > 64 ? 4 : 24);
  paper.imageSmoothingEnabled = scale < 2;
  paper.imageSmoothingQuality = "high";
  paper.drawImage(drawn, left, top, w, h, (card.width - w * scale) / 2, (card.height - h * scale) / 2, w * scale, h * scale);
  return card.toDataURL("image/png");
}
