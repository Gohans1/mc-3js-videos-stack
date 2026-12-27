import { unzipSync } from "fflate";
import sharp from "sharp";
import { TGALoader } from "three/examples/jsm/loaders/TGALoader.js";

const alphaFromBrightness = (rgba: Uint8Array) => {
  for (let i = 0; i < rgba.length; i += 4) {
    const alpha = Math.max(rgba[i]!, rgba[i + 1]!, rgba[i + 2]!);
    rgba[i + 3] = alpha;
    if (alpha) for (let c = i; c < i + 3; c++) rgba[c] = Math.round((rgba[c]! * 255) / alpha);
  }
};

const MISNAMED_ROWS: Record<string, number> = { "Flame02-temperature": 5, "Flame03-hollow": 5 };

export async function unitySheet(zip: Uint8Array, effect: string) {
  const found = Object.entries(unzipSync(zip, { filter: (f) => /\.tga$/i.test(f.name) }))[0];
  const grid = /_(\d+)x(\d+)\.tga$/i.exec(found?.[0] ?? "");
  if (!found || !grid) throw new Error(`${effect}: the zip holds no <name>_<cols>x<rows>.tga sheet`);
  const tga = new TGALoader().parse(found[1].slice().buffer) as unknown as {
    data: Uint8Array;
    width: number;
    height: number;
  };
  const depth = found[1][16];
  if (depth !== 32) alphaFromBrightness(tga.data);
  const webp = await sharp(tga.data, {
    raw: { width: tga.width, height: tga.height, channels: 4 },
  })
    .webp({ quality: 90 })
    .toBuffer();
  return {
    webp,
    cols: Number(grid[1]),
    rows: MISNAMED_ROWS[effect] ?? Number(grid[2]),
    width: tga.width,
    height: tga.height,
    madeAlpha: depth !== 32,
  };
}

