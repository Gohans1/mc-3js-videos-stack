import { mkdirSync, rmSync } from "node:fs";
import { dirname } from "node:path";

import { loginNeeded, type Tab } from "./browser";
import { partPath } from "./ledger";
import { pickPicture, type Picture } from "./look";
import { writeResponseToFile } from "./stream";
import { megascanTile } from "./surface";
import { unzipFileInside } from "./unzip";
import { UsageError } from "./usage-error";

export const FAB = "https://www.fab.com";
export const FAB_LICENSE = "Fab Standard License (Personal tier)";
export const FAB_LICENSE_URL = "https://www.fab.com/eula";
export const FAB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TIER_OF_RES = {
  "1k": "low",
  "2k": "mid",
  "4k": "high",
  "8k": "raw",
} as const;

export type FabFile = { name: string; size: number; uid: string };
export type FabListing = {
  uid: string;
  title: string;
  listingType?: string;
  category?: { name?: string; path?: string };
  tags?: { name: string }[];
  user?: { sellerName?: string };
  licenses?: { slug: string; offerId: string; priceTier?: { price: number } }[];
  assetFormats?: { assetFormatType: { code: string } }[];
  ratings?: { averageRating: number; total: number };
  thumbnails?: { images: Picture[] }[];
};

export function fabFile(files: FabFile[], want: string): FabFile & { res: string } {
  const order = Object.keys(TIER_OF_RES);
  const idx = order.indexOf(want);
  const fits = order.slice(0, idx < 0 ? order.length : idx + 1).reverse();
  for (const res of fits) {
    const tier = TIER_OF_RES[res as keyof typeof TIER_OF_RES];
    const file = files.find((f) => f.name.endsWith(`_${tier}.zip`));
    if (file) return { ...file, res };
  }
  throw new UsageError(
    `no glTF zip at ${want} or below; on offer: ${files.map((f) => f.name).join(", ") || "none"}`,
  );
}

export function fabLoadPath(files: string[]) {
  const gltf = files.filter((f) => f.endsWith(".gltf"));
  return (
    gltf.find((f) => f.endsWith("_nonUE.gltf")) ?? gltf.find((f) => !f.includes("/")) ?? gltf[0]
  );
}

export const fabType = (listing: FabListing): "texture" | "model" =>
  ["material", "decal", "atlas"].includes(listing.listingType ?? "") ? "texture" : "model";

const FAB_DECAL_MAP = /_B-O(?:_\d+[kK])?\.[^.]+$/;
type MegascanMeta = {
  semanticTags?: { asset_type?: string };
  maps?: { physicalSize?: string | null }[];
};

