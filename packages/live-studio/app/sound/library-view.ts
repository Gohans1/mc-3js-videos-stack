import { words } from "../core/search";
import {
  type AudioSearchDocument,
  compareNaturalFast,
  searchAudioDocuments,
  tokenizeAudioText,
  warmAudioSearchIndex,
} from "./audio-search";
import {
  catTitle,
  EDITION_TITLES,
  type EditionKind,
  editionOf,
  MC_HEADINGS,
  ORIGIN_TITLES,
  originOf,
  sentenceSlug,
  type SoundOrigin,
  sourceOf,
} from "./groups";
import type { ClipRef } from "./slice";
import type { Bed, Lanes, LibraryItem, OneShot } from "./sound";
import { voiceLeafTitle } from "./voice-library-view";

const SIMPLE_COLLATOR = new Intl.Collator(undefined);
const splitTitleCache = new WeakMap<
  object,
  { name: string; title: string | undefined; value: { title: string; creator?: string } }
>();
const searchIndexCache = new WeakMap<object, string>();
const cardDetailCache = new WeakMap<object, string>();
const CLEAN_TITLE_CACHE_LIMIT = 4096;
const EMPTY_VIEW_CACHE_LIMIT = 128;
const cleanAudioTitleCache = new Map<string, string>();
const originOptionsCache = new WeakMap<
  readonly LibraryItem[],
  { length: number; value: OriginOption[] }
>();
const editionOptionsCache = new WeakMap<
  readonly LibraryItem[],
  { length: number; value: EditionOption[] }
>();
const sourceOptionsCache = new WeakMap<
  readonly LibraryItem[],
  { length: number; byActive: Map<string, SourceOption[]> }
>();
const groupedFamiliesCache = new WeakMap<
  readonly object[],
  { length: number; value: LibraryGroup<unknown>[] }
>();
const narrationFilteredCache = new WeakMap<
  readonly LibraryItem[],
  { length: number; narrationName: string; items: LibraryItem[] }
>();
interface CachedCatalogViewSlice {
  origins: OriginOption[];
  activeOrigin: OriginFilter;
  editions: EditionOption[];
  activeEdition: EditionFilter;
  sources: SourceOption[];
  activeSource: string;
  shown: readonly LibraryItem[];
}
const sortedCatalogCache = new WeakMap<
  readonly LibraryItem[],
  {
    length: number;
    kindOf: (item: LibraryItem) => SoundKind;
    byName: Map<string, LibraryItem>;
    itemFid: Map<LibraryItem, number>;
    famCount: number;
    filmAll: LibraryItem[];
    byKindRaw: Record<SoundKind, LibraryItem[]>;
    catIdsByKind: Record<SoundKind, string[]>;
    defaultKindSections: Partial<Record<SoundKind, NavSection>>;
    byKindSorted: Partial<Record<SoundKind, LibraryItem[]>>;
    emptyViews: Map<string, CachedCatalogViewSlice>;
  }
>();
let famStampBuf = new Uint32Array(0);
let famAllStampBuf = new Uint32Array(0);
const allocFamBitBuf = (famCount: number) => {
  if (famCount > famStampBuf.length) {
    const cap = Math.max(1024, famCount, famStampBuf.length * 2);
    famStampBuf = new Uint32Array(cap);
    famAllStampBuf = new Uint32Array(cap);
  }
  famStampBuf.fill(0, 0, famCount);
  famAllStampBuf.fill(0, 0, famCount);
};
const kitOverlaySubsetCache = new WeakMap<
  readonly LibraryItem[],
  { kitItems: Readonly<Record<string, LibraryKitOverlay>>; overlayItems: LibraryItem[] }
>();

export type SoundKind = "bgm" | "sfx" | "mc";
export type { EditionKind, SoundOrigin };
export { catTitle, editionOf, originOf, sourceOf };
export type OriginFilter = typeof ALL | SoundOrigin;
export type EditionFilter = typeof ALL | EditionKind;
export type NavGroupId = "yours" | "bgm" | "sfx" | "mc" | "voices";
export type YoursLeaf = "fav" | "kit" | "voice" | "film" | "timeline";
export type NavPick =
  | { group: "yours"; leaf: YoursLeaf }
  | { group: "bgm" | "sfx" | "mc" | "voices"; leaf: string };
export type OpenGroups = Record<NavGroupId, boolean>;

export interface NavLeaf {
  id: string;
  title: string;
  count: number;
}

export interface NavSection {
  id: NavGroupId;
  title: string;
  one: string;
  count: number;
  leaves: NavLeaf[];
}

export interface OriginOption {
  id: OriginFilter;
  title: string;
  count: number;
}

export interface EditionOption {
  id: EditionFilter;
  title: string;
  count: number;
}

export interface SourceOption {
  id: string;
  title: string;
  count: number;
}

export interface LibraryGroup<T = LibraryItem> {
  key: string;
  primary: T;
  variants: T[];
}

export const ALL = "all";

export const INITIAL_NAV: NavPick = { group: "sfx", leaf: ALL };
export const INITIAL_OPEN_GROUPS: OpenGroups = {
  yours: false,
  bgm: false,
  sfx: true,
  mc: false,
  voices: false,
};

const SOURCE_ORDER = [
  "film",
  "mixkit",
  "pixabay",
  "freesound",
  "openfilm",
  "incompetech",
  "scott-buckley",
  "punch-deck",
  "free-music-archive",
  "minecraft",
  "vault",
  "earshot",
];

const SOURCE_NAMES: Record<string, string> = {
  openfilm: "OpenFilm",
  film: "This film",
  mixkit: "Mixkit",
  pixabay: "Pixabay",
  freesound: "Freesound",
  incompetech: "Incompetech",
  "scott-buckley": "Scott Buckley",
  "punch-deck": "Punch Deck",
  "free-music-archive": "Free Music Archive",
  minecraft: "Minecraft Vanilla",
  "presence-footsteps": "Presence Footsteps",
  immersivethunder: "ImmersiveThunder",
  "wither-storm": "Wither Storm",
  "auditory-continued": "Auditory",
  "willows-horror": "Willow's Horror",
  "gentler-weather-sounds": "Gentler Weather",
  betterexpsounds: "Better Explosions",
  "alexs-caves": "Alex's Caves",
  "farmers-delight": "Farmer's Delight",
  "security-craft": "SecurityCraft",
  "lightmans-currency": "Lightman's Currency",
  "macaws-doors": "Macaw's Doors",
  "macaws-fences-and-walls": "Macaw's Fences",
  "nhatjs-furniture": "NhatJS Furniture",
  "dawn-of-time": "Dawn of Time",
  ambientsounds: "AmbientSounds",
  extrasounds: "ExtraSounds",
  storagedrawers: "Storage Drawers",
  "quality-sounds": "Quality Sounds",
  charmonium: "Charmonium",
  "particle-rain": "Particle Rain",
  "create-nuclear": "Create Nuclear",
  "world-alive": "World Alive",
  "dusty-decorations": "Dusty Decorations",
  "immersive-aircraft": "Immersive Aircraft",
  "laboratory-blocks": "Laboratory Blocks",
  "horror-sounds": "Horror Sounds",
  "immersive-sound": "Immersive Sound",
  "immersive-weapons": "Immersive Weapons",
  "immersive-weathering": "Immersive Weathering",
  cluttered: "Cluttered",
  "refined-storage": "Refined Storage",
  vault: "Vault",
  earshot: "Earshot",
};

const titleSlug = (slug: string) =>
  slug
    .replace(/[-_/]+/g, " ")
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());

export const sourceTitle = (id: string): string => SOURCE_NAMES[id] ?? titleSlug(id);

export const originTitle = (id: OriginFilter): string =>
  id === ALL ? "All types" : ORIGIN_TITLES[id];

export const editionTitle = (id: EditionFilter): string =>
  id === ALL ? "All editions" : EDITION_TITLES[id];

export const catOf = (item: Pick<LibraryItem, "category" | "source">): string =>
  item.category ?? (item.source ? "other" : "film");

const formatClockSeconds = (wholeSeconds: number): string => {
  const clamped = Math.max(0, Math.floor(wholeSeconds));
  const mins = Math.floor(clamped / 60);
  const rem = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
};

export const formatSoundDuration = (seconds: number, kind: SoundKind): string => {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0.00s";
  if (kind !== "bgm" && Math.round(seconds * 100) < 100) return `${seconds.toFixed(2)}s`;
  return formatClockSeconds(Math.max(1, Math.round(seconds)));
};

export const formatAuditionTime = (
  at: number,
  duration: number,
  kind: SoundKind,
  knownDuration = true,
): string => {
  if (!knownDuration || !Number.isFinite(duration) || duration <= 0) return "00:00 / --:--";
  const clampedAt = Number.isFinite(at) ? Math.max(0, Math.min(at, duration)) : 0;
  if (kind !== "bgm" && Math.round(duration * 100) < 100) {
    return `${clampedAt.toFixed(2)}s / ${duration.toFixed(2)}s`;
  }
  return `${formatClockSeconds(clampedAt)} / ${formatSoundDuration(duration, kind)}`;
};

