import * as THREE from "three";

import { configure, DISPLAYS, type PreparedAssets, prepareAssets, readFile, renderBlock, renderItem, type VirtualHandler, zipAssetsFromSlices } from "../../../../mc-assets/node_modules/block-model-renderer/dist/block-model-renderer.min.js";
import { props } from "../../../../mc-assets/src/pack";
import type { PictureRequest } from "./request";

const SIZE = 400;
const MISSING_SHARE = 0.08;
const BLOCK_SCALE = 0.625;
const LARGEST = 8;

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
  const draw = async (width: number, display?: object) => {
    const options = { id, assets: sources, width, height: width, ...(display && { display }) };
    return copyOf((await (kind === "item" ? renderItem(options) : renderBlock(options))) as HTMLCanvasElement);
  };
  let drawn = await draw(SIZE);
  for (let blocks = 2; blocks <= LARGEST && isCut(drawn); blocks *= 2) {
    const scale = Array(3).fill(BLOCK_SCALE / blocks);
    drawn = await draw(SIZE * Math.min(blocks, 4), kind === "item" ? { display: "gui", scale, translation: [0, 0, 0] } : { rotation: DISPLAYS.block_270.rotation, scale });
  }
  return drawn;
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
  let untextured = false;
  for (const attempt of tries) {
    const drawn = await attempt().catch(() => null);
    const box = drawn && inkOf(drawn);
    if (!box) continue;
    if (!lacksTexture(drawn)) return onCard(host, drawn, box);
    untextured = true;
  }
  throw new Error(untextured ? "its pack ships no texture for it: a template, or drawn by the mod's own code" : "no model and no texture to draw");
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

function isCut(canvas: HTMLCanvasElement): boolean {
  const box = inkOf(canvas);
  return !!box && (box.left === 0 || box.top === 0 || box.left + box.width === canvas.width || box.top + box.height === canvas.height);
}

function lacksTexture(canvas: HTMLCanvasElement): boolean {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  let ink = 0;
  let missing = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]! < 250) continue;
    ink++;
    if (data[i]! > 60 && data[i + 1]! < 3 && Math.abs(data[i]! - data[i + 2]!) < 3) missing++;
  }
  return missing > ink * MISSING_SHARE;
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
