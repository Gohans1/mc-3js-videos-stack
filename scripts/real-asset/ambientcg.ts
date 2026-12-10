import { unzipSync } from "fflate";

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
  const res = RESOLUTIONS.slice(0, RESOLUTIONS.indexOf(want) + 1)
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
  for (const [entry, bytes] of Object.entries(unzipSync(zip))) {
    const map = /_([A-Za-z]+)\.jpg$/.exec(entry)?.[1];
    if (map && THREE_MAPS.includes(map)) maps[`${name}_${map}.jpg`] = bytes;
  }
  if (!maps[`${name}_Color.jpg`])
    throw new Error(`the zip holds no Color map, only ${Object.keys(unzipSync(zip)).join(", ")}`);
  return maps;
}

export const acgKinds = ({ type, maps }: Pick<AcgAsset, "type" | "maps">) =>
  type === "decal" && !maps?.includes("opacity") ? [type, "no cut-out"] : [type];

export const acgTile = (d?: AcgAsset["dimensions"]) =>
  d?.width ? `${(d.width / 100).toFixed(2)} x ${(d.height / 100).toFixed(2)} m` : undefined;