const splitTitleAndCreator = (
  item: Pick<LibraryItem, "name" | "title">,
): { title: string; creator?: string } => {
  const cached = splitTitleCache.get(item);
  if (cached && cached.name === item.name && cached.title === item.title) return cached.value;
  const raw = item.title?.trim();
  let value: { title: string; creator?: string };
  if (!raw) {
    const cleaned = item.name.replace(/^(?:bgm|sfx)-/i, "");
    value = { title: sentenceSlug(cleaned || item.name) };
  } else {
    const emDash = raw.indexOf(" — ");
    value =
      emDash > 0
        ? {
            title: raw.slice(0, emDash).trim(),
            creator: raw.slice(emDash + 3).trim() || undefined,
          }
        : { title: raw };
  }
  splitTitleCache.set(item, { name: item.name, title: item.title, value });
  return value;
};

const itemSearchIndex = (x: LibraryItem): string => {
  const hit = searchIndexCache.get(x);
  if (hit !== undefined) return hit;
  const tokens = words(
    `${x.name} ${x.family ?? ""} ${x.title ?? ""} ${x.for ?? ""} ${x.category ?? ""} ${x.source ?? ""} ${sourceTitle(sourceOf(x))}`,
  );
  const hay = tokens.length ? ` ${tokens.join(" ")}` : "";
  searchIndexCache.set(x, hay);
  return hay;
};

export const itemSearchTokens = (x: LibraryItem): readonly string[] => {
  const hay = itemSearchIndex(x);
  return hay ? hay.slice(1).split(" ") : [];
};

export interface LibraryKitOverlay {
  displayName?: string;
  tags?: readonly string[];
  note?: string;
}

export const extractLibrarySearchDoc = (
  x: LibraryItem,
  kit?: LibraryKitOverlay,
): AudioSearchDocument => {
  const displayTitle = displayTitleOf(x);
  const rawTitle = x.title?.trim() ?? "";
  const baseTitle = !rawTitle
    ? displayTitle
    : rawTitle.toLowerCase().includes(displayTitle.toLowerCase())
      ? rawTitle
      : `${displayTitle} ${rawTitle}`;
  const customName = kit?.displayName?.trim() ?? "";
  const title = !customName
    ? baseTitle
    : baseTitle.toLowerCase().includes(customName.toLowerCase())
      ? baseTitle
      : `${customName} ${baseTitle}`;
  const id = x.family && x.family !== x.name ? `${x.name} ${x.family}` : x.name;
  const cat = x.category?.trim() ?? "";
  const catLabel = cat ? catTitle(cat) : "";
  const category = !cat
    ? ""
    : catLabel.toLowerCase() === cat.toLowerCase()
      ? cat
      : `${cat} ${catLabel}`;
  const src = sourceOf(x);
  const srcLabel = sourceTitle(src);
  const rawSrc = x.source?.trim() ?? "";
  let srcStr = "";
  if (rawSrc) {
    srcStr = rawSrc;
    const rawLow = rawSrc.toLowerCase();
    if (src && src.toLowerCase() !== rawLow) srcStr += ` ${src}`;
    if (srcLabel && srcLabel.toLowerCase() !== rawLow && srcLabel.toLowerCase() !== src.toLowerCase()) {
      srcStr += ` ${srcLabel}`;
    }
  } else if (src) {
    srcStr = srcLabel && srcLabel.toLowerCase() !== src.toLowerCase() ? `${src} ${srcLabel}` : src;
  } else {
    srcStr = srcLabel;
  }
  const note = kit?.note?.trim() ?? "";
  const forStr = x.for ?? "";
  const description = forStr && note ? `${forStr} ${note}` : forStr || note;
  return {
    title,
    id,
    category,
    tags: kit?.tags,
    description,
    source: srcStr,
  };
};

const extractPlainLibrarySearchDoc = (x: LibraryItem): AudioSearchDocument =>
  extractLibrarySearchDoc(x);

export const warmSearchTokens = (
  items: readonly LibraryItem[],
  startIndex = 0,
  batchSize = 600,
): number => {
  const start = Math.max(0, startIndex);
  const end = Math.min(items.length, start + Math.max(1, batchSize));
  for (let i = start; i < end; i++) {
    itemSearchIndex(items[i]!);
  }
  if (end >= items.length && items.length > 0) {
    warmAudioSearchIndex(items, extractPlainLibrarySearchDoc);
  }
  return end;
};

const fastDisplayTitleOf = (item: Pick<LibraryItem, "name" | "title">): string => {
  const raw = item.title?.trim();
  if (raw && !raw.includes(" — ")) return raw;
  return splitTitleAndCreator(item).title;
};

export const displayTitleOf = (item: Pick<LibraryItem, "name" | "title">): string =>
  fastDisplayTitleOf(item);

export const itemVariantTitle = (item: Pick<LibraryItem, "name" | "title" | "variant">): string => {
  const base = displayTitleOf(item);
  return item.variant !== undefined ? `${base} #${item.variant}` : base;
};

const cardSourceLabel = (id: string): string => (id === "minecraft" ? "Vanilla" : sourceTitle(id));

export const soundCardText = (
  item: Pick<LibraryItem, "name" | "seconds" | "title" | "category" | "source" | "variant">,
  kind: SoundKind,
  opts: { showCategory: boolean; showSource: boolean; showVariant?: boolean },
): { title: string; subtitle: string; duration: string; meta: string } => {
  const { title: baseTitle, creator } = splitTitleAndCreator(item);
  const title =
    opts.showVariant && item.variant !== undefined ? `${baseTitle} #${item.variant}` : baseTitle;
  const duration = formatSoundDuration(item.seconds, kind);
  const subParts: string[] = [];
  if (creator) {
    subParts.push(creator);
    if (opts.showCategory && item.category) subParts.push(catTitle(item.category));
  } else {
    if (opts.showCategory && item.category) subParts.push(catTitle(item.category));
    if (opts.showSource) subParts.push(cardSourceLabel(sourceOf(item)));
  }
  const subtitle = subParts.join(" · ");
  const meta = subtitle ? `${subtitle} · ${duration}` : duration;
  return { title, subtitle, duration, meta };
};

export const CONTENT_ID_NOTE =
  "YouTube Content ID: an upload gets a claim (dispute it with the licence certificate)";

export const soundCardDetail = (
  item: Pick<
    LibraryItem,
    "name" | "title" | "for" | "source" | "license" | "origin" | "variant" | "contentId" | "kind"
  >,
): string => {
  const hit = cardDetailCache.get(item);
  if (hit !== undefined) return hit;
  const originLabel = originTitle(originOf(item));
  const srcLabel = item.license
    ? `${sourceTitle(sourceOf(item))} (${item.license})`
    : sourceTitle(sourceOf(item));
  const cleanBase = cleanAudioTitle(item.title ?? displayTitleOf(item), {
    mc: item.kind === "mc",
  });
  const fullTitle = item.variant !== undefined ? `${cleanBase} #${item.variant}` : cleanBase;
  const parts = [
    fullTitle,
    item.for,
    `${originLabel} · ${srcLabel}`,
    item.contentId && CONTENT_ID_NOTE,
    `ID: ${item.name}`,
  ].filter(Boolean);
  const value = parts.join(" — ");
  cardDetailCache.set(item, value);
  return value;
};

const sourceTier = (item: Pick<LibraryItem, "name" | "source" | "origin" | "kind">): number => {
  const src = sourceOf(item);
  if (src === "film") return originOf(item) === "synth" ? 1 : 0;
  if (originOf(item) === "synth") return 4;
  if ((item.kind === "mc" || item.name.startsWith("mc-")) && src !== "minecraft") return 3;
  return 2;
};

export const compareVariants = (
  a: Pick<LibraryItem, "name" | "variant">,
  b: Pick<LibraryItem, "name" | "variant">,
): number => {
  if (a.variant !== undefined && b.variant !== undefined && a.variant !== b.variant) {
    return a.variant - b.variant;
  }
  return compareNaturalFast(a.name, b.name);
};

const familyKeyOf = (item: Pick<LibraryItem, "name" | "family">): string =>
  item.family ? `family:${item.family}` : `name:${item.name}`;

const countDistinctFamilies = (items: readonly Pick<LibraryItem, "name" | "family">[]): number => {
  const seen = new Set<string>();
  for (const item of items) seen.add(familyKeyOf(item));
  return seen.size;
};

export const sortLibraryItems = <
  T extends Pick<
    LibraryItem,
    "name" | "title" | "source" | "origin" | "variant" | "kind" | "contentId" | "importedAt"
  >,
