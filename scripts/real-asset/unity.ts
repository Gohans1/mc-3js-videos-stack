
import { unzipSync } from "fflate";
import sharp from "sharp";
import { TGALoader } from "three/examples/jsm/loaders/TGALoader.js";

import files from "./stock/files.json";

const ZIPS = new Map(
  files.flatMap((f) => {
    const name = /^unity-vfx\/(.+)-flipbooks\.zip$/.exec(f.to)?.[1];
    return name ? [[name.toLowerCase(), { ...f, name }] as const] : [];
  }),
);

export const UNITY_EFFECTS = [...ZIPS.values()].map((z) => z.name);
export const unityZip = (effect: string) => ZIPS.get(effect.toLowerCase());

export async function unitySheet(zip: Uint8Array, effect: string) {
  const found = Object.entries(unzipSync(zip, { filter: (f) => /\.tga$/i.test(f.name) }))[0];
  const grid = /_(\d+)x(\d+)\.tga$/i.exec(found?.[0] ?? "");
  if (!found || !grid) throw new Error(`${effect}: the zip holds no <name>_<cols>x<rows>.tga sheet`);
  const tga = new TGALoader().parse(found[1].slice().buffer) as unknown as {
    data: Uint8Array;
    width: number;
    height: number;
  };
  const webp = await sharp(tga.data, {
    raw: { width: tga.width, height: tga.height, channels: 4 },
  })
    .webp({ quality: 90 })
    .toBuffer();
  return {
    webp,
    cols: Number(grid[1]),
    rows: Number(grid[2]),
    width: tga.width,
    height: tga.height,
  };
}

