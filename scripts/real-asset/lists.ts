export const RESOLUTIONS = ["1k", "2k", "4k", "8k", "16k"];

export type ListItem = {
  id: string;
  res?: string;
  inplace?: boolean;
  shareAlike?: boolean;
};

export const listKind = (id: string) =>
  id.startsWith("fab:") ? "fab" : id.startsWith("mixamo:") ? "mixamo" : "shelf";

export const lowerRes = (res: string | undefined, than: string | undefined) =>
  res !== undefined && than !== undefined && RESOLUTIONS.indexOf(res) < RESOLUTIONS.indexOf(than);

export function upsertItem(list: ListItem[], item: ListItem): ListItem[] | undefined {
  const at = list.findIndex(
    (x) => x.id === item.id && Boolean(x.inplace) === Boolean(item.inplace),
  );
  if (at < 0) return [...list, item];
  const old = list[at]!;
  if (lowerRes(item.res, old.res) || JSON.stringify(old) === JSON.stringify(item)) return undefined;
  return list.with(at, item);
}

export const formatList = (list: ListItem[]) =>
  `[\n${list
    .map(
      (x) =>
        `  { ${Object.entries(x)
          .map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`)
          .join(", ")} }`,
    )
    .join(",\n")}\n]\n`;

export const defaultRes = (id: string, asked?: string, shelved?: string, kind?: string) =>
  asked ?? shelved ?? (kind === "hdri" ? "4k" : id.startsWith("fab:") ? "2k" : "1k");

const wordsOf = (text: string) =>
  text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

export const queryWords = (query: string | readonly string[]) =>
  (typeof query === "string" ? [query] : query).flatMap(wordsOf);

export const wordHits = (fields: readonly string[], terms: readonly string[]) => {
  const words = fields.flatMap(wordsOf);
  return queryWords(terms).filter((t) => words.some((w) => w.startsWith(t))).length;
};

export const wholeWordHits = (fields: readonly string[], terms: readonly string[]) => {
  const words = new Set(fields.flatMap(wordsOf));
  return queryWords(terms).filter((t) => [t, `${t}s`, `${t}es`].some((w) => words.has(w))).length;
};

export const matchScore = (fields: readonly string[], name: string, terms: readonly string[]) =>
  wordHits(fields, terms) +
  2 * wholeWordHits(fields, terms) +
  2 * wordHits([name], terms) +
  3 * wholeWordHits([name], terms);

const SEARCH_SOURCES = [
  "polyhaven",
  "ambientcg",
  "sketchfab",
  "fab",
  "mixamo",
  "unity",
  "all",
] as const;
const SEARCH_TYPES = ["model", "hdri", "texture"] as const;
export type SearchSource = (typeof SEARCH_SOURCES)[number];
export type SearchType = (typeof SEARCH_TYPES)[number] | "motion";

export function resolveSearchOptions(opts: { source?: string; type?: string }): {
  source: SearchSource;
  type: SearchType;
} {
  if (opts.source !== undefined && !(SEARCH_SOURCES as readonly string[]).includes(opts.source))
    throw new Error(`--source takes ${SEARCH_SOURCES.join(", ")}, got ${opts.source}`);
  const type =
    opts.type ??
    (opts.source === "ambientcg" || opts.source === "unity"
      ? "texture"
      : opts.source === "mixamo"
        ? "motion"
        : "model");
  if (type === "motion") {
    if (opts.source !== "mixamo")
      throw new Error(
        "--type takes model, hdri or texture, got motion: motion clips are searched with --source mixamo, and the ones on the shelf with bun run real-asset shelf <words> --type motion",
      );
  } else if (!(SEARCH_TYPES as readonly string[]).includes(type)) {
    throw new Error(`--type takes model, hdri or texture, got ${type}`);
  }
  const source = (opts.source ?? (type === "hdri" ? "polyhaven" : "all")) as SearchSource;
  if (source === "sketchfab" && type !== "model")
    throw new Error(
      "sketchfab is searched for models only: drop --type, or use --source polyhaven (HDRIs, textures), ambientcg or fab (textures)",
    );
  if (source === "fab" && type === "hdri")
    throw new Error("fab has no HDRIs here: use --source polyhaven");
  if (source === "ambientcg" && type !== "texture")
    throw new Error("ambientCG is searched for textures only here: add --type texture");
  if (source === "mixamo" && type !== "motion")
    throw new Error("Mixamo has motion clips only: drop --type or pass --type motion");
  if (source === "unity" && type !== "texture")
    throw new Error("Unity Labs flipbooks are textures only: drop --type");
  return { source, type: type as SearchType };
}