const dedupeCategories = (items: (string | undefined)[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (!item) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
};

export function fabShelfMeta(
  listing: Pick<FabListing, "category" | "listingType">,
  files: readonly string[],
  meta?: MegascanMeta,
): { categories: string[]; size?: string } {
  const isTexture = ["material", "decal", "atlas"].includes(listing.listingType ?? "");
  const hasCutout = isTexture && files.some((f) => FAB_DECAL_MAP.test(f));
  const raw = dedupeCategories([
    listing.category?.name,
    listing.listingType,
    hasCutout ? "decal" : undefined,
  ]);
  const tile = isTexture && meta ? megascanTile(meta) : undefined;
  return {
    categories: raw.length ? raw : ["fab"],
    ...(tile ? { size: `${tile[0]} x ${tile[1]} m` } : {}),
  };
}

export function fabBackfillMeta(
  files: readonly string[],
  meta?: MegascanMeta,
): { kind: "decal" | "material"; size?: string } {
  const hasCutout = files.some((f) => FAB_DECAL_MAP.test(f));
  const kind = hasCutout || meta?.semanticTags?.asset_type === "decal" ? "decal" : "material";
  const tile = meta ? megascanTile(meta) : undefined;
  return {
    kind,
    ...(tile ? { size: `${tile[0]} x ${tile[1]} m` } : {}),
  };
}

export const MEGASCANS = "Quixel Megascans";
export const isMegascan = (listing: FabListing) => listing.user?.sellerName === MEGASCANS;

export const freeOffer = (listing: FabListing) =>
  listing.licenses?.find((l) => l.slug === "personal" && l.priceTier?.price === 0)?.offerId;

const fabJson = async (path: string) => {
  const r = await fetch(`${FAB}${path}`, {
    headers: { "User-Agent": "Mozilla/5.0" },
    signal: AbortSignal.timeout(60_000),
  });
  if (!r.ok)
    throw Object.assign(new Error(`${FAB}${path} answered ${r.status}`), {
      status: r.status,
    });
  return r.json();
};

export const fabListing = (uid: string): Promise<FabListing> =>
  fabJson(`/i/listings/${uid}`).catch((e) => {
    if (e.status !== 404) throw e;
    throw new UsageError(`Fab has no ${uid}: bun run real-asset search <words> --source fab`);
  });
export const fabGltfFiles = async (uid: string): Promise<FabFile[]> =>
  (
    await fabJson(`/i/listings/${uid}/asset-formats/gltf`).catch((e) => {
      if (e.status === 404) return { files: [] };
      throw e;
    })
  ).files ?? [];

export const fabPicture = (listing: FabListing) => pickPicture(listing.thumbnails?.[0]?.images);
const fabRating = ({ ratings }: FabListing) =>
  ratings?.total ? `${ratings.averageRating.toFixed(1)}/5 from ${ratings.total}` : undefined;

type GltfNode = {
  name?: string;
  mesh?: number;
  children?: number[];
  translation?: number[];
  extras?: { lod?: { index?: number } };
};
type GltfNodes = {
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: GltfNode[];
  skins?: unknown[];
  meshes?: { primitives?: { attributes?: { POSITION?: number } }[] }[];
  accessors?: { min?: number[]; max?: number[] }[];
};
export type GltfPieceLayout = {
  pieces: string[];
  rigged: boolean;
  overlappingVariants: boolean;
};

const threeNodeName = (name: string) => name.replace(/\s/g, "_").replace(/[[\].:/]/g, "");
const VAR_PIECE_NAME = /_Var[A-Z0-9]+/i;
const MEGASCAN_INDEXED_PIECE = /^(.+?)_LOD\d+_TIER\d+_\d+$/i;

const hasMeshNode = (nodes: GltfNode[], idx: number, seen = new Set<number>()): boolean => {
  if (seen.has(idx)) return false;
  seen.add(idx);
  const node = nodes[idx];
  if (!node || node.extras?.lod?.index) return false;
  if (node.mesh !== undefined) return true;
  return (node.children ?? []).some((child) => hasMeshNode(nodes, child, seen));
};

const meshNodeBounds = (doc: GltfNodes, idx: number) => {
  const nodes = doc.nodes ?? [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const visit = (ni: number, tx = 0, ty = 0, tz = 0, seen = new Set<number>()) => {
    if (seen.has(ni)) return;
    seen.add(ni);
    const node = nodes[ni];
    if (!node || node.extras?.lod?.index) return;
    const t = node.translation ?? [0, 0, 0];
    const x = tx + (t[0] ?? 0);
    const y = ty + (t[1] ?? 0);
    const z = tz + (t[2] ?? 0);
    if (node.mesh !== undefined) {
      for (const prim of doc.meshes?.[node.mesh]?.primitives ?? []) {
        const pos = prim.attributes?.POSITION;
        const acc = pos !== undefined ? doc.accessors?.[pos] : undefined;
        if (acc?.min?.length === 3 && acc?.max?.length === 3) {
          const off = [x, y, z];
          for (let a = 0; a < 3; a++) {
            min[a] = Math.min(min[a]!, acc.min[a]! + off[a]!);
            max[a] = Math.max(max[a]!, acc.max[a]! + off[a]!);
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, x, y, z, seen);
  };
  visit(idx);
  return Number.isFinite(min[0]) ? { min, max } : null;
};

const hasStackedMegascanVariants = (doc: GltfNodes, indices: number[], names: string[]) => {
  if (indices.length < 3) return false;
  const stems = names.map((name) => MEGASCAN_INDEXED_PIECE.exec(name)?.[1]);
  if (!stems.every((stem) => stem && stem === stems[0])) return false;
  const bounds = indices.map((i) => meshNodeBounds(doc, i));
  if (bounds.some((b) => !b)) return false;
  const valid = bounds as { min: number[]; max: number[] }[];
  const centers = valid.map((b) => [
    (b.min[0]! + b.max[0]!) / 2,
    (b.min[1]! + b.max[1]!) / 2,
    (b.min[2]! + b.max[2]!) / 2,
  ]);
  const sizes = valid.map((b) => [
    b.max[0]! - b.min[0]!,
    b.max[1]! - b.min[1]!,
    b.max[2]! - b.min[2]!,
  ]);
  const closeAxes = [0, 1, 2].filter((axis) => {
    const axisCenters = centers.map((c) => c[axis]!);
    const span = Math.max(...axisCenters) - Math.min(...axisCenters);
    const sortedSizes = sizes.map((s) => s[axis]!).sort((a, b) => a - b);
    const median = sortedSizes[Math.floor(sortedSizes.length / 2)]!;
    return median > 0 && span <= median * 0.35;
  }).length;
  return closeAxes >= 2;
};

export function gltfPieceLayout(doc: GltfNodes): GltfPieceLayout {
  const { scene = 0, scenes, nodes = [] } = doc;
  const indices = (scenes?.[scene]?.nodes ?? []).filter((i) => {
    const node = nodes[i];
    return Boolean(node?.name && !node.extras?.lod?.index && hasMeshNode(nodes, i));
  });
  const pieces = indices.map((i) => threeNodeName(nodes[i]!.name!));
  const rigged = Boolean(doc.skins?.length);
  const overlappingVariants =
    !rigged &&
    pieces.length > 1 &&
    (pieces.filter((name) => VAR_PIECE_NAME.test(name)).length >= 2 ||
      hasStackedMegascanVariants(doc, indices, pieces));
  return { pieces, rigged, overlappingVariants };
}

export const fabPieces = (doc: GltfNodes) => gltfPieceLayout(doc).pieces;

export function formatPiecePreview(pieces: string[], loadPath: string, limit = 12): string {
  if (pieces.length <= limit) return pieces.join(", ");
  return `${pieces.slice(0, limit).join(", ")} and ${pieces.length - limit} more; bun run real-asset parts ${loadPath}`;
}

const fabSearchPath = (query: string, listingType: string, count: number) =>
  `/i/listings/search?q=${encodeURIComponent(query)}&is_free=1&listing_types=${listingType}&seller=${encodeURIComponent(MEGASCANS)}&count=${count}`;

export async function searchFab(
  query: string,
  type: "model" | "texture",
  n: number,
  get: (path: string) => Promise<{ results?: FabListing[] }> = fabJson,
) {
  const count = Math.min(n * 3, 48);
  if (type === "model") {
    const j = await get(fabSearchPath(query, "3d-model", count));
    return fabFound(j.results ?? [], type, n);
  }
  const pages = await Promise.all([
    get(fabSearchPath(query, "material", count)),
    get(fabSearchPath(query, "decal", count)),
  ]);
  const buckets = pages.map((p) => fabFound(p.results ?? [], type, n));
  const merged = [];
  const seen = new Set<string>();
  for (let i = 0; merged.length < n && buckets.some((b) => i < b.length); i++)
    for (const bucket of buckets) {
      const hit = bucket[i];
      if (!hit || seen.has(hit.id)) continue;
      seen.add(hit.id);
      merged.push(hit);
      if (merged.length >= n) break;
    }
  return merged;
}

export const fabFound = (
  results: (FabListing & { assetFormats?: { assetFormatType: { code: string } }[] })[],
  type: "model" | "texture",
  n: number,
) =>
  results
    .filter(
      (x) =>
        isMegascan(x) &&
        fabType(x) === type &&
        x.assetFormats?.some((f) => f.assetFormatType.code === "gltf"),
    )
    .slice(0, n)
    .map((x) => ({
      id: `fab:${x.uid}`,
      name: x.title,
      license: FAB_LICENSE,
      author: x.user?.sellerName,
      kind: x.listingType,
      rating: fabRating(x),
      thumb: fabPicture(x),
    }));

const CLAIM_AND_LINK = `async (uid, offerId, fileUid) => {
  const csrf = document.cookie.match(/fab_csrftoken=([^;]+)/)?.[1];
  const state = await fetch("/i/users/me/listings-states?listing_ids=" + uid);
  if (!csrf || state.status === 401 || state.status === 403) return { login: true };
  const [s] = await state.json();
  if (!s.acquired) {
    if (!offerId) return { error: "is not free on Fab and not in the library; buy it in the browser if it is worth it" };
    const body = new FormData();
    body.append("offer_id", offerId);
    const r = await fetch("/i/listings/" + uid + "/add-to-library", {
      method: "POST",
      body,
      headers: { "X-CsrfToken": csrf, "X-Requested-With": "XMLHttpRequest" },
    });
    if (r.status !== 204) return { error: "claim answered " + r.status };
  }
  const d = await fetch("/i/listings/" + uid + "/asset-formats/gltf/files/" + fileUid + "/download-info", {
    headers: { "X-CsrfToken": csrf },
  });
  if (!d.ok) return { error: "download-info answered " + d.status };
  return { url: (await d.json()).downloadInfo[0].downloadUrl };
}`;

export const claimAndLink = (tab: Tab, uid: string, offer: string | null, file: string) =>
  tab.evaluate<{ url?: string; login?: boolean; error?: string }>(CLAIM_AND_LINK, uid, offer, file);

export async function fabFetchInto(
  tab: Tab,
  listing: FabListing,
  file: FabFile,
  folder: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const got = await claimAndLink(tab, listing.uid, freeOffer(listing) ?? null, file.uid);
  if (got.login) throw loginNeeded("fab.com");
  if (!got.url) throw new Error(`${listing.title}: ${got.error}`);
  const r = await fetchImpl(got.url, { signal: AbortSignal.timeout(900_000) });
  if (!r.ok) throw new Error(`${listing.title}: download answered ${r.status}`);
  const tmpZip = partPath(folder, ".zip");
  mkdirSync(dirname(tmpZip), { recursive: true });
  try {
    await writeResponseToFile(r, tmpZip, listing.title, file.size);
    return unzipFileInside(tmpZip, folder, listing.title);
  } finally {
    try {
      rmSync(tmpZip, { force: true, maxRetries: 6, retryDelay: 50 });
    } catch {}
  }
}
