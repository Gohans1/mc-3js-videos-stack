const MAPS = { nor_gl: "nor_gl", arm: "arm", disp: "Displacement" } as const;
const SHELF_MAP: Record<string, string> = {
  diffuse: "diff",
  albedo: "diff",
  col: "diff",
  displacement: "disp",
  height: "disp",
};

export function textureMaps(files: Record<string, unknown>): Record<string, string> {
  const colours =
    "Diffuse" in files ? ["Diffuse"] : Object.keys(files).filter((k) => /^coll?_?\d+$/i.test(k));
  if (!colours.length)
    throw new Error(`no colour map on offer; it has ${Object.keys(files).join(", ")}`);
  const named = colours.map((k) => [k === "Diffuse" ? "diff" : k.replace(/^coll?_?/i, "col_"), k]);
  const rest: [string, string][] = Object.entries(MAPS).filter(([, k]) => k in files);
  if (!("arm" in files)) {
    if ("Rough" in files) rest.push(["rough", "Rough"]);
    if ("AO" in files) rest.push(["ao", "AO"]);
  }
  return Object.fromEntries([...named, ...rest]);
}

export function polyhavenTextureFile(shelfFile: string, id: string, name: string) {
  const base = shelfFile.split("/").pop()!;
  const prefix = `${id}_`;
  const stem = base.toLowerCase().startsWith(prefix.toLowerCase()) ? base.slice(prefix.length) : "";
  const m = stem ? /^(.+)_(\d+k)(\.[a-z0-9]+)$/i.exec(stem) : null;
  if (!m) return base.replace(id, name);
  const raw = m[1]!.toLowerCase();
  const mapped = /^coll?_?(\d+)$/.test(raw)
    ? raw.replace(/^coll?_?/, "col_")
    : (SHELF_MAP[raw] ?? raw);
  return `${name}_${mapped}_${m[2]!.toLowerCase()}${m[3]!.toLowerCase()}`;
}

export type PolyhavenModelAlphaFile = {
  key: string;
  url: string;
  size?: number;
  rel: string;
};

const MODEL_RES_ORDER = ["1k", "2k", "4k", "8k", "16k"];

export function polyhavenModelAlphaFiles(
  files: Record<string, unknown>,
  wantRes: string,
  existingRels: Iterable<string> = [],
): PolyhavenModelAlphaFile[] {
  const knownBases = new Set(
    [...existingRels].map((r) => r.split("/").pop()!.toLowerCase()),
  );
  const idx = MODEL_RES_ORDER.indexOf(wantRes);
  const fitRes = MODEL_RES_ORDER.slice(0, idx < 0 ? MODEL_RES_ORDER.length : idx + 1).reverse();
  const out: PolyhavenModelAlphaFile[] = [];
  for (const [key, byRes] of Object.entries(files)) {
    if (!/(?:^|_)(?:alpha|opacity)$/i.test(key)) continue;
    if (!byRes || typeof byRes !== "object") continue;
    const resMap = byRes as Record<string, Record<string, { url?: string; size?: number }>>;
    const pickedRes =
      fitRes.find((r) => resMap[r]?.png?.url || resMap[r]?.jpg?.url) ??
      Object.keys(resMap).find((r) => resMap[r]?.png?.url || resMap[r]?.jpg?.url);
    if (!pickedRes) continue;
    const entry = resMap[pickedRes]?.png?.url ? resMap[pickedRes]?.png : resMap[pickedRes]?.jpg;
    if (!entry?.url) continue;
    const base = entry.url.split("/").pop()!;
    if (knownBases.has(base.toLowerCase())) continue;
    knownBases.add(base.toLowerCase());
    out.push({
      key,
      url: entry.url,
      size: entry.size,
      rel: `textures/${base}`,
    });
  }
  return out;
}