>(
  items: readonly T[],
  newestImportsFirst = false,
): T[] => {
  if (items.length <= 1) return [...items];
  const decorated = Array.from({ length: items.length }, (_, i) => {
    const item = items[i]!;
    return { item, tier: sourceTier(item), title: fastDisplayTitleOf(item) };
  });
  decorated.sort((a, b) => {
    if (newestImportsFirst) {
      const byImport = (b.item.importedAt ?? 0) - (a.item.importedAt ?? 0);
      if (byImport) return byImport;
    }
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (!a.item.contentId !== !b.item.contentId) return a.item.contentId ? 1 : -1;
    const byTitle = compareNaturalFast(a.title, b.title);
    return byTitle !== 0 ? byTitle : compareVariants(a.item, b.item);
  });
  return Array.from({ length: decorated.length }, (_, i) => decorated[i]!.item);
};

export const groupLibraryFamilies = <T extends Pick<LibraryItem, "name" | "family" | "variant">>(
  items: readonly T[],
): LibraryGroup<T>[] => {
  const cached = groupedFamiliesCache.get(items as readonly object[]);
  if (cached && cached.length === items.length) {
    return cached.value as LibraryGroup<T>[];
  }
  const byFamily = new Map<string, LibraryGroup<T>>();
  const byName = new Map<string, LibraryGroup<T>>();
  const groups: LibraryGroup<T>[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (item.family) {
      let group = byFamily.get(item.family);
      if (!group) {
        group = { key: `family:${item.family}`, primary: item, variants: [item] };
        byFamily.set(item.family, group);
        groups.push(group);
      } else {
        group.variants.push(item);
      }
    } else {
      let group = byName.get(item.name);
      if (!group) {
        group = { key: `name:${item.name}`, primary: item, variants: [item] };
        byName.set(item.name, group);
        groups.push(group);
      } else {
        group.variants.push(item);
      }
    }
  }
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i]!;
    if (group.variants.length > 1) {
      group.variants.sort(compareVariants);
      group.primary = group.variants[0]!;
    }
  }
  groupedFamiliesCache.set(items as readonly object[], {
    length: items.length,
    value: groups as LibraryGroup<unknown>[],
  });
  return groups;
};

const hashShuffleKey = (key: string, seed: number): number => {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
};

export const shuffleLibraryGroups = <T extends { key: string }>(
  groups: readonly T[],
  seed: number,
): T[] => {
  if (groups.length <= 1) return [...groups];
  return groups
    .map((group) => ({ group, rank: hashShuffleKey(group.key, seed) }))
    .sort((a, b) => a.rank - b.rank || SIMPLE_COLLATOR.compare(a.group.key, b.group.key))
    .map((entry) => entry.group);
};

export const soundFavoriteId = (
  activeId: string,
  variantIds: readonly string[],
  favoriteIds: ReadonlySet<string> | undefined,
) => variantIds.find((id) => favoriteIds?.has(id)) ?? activeId;

export const collapseSwapFamilies = <T extends Pick<LibraryItem, "name" | "family" | "variant">>(
  items: readonly T[],
  selectedName?: string,
): T[] =>
  groupLibraryFamilies(items).map(
    (g) => (selectedName && g.variants.find((v) => v.name === selectedName)) || g.primary,
  );

export const siblingsOf = <T extends Pick<LibraryItem, "name" | "family" | "variant">>(
  allItems: readonly T[],
  current: T | undefined,
): T[] => {
  if (!current) return [];
  if (!current.family) return [current];
  const siblings = allItems.filter((x) => x.family === current.family);
  return siblings.length > 1 ? [...siblings].sort(compareVariants) : [current];
};

const categoryLeaves = (
  items: readonly LibraryItem[],
  matches: (item: LibraryItem) => boolean = () => true,
  knownCategories?: readonly string[],
  itemFid?: Map<LibraryItem, number>,
  famCount?: number,
): NavLeaf[] => {
  if (itemFid && famCount !== undefined && (!knownCategories || knownCategories.length <= 32)) {
    const catIds: string[] = [];
    const catIndex = new Map<string, number>();
    if (knownCategories) {
      for (let i = 0; i < knownCategories.length; i++) {
        const c = knownCategories[i]!;
        catIndex.set(c, catIds.length);
        catIds.push(c);
      }
    }
    allocFamBitBuf(famCount);
    let allCount = 0;
    const catCounts = Array.from({ length: Math.max(32, catIds.length) }, () => 0);
    let overflowSet: Map<string, Set<string>> | null = null;
    for (let i = 0; i < items.length; i++) {
      const x = items[i]!;
      const cat = x.category;
      let cIdx = -1;
      if (cat) {
        const hit = catIndex.get(cat);
        if (hit !== undefined) {
          cIdx = hit;
        } else if (!knownCategories) {
          cIdx = catIds.length;
          catIndex.set(cat, cIdx);
          catIds.push(cat);
          if (cIdx >= catCounts.length) catCounts.push(0);
        }
      }
      if (!matches(x)) continue;
      const fid = itemFid.get(x);
      if (fid === undefined) continue;
      if (famAllStampBuf[fid] === 0) {
        famAllStampBuf[fid] = 1;
        allCount += 1;
      }
      if (!cat || cIdx === -1) continue;
      if (cIdx < 32) {
        const bit = (1 << cIdx) >>> 0;
        if ((famStampBuf[fid]! & bit) === 0) {
          famStampBuf[fid] = (famStampBuf[fid]! | bit) >>> 0;
          catCounts[cIdx] += 1;
        }
      } else {
        if (!overflowSet) overflowSet = new Map();
        let s = overflowSet.get(cat);
        if (!s) {
          s = new Set();
          overflowSet.set(cat, s);
        }
        s.add(familyKeyOf(x));
      }
    }
    const leaves = catIds
      .map((id, idx) => ({
        id,
        title: catTitle(id),
        count: idx < 32 ? catCounts[idx]! : (overflowSet?.get(id)?.size ?? 0),
      }))
      .sort((a, b) => compareNaturalFast(a.title, b.title));
    return [{ id: ALL, title: "All", count: allCount }, ...leaves];
  }
  const all = new Set<string>();
  const byCat = new Map<string, Set<string>>();
  if (knownCategories) {
    for (let i = 0; i < knownCategories.length; i++) {
      byCat.set(knownCategories[i]!, new Set());
    }
  }
  for (let i = 0; i < items.length; i++) {
    const x = items[i]!;
    if (!knownCategories && x.category && !byCat.has(x.category)) byCat.set(x.category, new Set());
    if (!matches(x)) continue;
    const key = familyKeyOf(x);
    all.add(key);
    if (!x.category) continue;
    let bucket = byCat.get(x.category);
    if (!bucket) {
      bucket = new Set();
      byCat.set(x.category, bucket);
    }
    bucket.add(key);
  }
  return [
    { id: ALL, title: "All", count: all.size },
    ...[...byCat.keys()]
      .map((id) => ({ id, title: catTitle(id), count: byCat.get(id)!.size }))
      .sort((a, b) => compareNaturalFast(a.title, b.title)),
  ];
};

export const indexTimelineSounds = (
  lanes: Pick<Lanes, "beds" | "sfx" | "narration"> | null,
  audibleName: (clip: Bed | OneShot) => string | null,
) => {
  const sounds = new Map<string, { kind: "bgm" | "sfx"; clips: ClipRef[] }>();
  if (!lanes) return sounds;
  for (const list of ["beds", "sfx"] as const) {
    lanes[list].forEach((clip, i) => {
      const name = audibleName(clip);
      if (!name || clip.name === lanes.narration || name === lanes.narration) return;
      const ref = { list, i };
      const existing = sounds.get(name);
      if (existing) existing.clips.push(ref);
      else sounds.set(name, { kind: list === "beds" ? "bgm" : "sfx", clips: [ref] });
    });
  }
  return sounds;
};

type CatalogBucket = SoundKind | "fav" | "kit" | "film";

const buildNavTreeInternal = (
  partition: ReturnType<typeof getCatalogPartition>,
  matchedSubset: readonly LibraryItem[] | null,
  matchedSet: ReadonlySet<LibraryItem> | null,
  useDefaultCache: boolean,
  favs: readonly string[],
  kindOf: (item: LibraryItem) => SoundKind,
  voiceCount: number,
  voiceSection: { count: number; leaves: readonly NavLeaf[] },
  matches: (item: LibraryItem, bucket: CatalogBucket) => boolean,
  coreKitIds: readonly string[],
): NavSection[] => {
  const { byName, itemFid, famCount, filmAll, byKindRaw, catIdsByKind, defaultKindSections } =
    partition;
  let filmItems: LibraryItem[];
  let bgm: LibraryItem[];
  let sfx: LibraryItem[];
  let mc: LibraryItem[];
  if (matchedSubset) {
    filmItems = [];
    bgm = [];
    sfx = [];
    mc = [];
    for (let i = 0; i < matchedSubset.length; i++) {
      const x = matchedSubset[i]!;
      if (sourceOf(x) === "film" && matches(x, "film")) filmItems.push(x);
      const k = kindOf(x);
      if (k === "bgm") bgm.push(x);
      else if (k === "mc") mc.push(x);
      else sfx.push(x);
    }
  } else {
    filmItems = [];
    for (let i = 0; i < filmAll.length; i++) {
      const x = filmAll[i]!;
      if (matches(x, "film")) filmItems.push(x);
    }
    bgm = byKindRaw.bgm;
    sfx = byKindRaw.sfx;
    mc = byKindRaw.mc;
  }
  const validFavs: string[] = [];
  for (let i = 0; i < favs.length; i++) {
    const fn = favs[i]!;
    const item = byName.get(fn);
    if (item && (!matchedSet || matchedSet.has(item)) && matches(item, "fav")) validFavs.push(fn);
  }
  const validKitItems: LibraryItem[] = [];
  if (coreKitIds.length > 0) {
    const seenKit = new Set<string>();
    for (let i = 0; i < coreKitIds.length; i++) {
      const id = coreKitIds[i]!;
      if (seenKit.has(id)) continue;
      const item = byName.get(id);
      if (item && (!matchedSet || matchedSet.has(item)) && matches(item, "kit")) {
        seenKit.add(id);
        validKitItems.push(item);
      }
    }
  }
  const favCount = validFavs.length;
  const kitCount = validKitItems.length > 0 ? countDistinctFamilies(validKitItems) : 0;
  const filmCount = filmItems.length > 0 ? countDistinctFamilies(filmItems) : 0;
  let uniqueYoursSounds = 0;
  if (validFavs.length > 0 || validKitItems.length > 0 || filmItems.length > 0) {
    const yoursSet = new Set<string>();
    for (let i = 0; i < validFavs.length; i++) {
      yoursSet.add(familyKeyOf(byName.get(validFavs[i]!)!));
    }
    for (let i = 0; i < validKitItems.length; i++) yoursSet.add(familyKeyOf(validKitItems[i]!));
    for (let i = 0; i < filmItems.length; i++) yoursSet.add(familyKeyOf(filmItems[i]!));
    uniqueYoursSounds = yoursSet.size;
  }
  const catalog = (
    id: SoundKind,
    title: string,
    one: string,
    entries: LibraryItem[],
  ): NavSection => {
    if (useDefaultCache) {
      const cached = defaultKindSections[id];
      if (cached) {
        return {
          ...cached,
          leaves: cached.leaves.map((l) => ({ ...l })),
        };
      }
      const leaves = categoryLeaves(entries, undefined, catIdsByKind[id], itemFid, famCount);
      const built: NavSection = { id, title, one, count: leaves[0]!.count, leaves };
      defaultKindSections[id] = built;
      return {
        ...built,
        leaves: built.leaves.map((l) => ({ ...l })),
      };
    }
    const leaves = categoryLeaves(
      entries,
      (item) => matches(item, id),
      catIdsByKind[id],
      itemFid,
      famCount,
    );
    return { id, title, one, count: leaves[0]!.count, leaves };
  };
  return [
    {
      id: "yours",
      title: "Yours",
      one: "sound",
      count: uniqueYoursSounds + voiceCount,
      leaves: [
        { id: "fav", title: "Favorites", count: favCount },
        { id: "kit", title: "Core Kit", count: kitCount },
        { id: "voice", title: "Voiceover", count: voiceCount },
        { id: "film", title: "Film files", count: filmCount },
        { id: "timeline", title: "On timeline", count: 0 },
      ],
    },
    catalog("bgm", "Music", "music track", bgm),
    catalog("sfx", "Sound effects", "sound effect", sfx),
    catalog("mc", "Minecraft", "Minecraft sound", mc),
    {
      id: "voices",
      title: "Voices",
      one: "voice",
      count: voiceSection.count,
      leaves: voiceSection.leaves.length
        ? [...voiceSection.leaves]
        : [{ id: ALL, title: "All", count: 0 }],
    },
  ];
};

export const buildNavTree = (
  items: readonly LibraryItem[],
  favs: readonly string[],
  kindOf: (item: LibraryItem) => SoundKind,
  voiceCount = 0,
  voiceSection: { count: number; leaves: readonly NavLeaf[] } = { count: 0, leaves: [] },
  matches: (item: LibraryItem, bucket: CatalogBucket) => boolean = () => true,
  coreKitIds: readonly string[] = [],
): NavSection[] =>
  buildNavTreeInternal(
    getCatalogPartition(items, kindOf),
    null,
    null,
    false,
    favs,
    kindOf,
    voiceCount,
    voiceSection,
    matches,
    coreKitIds,
  );

export const stepNavHeader = (
  current: NavPick,
  open: OpenGroups,
  clicked: NavGroupId,
  tree: readonly NavSection[],
): { nav: NavPick; open: OpenGroups } => {
  if (current.group === clicked) {
    return { nav: current, open: { ...open, [clicked]: !open[clicked] } };
  }
  const singleOpen: OpenGroups = {
    yours: false,
    bgm: false,
    sfx: false,
    mc: false,
    voices: false,
    [clicked]: true,
  };
  const section = tree.find((s) => s.id === clicked);
  if (clicked === "yours") {
    const favCount = section?.leaves.find((l) => l.id === "fav")?.count ?? 0;
    const kitCount = section?.leaves.find((l) => l.id === "kit")?.count ?? 0;
    const voiceCount = section?.leaves.find((l) => l.id === "voice")?.count ?? 0;
    const filmCount = section?.leaves.find((l) => l.id === "film")?.count ?? 0;
    const leaf: YoursLeaf =
      favCount > 0
        ? "fav"
        : kitCount > 0
          ? "kit"
          : voiceCount > 0
            ? "voice"
            : filmCount > 0
              ? "film"
              : "fav";
    return { nav: { group: "yours", leaf }, open: singleOpen };
  }
  return { nav: { group: clicked, leaf: ALL }, open: singleOpen };
};

export const originOptions = (
  items: readonly LibraryItem[],
  itemFid?: Map<LibraryItem, number>,
  famCount?: number,
): OriginOption[] => {
  if (!items.length) return [];
  const cached = originOptionsCache.get(items);
  if (cached && cached.length === items.length) return cached.value;
  let allCount = 0;
  let realCount = 0;
  let synthCount = 0;
  let unknownCount = 0;
  if (itemFid && famCount !== undefined) {
    allocFamBitBuf(famCount);
    for (let i = 0; i < items.length; i++) {
      const x = items[i]!;
      const fid = itemFid.get(x);
      if (fid === undefined) continue;
      if ((famStampBuf[fid]! & 1) === 0) {
        famStampBuf[fid] = (famStampBuf[fid]! | 1) >>> 0;
        allCount += 1;
      }
      const o = originOf(x);
      const bit = o === "synth" ? 4 : o === "unknown" ? 8 : 2;
      if ((famStampBuf[fid]! & bit) === 0) {
        famStampBuf[fid] = (famStampBuf[fid]! | bit) >>> 0;
        if (bit === 4) synthCount += 1;
        else if (bit === 8) unknownCount += 1;
        else realCount += 1;
      }
    }
  } else {
    const all = new Set<string>();
    const real = new Set<string>();
    const synth = new Set<string>();
    const unknown = new Set<string>();
    for (let i = 0; i < items.length; i++) {
      const x = items[i]!;
      const key = familyKeyOf(x);
      all.add(key);
      const o = originOf(x);
      if (o === "synth") synth.add(key);
      else if (o === "unknown") unknown.add(key);
      else real.add(key);
    }
    allCount = all.size;
    realCount = real.size;
    synthCount = synth.size;
    unknownCount = unknown.size;
  }
  const value: OriginOption[] = [
    { id: ALL, title: originTitle(ALL), count: allCount },
    { id: "real", title: originTitle("real"), count: realCount },
    { id: "synth", title: originTitle("synth"), count: synthCount },
    ...(unknownCount
      ? [{ id: "unknown" as const, title: originTitle("unknown"), count: unknownCount }]
      : []),
  ];
  originOptionsCache.set(items, { length: items.length, value });
  return value;
};

export const editionOptions = (
  items: readonly LibraryItem[],
  itemFid?: Map<LibraryItem, number>,
  famCount?: number,
): EditionOption[] => {
  if (!items.length) return [];
  const cached = editionOptionsCache.get(items);
  if (cached && cached.length === items.length) return cached.value;
  let allCount = 0;
  let vanillaCount = 0;
  let moddedCount = 0;
  if (itemFid && famCount !== undefined) {
    allocFamBitBuf(famCount);
    for (let i = 0; i < items.length; i++) {
      const x = items[i]!;
      const fid = itemFid.get(x);
      if (fid === undefined) continue;
      if ((famStampBuf[fid]! & 1) === 0) {
        famStampBuf[fid] = (famStampBuf[fid]! | 1) >>> 0;
        allCount += 1;
      }
      const bit = editionOf(x) === "vanilla" ? 2 : 4;
      if ((famStampBuf[fid]! & bit) === 0) {
        famStampBuf[fid] = (famStampBuf[fid]! | bit) >>> 0;
        if (bit === 2) vanillaCount += 1;
        else moddedCount += 1;
      }
    }
  } else {
    const all = new Set<string>();
    const vanilla = new Set<string>();
    const modded = new Set<string>();
    for (let i = 0; i < items.length; i++) {
      const x = items[i]!;
      const key = familyKeyOf(x);
      all.add(key);
      if (editionOf(x) === "vanilla") vanilla.add(key);
      else modded.add(key);
    }
    allCount = all.size;
    vanillaCount = vanilla.size;
    moddedCount = modded.size;
  }
  const value: EditionOption[] = [
    { id: ALL, title: editionTitle(ALL), count: allCount },
    { id: "vanilla", title: editionTitle("vanilla"), count: vanillaCount },
    { id: "modded", title: editionTitle("modded"), count: moddedCount },
  ];
  editionOptionsCache.set(items, { length: items.length, value });
  return value;
};

export const sourceOptions = (
  items: readonly LibraryItem[],
  activeSource = ALL,
  itemFid?: Map<LibraryItem, number>,
  famCount?: number,
): SourceOption[] => {
  let cached = sourceOptionsCache.get(items);
  if (cached && cached.length === items.length) {
    const hit = cached.byActive.get(activeSource);
    if (hit) return hit;
  } else {
    cached = { length: items.length, byActive: new Map() };
    sourceOptionsCache.set(items, cached);
  }
  let allCount = 0;
  const counts = new Map<string, number>();
  if (itemFid && famCount !== undefined) {
    const srcIdx = new Map<string, number>();
    const srcOrder: string[] = [];
    const overflowSet = new Map<string, Set<string>>();
    allocFamBitBuf(famCount);
    for (let i = 0; i < items.length; i++) {
      const x = items[i]!;
      const fid = itemFid.get(x);
      if (fid === undefined) continue;
      if (famAllStampBuf[fid] === 0) {
        famAllStampBuf[fid] = 1;
        allCount += 1;
      }
      const s = sourceOf(x);
      let sIdx = srcIdx.get(s);
      if (sIdx === undefined) {
        sIdx = srcOrder.length;
        srcIdx.set(s, sIdx);
        srcOrder.push(s);
        counts.set(s, 0);
      }
      if (sIdx < 32) {
        const bit = (1 << sIdx) >>> 0;
        if ((famStampBuf[fid]! & bit) === 0) {
          famStampBuf[fid] = (famStampBuf[fid]! | bit) >>> 0;
          counts.set(s, counts.get(s)! + 1);
        }
      } else {
        let bucket = overflowSet.get(s);
        if (!bucket) {
          bucket = new Set();
          overflowSet.set(s, bucket);
        }
        bucket.add(familyKeyOf(x));
      }
    }
    for (const [s, bucket] of overflowSet) counts.set(s, bucket.size);
  } else {
    const all = new Set<string>();
    const bySource = new Map<string, Set<string>>();
    for (let i = 0; i < items.length; i++) {
      const x = items[i]!;
      const key = familyKeyOf(x);
      all.add(key);
      const s = sourceOf(x);
      let seen = bySource.get(s);
      if (!seen) {
        seen = new Set<string>();
        bySource.set(s, seen);
      }
      seen.add(key);
    }
    allCount = all.size;
    for (const [s, seen] of bySource) counts.set(s, seen.size);
  }
  if (activeSource !== ALL && !counts.has(activeSource)) {
    counts.set(activeSource, 0);
  }
  const value: SourceOption[] =
    counts.size <= 1 && activeSource === ALL
      ? []
      : [
          { id: ALL, title: "All sources", count: allCount },
          ...[...counts.keys()]
            .sort((a, b) => {
              const ia = SOURCE_ORDER.indexOf(a);
              const ib = SOURCE_ORDER.indexOf(b);
              if (ia !== ib) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
              const byCount = (counts.get(b) ?? 0) - (counts.get(a) ?? 0);
              return byCount !== 0 ? byCount : SIMPLE_COLLATOR.compare(a, b);
            })
            .map((id) => ({ id, title: sourceTitle(id), count: counts.get(id)! })),
        ];
  cached.byActive.set(activeSource, value);
  return value;
};

export const searchPlaceholder = (nav: NavPick): string => {
  if (nav.group === "bgm") return "Search music";
  if (nav.group === "sfx") return "Search sound effects";
  if (nav.group === "mc") return "Search Minecraft";
  if (nav.group === "voices") {
    return nav.leaf === "fav" ? "Search favorite voices" : "Search English voices";
  }
  if (nav.leaf === "voice") return "Search voiceover & script";
  if (nav.leaf === "timeline") return "Search timeline audio";
  if (nav.leaf === "kit") return "Search Core Kit";
  return nav.leaf === "fav" ? "Search favorites" : "Search film files";
};

export const categoryHeading = (nav: NavPick): string => {
  if (nav.group === "yours") {
    if (nav.leaf === "timeline") return "On timeline";
    if (nav.leaf === "kit") return "Core Kit";
    return nav.leaf === "fav" ? "Favorites" : nav.leaf === "voice" ? "Voiceover" : "Film files";
  }
  if (nav.group === "voices") {
    if (nav.leaf === ALL) return "All English voices";
    if (nav.leaf === "fav") return "Favorite voices";
    return voiceLeafTitle(nav.leaf);
  }
  if (nav.group === "mc") {
    return nav.leaf === ALL ? "All Minecraft" : (MC_HEADINGS[nav.leaf] ?? catTitle(nav.leaf));
  }
  if (nav.leaf === ALL) return nav.group === "bgm" ? "All music" : "All sound effects";
  return catTitle(nav.leaf);
};

const getNonNarrationItems = (
  items: readonly LibraryItem[],
  narrationName: string | null,
): readonly LibraryItem[] => {
  if (!narrationName) return items;
  const cached = narrationFilteredCache.get(items);
  if (cached && cached.length === items.length && cached.narrationName === narrationName) {
    return cached.items;
  }
  const filtered = items.filter((x) => x.name !== narrationName);
  narrationFilteredCache.set(items, { length: items.length, narrationName, items: filtered });
  return filtered;
};

const getOverlaySubset = (
  items: readonly LibraryItem[],
  kitItems: Readonly<Record<string, LibraryKitOverlay>>,
): readonly LibraryItem[] => {
  const cached = kitOverlaySubsetCache.get(items);
  if (cached && cached.kitItems === kitItems) return cached.overlayItems;
  const overlayItems: LibraryItem[] = [];
  if (Object.keys(kitItems).length > 0) {
    for (let i = 0; i < items.length; i++) {
      const x = items[i]!;
      if (!Object.hasOwn(kitItems, x.name)) continue;
      const ov = kitItems[x.name]!;
      if (ov.displayName?.trim() || ov.note?.trim() || (ov.tags && ov.tags.length > 0)) {
        overlayItems.push(x);
      }
    }
  }
  kitOverlaySubsetCache.set(items, { kitItems, overlayItems });
  return overlayItems;
};

const searchLibraryItems = (
  items: readonly LibraryItem[],
  query: string,
  kitItems?: Readonly<Record<string, LibraryKitOverlay>>,
): { matched: readonly LibraryItem[]; scores: ReadonlyMap<LibraryItem, number> | null } => {
  if (!tokenizeAudioText(query).length) return { matched: items, scores: null };
  if (kitItems && items.length <= 512) {
    const hits = searchAudioDocuments(
      items,
      query,
      (x) => extractLibrarySearchDoc(x, Object.hasOwn(kitItems, x.name) ? kitItems[x.name] : undefined),
      kitItems,
    );
    const matched: LibraryItem[] = Array.from({ length: hits.length });
    const scores = new Map<LibraryItem, number>();
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i]!;
      matched[i] = h.item;
      scores.set(h.item, h.score);
    }
    return { matched, scores };
  }
  const baseHits = searchAudioDocuments(items, query, extractPlainLibrarySearchDoc);
  const scores = new Map<LibraryItem, number>();
  const overlaySubset = kitItems ? getOverlaySubset(items, kitItems) : [];
  if (overlaySubset.length === 0) {
    const matched: LibraryItem[] = Array.from({ length: baseHits.length });
    for (let i = 0; i < baseHits.length; i++) {
      const h = baseHits[i]!;
      matched[i] = h.item;
      scores.set(h.item, h.score);
    }
    return { matched, scores };
  }
  for (let i = 0; i < baseHits.length; i++) {
    const h = baseHits[i]!;
    scores.set(h.item, h.score);
  }
  const ovHits = searchAudioDocuments(
    overlaySubset,
    query,
    (x) => extractLibrarySearchDoc(x, kitItems![x.name]),
    kitItems,
  );
  for (let i = 0; i < ovHits.length; i++) {
    const h = ovHits[i]!;
    const prev = scores.get(h.item);
    if (prev === undefined || h.score > prev) scores.set(h.item, h.score);
  }
  const matched = [...scores.keys()];
  if (ovHits.length > 0) {
    matched.sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0));
  }
  return { matched, scores };
};

export const sortLibraryItemsByScore = <
  T extends Pick<
    LibraryItem,
    "name" | "title" | "source" | "origin" | "variant" | "kind" | "contentId"
  >,
>(
  items: readonly T[],
  scores: ReadonlyMap<LibraryItem, number>,
): T[] => {
  if (items.length <= 1) return [...items];
  const decorated = Array.from({ length: items.length }, (_, i) => {
    const item = items[i]!;
    return {
      item,
      score: scores.get(item as unknown as LibraryItem) ?? 0,
      tier: sourceTier(item),
      title: fastDisplayTitleOf(item),
    };
  });
  decorated.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (!a.item.contentId !== !b.item.contentId) return a.item.contentId ? 1 : -1;
    const byTitle = compareNaturalFast(a.title, b.title);
    return byTitle !== 0 ? byTitle : compareVariants(a.item, b.item);
  });
  return Array.from({ length: decorated.length }, (_, i) => decorated[i]!.item);
};

const getCatalogPartition = (
  items: readonly LibraryItem[],
  kindOf: (item: LibraryItem) => SoundKind,
) => {
  const hit = sortedCatalogCache.get(items);
  if (hit && hit.length === items.length && hit.kindOf === kindOf) return hit;
  const byName = new Map<string, LibraryItem>();
  const itemFid = new Map<LibraryItem, number>();
  const famSlugIds = new Map<string, number>();
  const soloNameIds = new Map<string, number>();
  let nextFamId = 0;
  const filmAll: LibraryItem[] = [];
  const bgm: LibraryItem[] = [];
  const sfx: LibraryItem[] = [];
  const mc: LibraryItem[] = [];
  const bgmCats = new Set<string>();
  const sfxCats = new Set<string>();
  const mcCats = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    const x = items[i]!;
    const prevByName = byName.get(x.name);
    if (!prevByName) byName.set(x.name, x);
    let fid: number;
    if (x.family) {
      const fHit = famSlugIds.get(x.family);
      if (fHit !== undefined) {
        fid = fHit;
      } else {
        fid = nextFamId++;
        famSlugIds.set(x.family, fid);
      }
    } else if (prevByName) {
      const nHit = soloNameIds.get(x.name);
      if (nHit !== undefined) {
        fid = nHit;
      } else {
        const prevFid = !prevByName.family ? itemFid.get(prevByName) : undefined;
        fid = prevFid ?? nextFamId++;
        soloNameIds.set(x.name, fid);
      }
    } else {
      fid = nextFamId++;
    }
    itemFid.set(x, fid);
    if (sourceOf(x) === "film") filmAll.push(x);
    const k = kindOf(x);
    if (k === "bgm") {
      bgm.push(x);
      if (x.category) bgmCats.add(x.category);
    } else if (k === "mc") {
      mc.push(x);
      if (x.category) mcCats.add(x.category);
    } else {
      sfx.push(x);
      if (x.category) sfxCats.add(x.category);
    }
  }
  const entry = {
    length: items.length,
    kindOf,
    byName,
    itemFid,
    famCount: nextFamId,
    filmAll,
    byKindRaw: { bgm, sfx, mc },
    catIdsByKind: {
      bgm: [...bgmCats],
      sfx: [...sfxCats],
      mc: [...mcCats],
    },
    defaultKindSections: {} as Partial<Record<SoundKind, NavSection>>,
    byKindSorted: {} as Partial<Record<SoundKind, LibraryItem[]>>,
    emptyViews: new Map<string, CachedCatalogViewSlice>(),
  };
  sortedCatalogCache.set(items, entry);
  return entry;
};

const getSortedKindItems = (
  catalog: ReturnType<typeof getCatalogPartition>,
  kind: SoundKind,
): readonly LibraryItem[] => {
  const cached = catalog.byKindSorted[kind];
  if (cached) return cached;
  const sorted = sortLibraryItems(catalog.byKindRaw[kind], false);
  catalog.byKindSorted[kind] = sorted;
  return sorted;
};

export const sourceForLibraryGroup = (
  items: readonly LibraryItem[],
  group: NavGroupId,
  source: string,
  kindOf: (item: LibraryItem) => SoundKind,
  favs: ReadonlySet<string>,
  narrationName: string | null = null,
  coreKitIds?: ReadonlySet<string>,
) => {
  if (!source || source === ALL || group === "voices") return ALL;
  return items.some(
    (item) =>
      item.name !== narrationName &&
      sourceOf(item) === source &&
      (group === "yours"
        ? favs.has(item.name) || Boolean(coreKitIds?.has(item.name))
        : kindOf(item) === group),
  )
    ? source
    : ALL;
};

const matchesType = (
  item: LibraryItem,
  group: NavGroupId,
  origin: OriginFilter,
  edition: EditionFilter,
) =>
  group === "mc"
    ? edition === ALL || editionOf(item) === edition
    : origin === ALL || originOf(item) === origin;

export interface PreparedLibraryNavState {
  items: readonly LibraryItem[];
  matched: readonly LibraryItem[];
  matchedSet: ReadonlySet<LibraryItem> | null;
  matchedScores: ReadonlyMap<LibraryItem, number> | null;
  preSortedByScore: boolean;
  favs: readonly string[];
  favSet: ReadonlySet<string>;
  coreKitSet: ReadonlySet<string>;
  narrationName: string | null;
  kindOf: (item: LibraryItem) => SoundKind;
  tree: NavSection[];
}

export interface PrecomputedLibrarySearch {
  matched: readonly LibraryItem[];
  scores: ReadonlyMap<LibraryItem, number> | null;
  preSortedByScore?: boolean;
}

export const prepareLibraryNavState = ({
  items,
  favs,
  coreKitIds = [],
  kitItems,
  navGroup = ALL,
  origin = ALL,
  edition = ALL,
  source,
  query,
  kindOf,
  narrationName = null,
  voiceCount = 0,
  voiceSection,
  precomputedSearch = null,
}: {
  items: readonly LibraryItem[];
  favs: readonly string[];
  coreKitIds?: readonly string[];
  kitItems?: Readonly<Record<string, LibraryKitOverlay>>;
  navGroup?: NavGroupId | typeof ALL;
  origin?: OriginFilter;
  edition?: EditionFilter;
  source: string;
  query: string;
  kindOf: (item: LibraryItem) => SoundKind;
  narrationName?: string | null;
  voiceCount?: number;
  voiceSection?: { count: number; leaves: readonly NavLeaf[] };
  precomputedSearch?: PrecomputedLibrarySearch | null;
}): PreparedLibraryNavState => {
  const soundItems = getNonNarrationItems(items, narrationName);
  const partition = getCatalogPartition(soundItems, kindOf);
  let matched: readonly LibraryItem[];
  let matchedScores: ReadonlyMap<LibraryItem, number> | null;
  let preSortedByScore = false;
  if (precomputedSearch && query.trim()) {
    matched = narrationName
      ? precomputedSearch.matched.filter((x) => x.name !== narrationName)
      : precomputedSearch.matched;
    matchedScores = precomputedSearch.scores;
    preSortedByScore = Boolean(precomputedSearch.preSortedByScore);
  } else {
    const res = searchLibraryItems(soundItems, query, kitItems);
    matched = res.matched;
    matchedScores = res.scores;
  }
  const matchedSet = matchedScores === null ? null : new Set(matched);
  const favSet = new Set(favs);
  const coreKitSet = new Set(coreKitIds);
  const sourceFor = (group: NavGroupId) => {
    if (!source || source === ALL || group === "voices") return ALL;
    if (navGroup === group) return source;
    if (group === "yours") {
      return sourceForLibraryGroup(soundItems, group, source, kindOf, favSet, null, coreKitSet);
    }
    const kindItems = partition.byKindRaw[group];
    for (let i = 0; i < kindItems.length; i++) {
      if (sourceOf(kindItems[i]!) === source) return source;
    }
    return ALL;
  };
  const groupSources = {
    yours: sourceFor("yours"),
    bgm: sourceFor("bgm"),
    sfx: sourceFor("sfx"),
    mc: sourceFor("mc"),
  };
  const useDefaultCache =
    matchedSet === null &&
    origin === ALL &&
    edition === ALL &&
    groupSources.bgm === ALL &&
    groupSources.sfx === ALL &&
    groupSources.mc === ALL;
  const tree = buildNavTreeInternal(
    partition,
    matchedSet ? matched : null,
    matchedSet,
    useDefaultCache,
    favs,
    kindOf,
    voiceCount,
    voiceSection ?? { count: 0, leaves: [] },
    (item, bucket) => {
      const group = bucket === "fav" || bucket === "kit" || bucket === "film" ? "yours" : bucket;
      const groupSource = bucket === "film" ? ALL : groupSources[group];
      return (
        matchesType(item, group, origin, edition) &&
        (groupSource === ALL || sourceOf(item) === groupSource)
      );
    },
    coreKitIds,
  );
  return {
    items,
    matched,
    matchedSet,
    matchedScores,
    preSortedByScore,
    favs,
    favSet,
    coreKitSet,
    narrationName,
    kindOf,
    tree,
  };
};

export const selectLibraryView = (
  prepared: PreparedLibraryNavState,
  {
    nav,
    origin = ALL,
    edition = ALL,
    source,
    skipFilterCounts = false,
  }: {
    nav: NavPick;
    origin?: OriginFilter;
    edition?: EditionFilter;
    source: string;
    skipFilterCounts?: boolean;
  },
) => {
  const {
    tree,
    matched,
    matchedSet,
    matchedScores,
    preSortedByScore,
    favs,
    favSet,
    coreKitSet,
    narrationName,
    kindOf,
    items,
  } = prepared;
  const section = tree.find((s) => s.id === nav.group)!;
  const keepLeaf = nav.group === "yours" || nav.group === "voices";
  const validLeaf = keepLeaf || section.leaves.some((l) => l.id === nav.leaf) ? nav.leaf : ALL;
  const activeNav: NavPick = keepLeaf ? nav : { group: nav.group, leaf: validLeaf };

  const isTimeline = activeNav.group === "yours" && activeNav.leaf === "timeline";
  const isCatalogGroup =
    activeNav.group === "bgm" || activeNav.group === "sfx" || activeNav.group === "mc";
  let emptyCache: Map<string, CachedCatalogViewSlice> | null = null;
  let emptyCacheKey = "";
  if (isCatalogGroup && !matchedSet) {
    const catalog = getCatalogPartition(items, kindOf);
    emptyCache = catalog.emptyViews;
    emptyCacheKey = `${narrationName ?? ""}\0${activeNav.group}\0${activeNav.leaf}\0${origin}\0${edition}\0${source}`;
    const hit = emptyCache.get(emptyCacheKey);
    if (hit) {
      const elsewhere = tree.filter((s) => s.id !== activeNav.group && s.count > 0);
      return {
        tree,
        activeNav,
        ...hit,
        elsewhere,
      };
    }
  }
  let scoped: readonly LibraryItem[];
  let preSorted = false;
  if (activeNav.group === "voices") {
    scoped = [];
  } else if (activeNav.group === "yours") {
    if (activeNav.leaf === "voice" || isTimeline) {
      scoped = [];
    } else if (activeNav.leaf === "fav") {
      const matchedFavByName = new Map<string, LibraryItem>();
      if (favSet.size > 0) {
        for (let i = 0; i < matched.length; i++) {
          const x = matched[i]!;
          if (favSet.has(x.name)) matchedFavByName.set(x.name, x);
        }
      }
      const out: LibraryItem[] = [];
      for (let i = favs.length - 1; i >= 0; i--) {
        const hit = matchedFavByName.get(favs[i]!);
        if (hit !== undefined) out.push(hit);
      }
      scoped = out;
    } else if (activeNav.leaf === "kit") {
      scoped = coreKitSet.size > 0 ? matched.filter((x) => coreKitSet.has(x.name)) : [];
    } else {
      scoped = matched.filter((x) => sourceOf(x) === "film");
    }
  } else {
    const leafFilter = activeNav.leaf !== ALL ? activeNav.leaf : null;
    if (matchedSet) {
      const out: LibraryItem[] = [];
      for (let i = 0; i < matched.length; i++) {
        const x = matched[i]!;
        if (narrationName && x.name === narrationName) continue;
        if (kindOf(x) !== activeNav.group) continue;
        if (leafFilter && x.category !== leafFilter) continue;
        out.push(x);
      }
      scoped = out;
    } else {
      const catalog = getCatalogPartition(items, kindOf);
      const sortedKind = getSortedKindItems(catalog, activeNav.group);
      if (!narrationName && !leafFilter) {
        scoped = sortedKind;
      } else {
        const out: LibraryItem[] = [];
        for (let i = 0; i < sortedKind.length; i++) {
          const x = sortedKind[i]!;
          if (narrationName && x.name === narrationName) continue;
          if (leafFilter && x.category !== leafFilter) continue;
          out.push(x);
        }
        scoped = out;
      }
    }
    preSorted = true;
  }

  const isMc = activeNav.group === "mc";
  const activeOrigin: OriginFilter =
    !isTimeline && !isMc && (origin === "real" || origin === "synth" || origin === "unknown")
      ? origin
      : ALL;
  const catalogRef = getCatalogPartition(getNonNarrationItems(items, narrationName), kindOf);
  const canSkipFilterCounts =
    skipFilterCounts &&
    !emptyCache &&
    activeOrigin === ALL &&
    edition === ALL &&
    (!source || source === ALL);
  const origins: OriginOption[] =
    isMc || isTimeline
      ? []
      : scoped.length
        ? canSkipFilterCounts
          ? [{ id: ALL, title: originTitle(ALL), count: scoped.length }]
          : originOptions(scoped, catalogRef.itemFid, catalogRef.famCount)
        : activeOrigin !== ALL
          ? [
              { id: ALL, title: originTitle(ALL), count: 0 },
              { id: "real", title: originTitle("real"), count: 0 },
              { id: "synth", title: originTitle("synth"), count: 0 },
              ...(activeOrigin === "unknown"
                ? [{ id: "unknown" as const, title: originTitle("unknown"), count: 0 }]
                : []),
            ]
          : [];
  const activeEdition: EditionFilter =
    isMc && (edition === "vanilla" || edition === "modded") ? edition : ALL;
  const editions: EditionOption[] = !isMc
    ? []
    : scoped.length
      ? canSkipFilterCounts
        ? [{ id: ALL, title: editionTitle(ALL), count: scoped.length }]
        : editionOptions(scoped, catalogRef.itemFid, catalogRef.famCount)
      : activeEdition !== ALL
        ? [
            { id: ALL, title: editionTitle(ALL), count: 0 },
            { id: "vanilla", title: editionTitle("vanilla"), count: 0 },
            { id: "modded", title: editionTitle("modded"), count: 0 },
          ]
        : [];

  const byFirstFilter =
    activeOrigin === ALL && activeEdition === ALL
      ? scoped
      : scoped.filter((x) => matchesType(x, activeNav.group, activeOrigin, activeEdition));
  const noSourceFilter =
    isTimeline ||
    (activeNav.group === "yours" && (activeNav.leaf === "film" || activeNav.leaf === "voice"));
  const activeSource = noSourceFilter || !source || source === ALL ? ALL : source;
  const sources =
    noSourceFilter || canSkipFilterCounts
      ? []
      : sourceOptions(byFirstFilter, activeSource, catalogRef.itemFid, catalogRef.famCount);
  const bySource =
    activeSource === ALL
      ? byFirstFilter
      : byFirstFilter.filter((x) => sourceOf(x) === activeSource);
  const keepOrder = activeNav.group === "yours" && activeNav.leaf === "fav";
  const filmFiles = activeNav.group === "yours" && activeNav.leaf === "film";
  const shown = matchedScores
    ? preSortedByScore && !keepOrder && !filmFiles
      ? bySource
      : sortLibraryItemsByScore(bySource, matchedScores)
    : keepOrder || (preSorted && !filmFiles)
      ? bySource
      : sortLibraryItems(bySource, filmFiles);

  if (emptyCache) {
    if (emptyCache.size >= EMPTY_VIEW_CACHE_LIMIT) emptyCache.clear();
    emptyCache.set(emptyCacheKey, {
      origins,
      activeOrigin,
      editions,
      activeEdition,
      sources,
      activeSource,
      shown,
    });
  }

  const elsewhere = tree.filter((s) => s.id !== activeNav.group && s.count > 0);
  return {
    tree,
    activeNav,
    origins,
    activeOrigin,
    editions,
    activeEdition,
    sources,
    activeSource,
    shown,
    elsewhere,
  };
};

export const filterAndSortLibrary = ({
  items,
  favs,
  coreKitIds,
  kitItems,
  nav,
  origin = ALL,
  edition = ALL,
  source,
  query,
  kindOf,
  narrationName = null,
  voiceCount = 0,
  voiceSection,
}: {
  items: readonly LibraryItem[];
  favs: readonly string[];
  coreKitIds?: readonly string[];
  kitItems?: Readonly<Record<string, LibraryKitOverlay>>;
  nav: NavPick;
  origin?: OriginFilter;
  edition?: EditionFilter;
  source: string;
  query: string;
  kindOf: (item: LibraryItem) => SoundKind;
  narrationName?: string | null;
  voiceCount?: number;
  voiceSection?: { count: number; leaves: readonly NavLeaf[] };
}) =>
  selectLibraryView(
    prepareLibraryNavState({
      items,
      favs,
      coreKitIds,
      kitItems,
      navGroup: nav.group,
      origin,
      edition,
      source,
      query,
      kindOf,
      narrationName,
      voiceCount,
      voiceSection,
    }),
    { nav, origin, edition, source },
  );

export const timelineLibraryView = (
  sections: readonly NavSection[],
  items: readonly LibraryItem[],
  query: string,
  selected: boolean,
  selectedNames: readonly string[] | null = null,
) => {
  const scoped = selectedNames
    ? items.filter((item) => selectedNames.includes(item.name))
    : items;
  const { matched, scores } = searchLibraryItems(scoped, query);
  const tree = sections.map((section) =>
    section.id === "yours"
      ? {
          ...section,
          leaves: section.leaves.map((leaf) =>
            leaf.id === "timeline" ? { ...leaf, count: matched.length } : leaf,
          ),
        }
      : section,
  );
  const shown = selected
    ? scores
      ? sortLibraryItemsByScore(matched, scores)
      : sortLibraryItems(matched)
    : [];
  return { tree, shown };
};

const AUDIO_TITLE_ACRONYMS = new Set([
  "acp",
  "ai",
  "akm",
  "bgm",
  "bmg",
  "br",
  "cctv",
  "dj",
  "eq",
  "fps",
  "fx",
  "gpmg",
  "hd",
  "hk",
  "hud",
  "lmg",
  "lsw",
  "mc",
  "ms",
  "ost",
  "pzm",
  "sfx",
  "smg",
  "trg",
  "tv",
  "ui",
  "uk",
  "us",
  "usas",
  "usp",
  "vr",
]);

const AUDIO_TITLE_MINOR_WORDS = new Set([
  "a",
  "an",
  "and",
  "at",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
]);

const AUDIO_TITLE_TYPOS: Record<string, string> = {
  acess: "Access",
  clik: "Click",
  fuze: "Fuse",
  lofi: "Lo-Fi",
  mouthclicks: "Mouth Clicks",
  reto: "Retro",
  scifi: "Sci-Fi",
  typying: "Typing",
  flourescent: "Fluorescent",
  negativebeep: "Negative Beep",
  blastfurnace: "Blast Furnace",
  bonemeal: "Bone Meal",
  bowhit: "Bow Hit",
  chestclosed: "Chest · Closed",
  chestopen: "Chest · Open",
  clothsweep: "Cloth Sweep",
  copperpipe: "Copper Pipe",
  extrathick: "Extra Thick",
  hollowbase: "Hollow Base",
  hollowtop: "Hollow Top",
  irregularshape: "Irregular Shape",
  levelup: "Level Up",
  plasticdrawstring: "Plastic Drawstring",
  pvcpipe: "PVC Pipe",
  vinyltube: "Vinyl Tube",
};

const ORPHAN_STEM_SUFFIX_RE = /^(.+?\s+\S.*?)(?:,\s*[a-z]|\s+(?:x|m|v))$/i;
const DIGIT_SMASH_UNIT_RE =
  /^(?:khz|mhz|ghz|fps|bpm|rpm|mph|kbps|mbps|bit|bits|dbm|wav|mp3|ogg|flac|aif)$/i;

const normalizeCompoundAudioWord = (word: string): string | null => {
  if (!/[&/]/.test(word)) return null;
  const parts = word.split(/([&/])/);
  let changed = false;
  const out = parts.map((part, idx) => {
    if (part === "&" || part === "/") return part;
    if (!part) return part;
    const lower = part.toLowerCase();
    const typoFix = AUDIO_TITLE_TYPOS[lower];
    if (typoFix) {
      changed = true;
      return typoFix;
    }
    const touchesAmp = parts[idx - 1] === "&" || parts[idx + 1] === "&";
    if (AUDIO_TITLE_ACRONYMS.has(lower) || (touchesAmp && /^[a-z]$/i.test(part))) {
      changed = true;
      return part.toUpperCase();
    }
    if (/^[a-z]+$/.test(part) || (part.length > 1 && /^[A-Z]+$/.test(part))) {
      changed = true;
      return lower[0].toUpperCase() + lower.slice(1);
    }
    return part;
  });
  return changed ? out.join("") : null;
};

export const cleanAudioTitle = (raw: string, opts?: { mc?: boolean }): string => {
  const cacheKey = `${opts?.mc ? "1:" : "0:"}${raw}`;
  const cached = cleanAudioTitleCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const base = raw
    .replace(/\.(wav|mp3|ogg|flac|aif)$/i, "")
    .replace(/[_;]+/g, " ")
    .replace(/\s+-\s+/g, " — ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([a-z]{2,})(\d+)/g, "$1 $2")
    .replace(/\b(\d+)([a-z]{3,})\b/gi, (m, d: string, w: string) =>
      DIGIT_SMASH_UNIT_RE.test(w) ? m : `${d} ${w}`,
    )
    .replace(/(?<=[a-zA-Z])-(?=[a-zA-Z])/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(ORPHAN_STEM_SUFFIX_RE, "$1")
    .replace(/(?:,+|(?<!\.)\.)+\s*$/, "")
    .trim();
  if (!base) return raw;
  const tokens = base.split(" ");
  const wordsOut = tokens.map((token, idx) => {
    if (token === "—") return token;
    const [, open = "", word = token, close = ""] =
      token.match(/^([([{]*)(.*?)([)\]}.,:;!?]*)$/) ?? [];
    if (!word) return token;
    const compound = normalizeCompoundAudioWord(word);
    if (compound) return open + compound + close;
    const cleanKey = word.toLowerCase();
    const typoFix = AUDIO_TITLE_TYPOS[cleanKey];
    if (typoFix) return open + typoFix + close;
    if (AUDIO_TITLE_ACRONYMS.has(cleanKey)) return open + word.toUpperCase() + close;
    if (/^[A-Z]{1,3}\d+[A-Z0-9]*$|^\d+[A-Z]{1,3}$/.test(word)) return token;
    const allCapsAlpha = word.length > 1 && /^[A-Z0-9-]+$/.test(word) && /[A-Z]{2,}/.test(word);
    const allLowerAlpha = /^[a-z]+$/.test(word);
    const titleCaseMinor = /^[A-Z][a-z]+$/.test(word) && AUDIO_TITLE_MINOR_WORDS.has(cleanKey);
    if (allCapsAlpha || allLowerAlpha || titleCaseMinor) {
      const isClauseStart = idx === 0 || tokens[idx - 1] === "—" || /^[([]/.test(token);
      const isClauseEnd =
        idx === tokens.length - 1 || tokens[idx + 1] === "—" || /[)\]]$/.test(token);
      if (!isClauseStart && !isClauseEnd && AUDIO_TITLE_MINOR_WORDS.has(cleanKey)) {
        return open + cleanKey + close;
      }
      return open + cleanKey[0].toUpperCase() + cleanKey.slice(1) + close;
    }
    return token;
  });
  let cleaned = wordsOut.join(" ");
  if (opts?.mc && !cleaned.includes(" · ")) {
    const mcMatch = cleaned.match(/^(.+?)\s+(Break|Land|Use|Open|Close|Toggle)$/);
    if (mcMatch) cleaned = `${mcMatch[1]} · ${mcMatch[2]}`;
  }
  if (cleanAudioTitleCache.size >= CLEAN_TITLE_CACHE_LIMIT) cleanAudioTitleCache.clear();
  cleanAudioTitleCache.set(cacheKey, cleaned);
  return cleaned;
};

export type LibraryRevealPlan =
  | { mode: "voiceover" }
  | { mode: "single"; nav: NavPick; openGroup: NavGroupId; pendingName: string }
  | { mode: "multi"; filterNames: string[]; pendingName: string };

export const resolveLibraryRevealPlan = ({
  names,
  narrationName,
  hasVoiceTakes,
  itemOf,
  kindOf,
}: {
  names: readonly string[];
  narrationName: string | null;
  hasVoiceTakes: boolean;
  itemOf: (name: string) => LibraryItem | undefined;
  kindOf: (item: LibraryItem) => SoundKind;
}): LibraryRevealPlan | null => {
  if (!names.length) return null;
  const nonNarration = names.filter((n) => n !== narrationName);
  if (nonNarration.length === 0) {
    if (hasVoiceTakes) return { mode: "voiceover" };
    return {
      mode: "single",
      nav: { group: "yours", leaf: "timeline" },
      openGroup: "yours",
      pendingName: names[0]!,
    };
  }
  if (nonNarration.length === 1) {
    const name = nonNarration[0]!;
    const item = itemOf(name);
    if (!item) {
      return {
        mode: "single",
        nav: { group: "yours", leaf: "timeline" },
        openGroup: "yours",
        pendingName: name,
      };
    }
    const grp = kindOf(item);
    return {
      mode: "single",
      nav: { group: grp, leaf: item.category || ALL },
      openGroup: grp,
      pendingName: name,
    };
  }
  return {
    mode: "multi",
    filterNames: nonNarration,
    pendingName: nonNarration[0]!,
  };
};

export const resolveClipMenuRevealCounts = (
  distinctNames: readonly string[],
  narrationName: string | null | undefined,
): { kitCount: number; allCount: number } => {
  const nonNarrationCount = distinctNames.filter((n) => n !== narrationName).length;
  return {
    kitCount: nonNarrationCount,
    allCount: nonNarrationCount > 0 ? nonNarrationCount : distinctNames.length,
  };
};
