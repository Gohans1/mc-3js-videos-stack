import {
  classifyPopularSound,
  isSafeSoundId,
  KIT_CATEGORIES,
  KIT_CATEGORY_IDS,
  type KitCategoryId,
  type KitStatus,
  soundMetaText,
} from "../../src/sound-kit-classify.mjs";
import type { KitItem, SoundKitState } from "../../src/sound-kit.d.mts";
import {
  type AudioSearchDocument,
  compareNaturalFast,
  searchAudioDocuments,
  tokenizeAudioText,
} from "./audio-search";
import {
  cleanAudioTitle,
  compareVariants,
  formatSoundDuration,
  type LibraryGroup,
  originOf,
  soundFavoriteId,
  type SoundKind,
  sourceOf,
  sourceTitle,
} from "./library-view";
import type { LibraryItem } from "./sound";

export type KitViewTab = "inbox" | "core" | "popular" | "ban";
export type KitCategoryFilter = "all" | KitCategoryId;
export type PopularPoolScope = "curated" | "all";
export type KitSortBy = "stars-desc" | "stars-asc" | "name-asc" | "recent" | "used" | "elo";
export type KitGroupMode = "none" | "selected-vs-other" | "by-tag" | "by-category";

export interface KitCustomView {
  id: string;
  name: string;
  icon: string;
  scope: "core" | "popular" | "all";
  tags: string[];
  categories: string[];
  sources: string[];
  minRating: number;
  groupMode: KitGroupMode;
  sortBy: KitSortBy;
  createdAt: string;
  updatedAt: string;
}

export interface KitRowGroup {
  key: string;
  label: string;
  rows: KitRow[];
  isOther?: boolean;
}

type KitItemWithOverlay = KitItem & { displayName?: string };
type SoundKitStateWithViews = SoundKitState & { customViews?: readonly KitCustomView[] };

export interface PopularPoolOptions {
  scope?: PopularPoolScope;
  includeSynth?: boolean;
  includeMc?: boolean;
  narrationName?: string | null;
}

export interface KitRow {
  id: string;
  favoriteId: string;
  title: string;
  displayName: string;
  originalTitle: string;
  category: KitCategoryId;
  status: KitStatus | null;
  item: KitItem | null;
  libraryItem: LibraryItem | null;
  missingFromLibrary: boolean;
  seconds: number;
  durationLabel: string;
  sourceLabel: string;
  kind: "bgm" | "sfx" | "mc";
  variantCount: number;
  variantIds: readonly string[];
  abIndex: number;
  rating: number;
  tags: readonly string[];
  note: string;
  elo: number;
  wins: number;
  losses: number;
  picks: number;
}

export interface KitCategoryCounts {
  totals: { inbox: number; core: number; pass: number; ban: number; popular: number };
  byCategory: Record<
    KitCategoryId,
    { inbox: number; core: number; pass: number; ban: number; popular: number }
  >;
}

const ownItem = (items: Readonly<Record<string, KitItem>>, id: string): KitItem | undefined =>
  Object.hasOwn(items, id) ? items[id] : undefined;

const BULK_SOURCES = new Set(["openfilm", "sonniss"]);

export const isBulkPopularSource = (item: Pick<LibraryItem, "source">): boolean =>
  BULK_SOURCES.has(sourceOf(item));

const popularSourceTier = (item: LibraryItem): number => {
  if (originOf(item) === "synth") return 6;
  const src = sourceOf(item);
  if (src === "film") return 0;
  if (item.kind === "mc") return 5;
  if (src === "openfilm") return 4;
  if (src === "sonniss") return 3;
  if (src === "kenney") return 2;
  return 1;
};

const KIT_CATEGORY_TITLE_MAP = new Map<string, string>(
  KIT_CATEGORIES.map((c) => [c.id, c.title]),
);

const joinUniqueText = (parts: readonly (string | null | undefined)[]): string => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of parts) {
    const trimmed = raw?.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out.join(" ");
};

const extractKitRowSearchDoc = (row: KitRow): AudioSearchDocument => {
  const lib = row.libraryItem;
  return {
    title: joinUniqueText([row.displayName, row.originalTitle, lib?.title]),
    id: joinUniqueText([row.id, lib?.family]),
    category: joinUniqueText([row.category, KIT_CATEGORY_TITLE_MAP.get(row.category), lib?.category]),
    tags: row.tags,
    description: joinUniqueText([lib?.for, lib?.role, row.note]),
    source: joinUniqueText([lib?.source, lib ? sourceOf(lib) : "", row.sourceLabel]),
  };
};

const formatTagOrCatLabel = (raw: string): string => {
  const lower = raw.trim().toLowerCase();
  const known = KIT_CATEGORY_TITLE_MAP.get(lower);
  if (known) return known;
  return raw
    .trim()
    .replace(/[-_/]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
};

const compareBySortMode = (
  a: KitRow,
  b: KitRow,
  sortBy: KitSortBy,
  favoriteIds?: ReadonlySet<string>,
): number => {
  switch (sortBy) {
    case "stars-desc":
      return (
        b.rating - a.rating ||
        Number(favoriteIds?.has(b.id) ?? false) - Number(favoriteIds?.has(a.id) ?? false) ||
        b.elo - a.elo ||
        b.picks - a.picks ||
        a.id.localeCompare(b.id)
      );
    case "stars-asc":
      return (
        a.rating - b.rating ||
        compareNaturalFast(a.title, b.title) ||
        a.id.localeCompare(b.id)
      );
    case "name-asc":
      return compareNaturalFast(a.title, b.title) || a.id.localeCompare(b.id);
    case "recent":
      return (
        (b.item?.updatedAt ?? "").localeCompare(a.item?.updatedAt ?? "") ||
        compareNaturalFast(a.title, b.title) ||
        a.id.localeCompare(b.id)
      );
    case "used":
      return (
        b.picks - a.picks ||
        (b.item?.lastUsedAt ?? "").localeCompare(a.item?.lastUsedAt ?? "") ||
        b.rating - a.rating ||
        compareNaturalFast(a.title, b.title) ||
        a.id.localeCompare(b.id)
      );
    case "elo":
      return (
        b.elo - a.elo ||
        b.wins - a.wins ||
        b.rating - a.rating ||
        compareNaturalFast(a.title, b.title) ||
        a.id.localeCompare(b.id)
      );
  }
};

const normalizeWantedList = (items: readonly string[]): string[] => {
  const out: string[] = [];
  for (const raw of items) {
    const val = raw.trim().toLowerCase();
    if (val) out.push(val);
  }
  return out;
};

const matchesTagListRaw = (
  tags: readonly string[],
  libraryItem: LibraryItem | null,
  wantedTags: readonly string[],
  checkMeta: boolean,
): boolean => {
  if (!wantedTags.length) return true;
  let tagSet: Set<string> | null = null;
  if (tags.length === 1) {
    const only = tags[0]!.toLowerCase();
    for (const t of wantedTags) {
      if (only === t) return true;
    }
  } else if (tags.length > 1) {
    tagSet = new Set(tags.map((t) => t.toLowerCase()));
    for (const t of wantedTags) {
      if (tagSet.has(t)) return true;
    }
  }
  const meta = checkMeta && libraryItem ? soundMetaText(libraryItem) : "";
  if (!meta) return false;
  for (const t of wantedTags) {
    const phrase = t.replaceAll("-", " ");
    if (meta.includes(t) || (phrase !== t && meta.includes(phrase))) return true;
  }
  return false;
};

const matchesCategoryListRaw = (
  rowCategory: string,
  libraryItem: LibraryItem | null,
  wantedCategories: readonly string[],
): boolean => {
  if (!wantedCategories.length) return true;
  const rowCat = rowCategory.toLowerCase();
  const libCat = libraryItem?.category?.toLowerCase() ?? "";
  for (const c of wantedCategories) {
    if (rowCat === c || (libCat && libCat === c)) return true;
  }
  return false;
};

const matchesSourceListRaw = (
  libraryItem: LibraryItem | null,
  wantedSources: readonly string[],
): boolean => {
  if (!wantedSources.length) return true;
  if (!libraryItem) return false;
  const src = sourceOf(libraryItem).toLowerCase();
  const rawSrc = libraryItem.source?.toLowerCase() ?? "";
  for (const s of wantedSources) {
    if (src === s || rawSrc === s) return true;
  }
  return false;
};

const filterKitRowsByQuery = (
  rows: KitRow[],
  query: string,
): { rows: KitRow[]; scores: ReadonlyMap<KitRow, number> | null } => {
  if (!tokenizeAudioText(query).length) return { rows, scores: null };
  const hits = searchAudioDocuments(rows, query, extractKitRowSearchDoc);
  const scores = new Map<KitRow, number>();
  const matched: KitRow[] = [];
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i]!;
    matched.push(h.item);
    scores.set(h.item, h.score);
  }
  return { rows: matched, scores };
};

export interface PopularPoolEntry {
  item: LibraryItem;
  category: KitCategoryId;
  variantCount: number;
  variantIds: readonly string[];
}

export const buildPopularPool = (
  library: readonly LibraryItem[],
  kitState: SoundKitState,
  opts: PopularPoolOptions = {},
): PopularPoolEntry[] => {
  const scope: PopularPoolScope = opts.scope ?? "curated";
  const includeSynth = opts.includeSynth ?? false;
  const includeMc = opts.includeMc ?? false;
  const narrationName = opts.narrationName ?? null;
  const byFamily = new Map<string, { items: LibraryItem[]; category: KitCategoryId }>();
  const order: string[] = [];
  for (const item of library) {
    if (item.name === narrationName) continue;
    const kit = ownItem(kitState.items, item.name);
    if (kit?.status === "ban") continue;
    if (!includeMc && item.kind === "mc" && !kit) continue;
    if (!includeSynth && originOf(item) === "synth" && !kit) continue;
    if (scope === "curated" && isBulkPopularSource(item) && !kit) continue;
    const category = kit?.category ?? classifyPopularSound(item);
    if (!category) continue;
    const famKey = item.family ? `fam:${item.family}` : `id:${item.name}`;
    let bucket = byFamily.get(famKey);
    if (!bucket) {
      bucket = { items: [], category };
      byFamily.set(famKey, bucket);
      order.push(famKey);
    }
    bucket.items.push(item);
  }
  const out: PopularPoolEntry[] = [];
  for (const key of order) {
    const bucket = byFamily.get(key)!;
    if (bucket.items.length > 1) bucket.items.sort(compareVariants);
    const preferred =
      bucket.items.length === 1
        ? bucket.items[0]!
        : bucket.items.find((x) => ownItem(kitState.items, x.name)?.status === "core") ??
          bucket.items.find((x) => ownItem(kitState.items, x.name)?.status === "inbox") ??
          bucket.items.find((x) => ownItem(kitState.items, x.name)?.status === "pass") ??
          bucket.items[0]!;
    const prefKit = ownItem(kitState.items, preferred.name);
    out.push({
      item: preferred,
      category: prefKit?.category ?? bucket.category,
      variantCount: bucket.items.length,
      variantIds: bucket.items.length === 1 ? [preferred.name] : bucket.items.map((x) => x.name),
    });
  }
  return out;
};

const toRow = (
  id: string,
  category: KitCategoryId,
  kit: KitItem | null,
  lib: LibraryItem | null,
  abIndexMap: ReadonlyMap<string, number>,
  variantCount: number,
  variantIds: readonly string[] = [id],
  favoriteId = id,
): KitRow => {
  const kind: "bgm" | "sfx" | "mc" = lib?.kind ?? (category === "bgm" ? "bgm" : "sfx");
  const seconds = Number(lib?.seconds ?? 0);
  const rawTitle = lib?.title?.trim() || id;
  const originalTitle = cleanAudioTitle(rawTitle, { mc: kind === "mc" });
  const displayName = ((kit as KitItemWithOverlay | null)?.displayName ?? "").trim();
  const title = displayName || originalTitle;
  return {
    id,
    favoriteId,
    title,
    displayName,
    originalTitle,
    category,
    status: kit?.status ?? null,
    item: kit,
    libraryItem: lib,
    missingFromLibrary: !lib,
    seconds,
    durationLabel: seconds > 0 ? formatSoundDuration(seconds, kind) : "—",
    sourceLabel: lib ? sourceTitle(sourceOf(lib)) : "Not in film library",
    kind,
    variantCount,
    variantIds: variantIds.includes(id) ? variantIds : [id, ...variantIds],
    abIndex: abIndexMap.get(id) ?? -1,
    rating: kit?.rating ?? 0,
    tags: kit?.tags ?? [],
    note: kit?.note ?? "",
    elo: kit?.elo ?? 1500,
    wins: kit?.wins ?? 0,
    losses: kit?.losses ?? 0,
    picks: kit?.picks ?? 0,
  };
};

export const buildKitRows = ({
  library,
  kitState,
  tab,
  category,
  query,
  tag,
  tags,
  minRating,
  sources,
  sortBy,
  customView,
  poolScope = "curated",
  includeSynth = false,
  includeMc,
  narrationName,
  popularPool,
  favoriteIds,
}: {
  library: readonly LibraryItem[];
  kitState: SoundKitState;
  tab: KitViewTab;
  category: KitCategoryFilter;
  query: string;
  tag: string;
  tags?: readonly string[];
  minRating?: number;
  sources?: readonly string[];
  sortBy?: KitSortBy;
  customView?: KitCustomView | null;
  poolScope?: PopularPoolScope;
  includeSynth?: boolean;
  includeMc: boolean;
  narrationName: string | null;
  popularPool?: readonly PopularPoolEntry[];
  favoriteIds?: ReadonlySet<string>;
}): KitRow[] => {
  const wantTag = tag.trim().toLowerCase();
  const abIndexMap = new Map<string, number>();
  kitState.abSlots.forEach((slotId, idx) => abIndexMap.set(slotId, idx));

  const view = customView ?? null;
  const effScope = view ? view.scope : tab;
  const isSelectedVsOtherView = Boolean(view && view.groupMode === "selected-vs-other");
  const effMinRating = minRating ?? view?.minRating ?? 0;
  const effSources = sources ?? view?.sources ?? [];
  const effTags = normalizeWantedList(tags ?? (!isSelectedVsOtherView && view ? view.tags : []));
  const effCategories = normalizeWantedList(!isSelectedVsOtherView && view ? view.categories : []);
  const effSourcesList = normalizeWantedList(effSources);
  const wantTagList = wantTag ? [wantTag] : null;
  const effSortBy = sortBy ?? view?.sortBy;

  const matchesRawFilters = (
    rowCategory: string,
    rating: number,
    rowTags: readonly string[],
    lib: LibraryItem | null,
    checkMetaForTags: boolean,
  ): boolean => {
    if (category !== "all" && rowCategory !== category) return false;
    if (effCategories.length && !matchesCategoryListRaw(rowCategory, lib, effCategories)) return false;
    if (effMinRating > 0 && rating < effMinRating) return false;
    if (effSourcesList.length && !matchesSourceListRaw(lib, effSourcesList)) return false;
    if (wantTagList && !matchesTagListRaw(rowTags, lib, wantTagList, checkMetaForTags)) return false;
    if (effTags.length && !matchesTagListRaw(rowTags, lib, effTags, checkMetaForTags)) return false;
    return true;
  };

  if (effScope === "popular" || effScope === "all") {
    const entries =
      popularPool ??
      buildPopularPool(library, kitState, {
        scope: effScope === "all" ? "all" : poolScope,
        includeSynth: effScope === "all" ? true : includeSynth,
        includeMc: effScope === "all" ? true : includeMc,
        narrationName,
      });
    const candidates: KitRow[] = [];
    const seenIds = effScope === "all" ? new Set<string>() : null;
    for (const entry of entries) {
      const kit = ownItem(kitState.items, entry.item.name) ?? null;
      if (seenIds) seenIds.add(entry.item.name);
      if (
        !matchesRawFilters(
          entry.category,
          kit?.rating ?? 0,
          kit?.tags ?? [],
          entry.item,
          true,
        )
      ) {
        continue;
      }
      candidates.push(
        toRow(
          entry.item.name,
          entry.category,
          kit,
          entry.item,
          abIndexMap,
          entry.variantCount,
          entry.variantIds,
          soundFavoriteId(entry.item.name, entry.variantIds, favoriteIds),
        ),
      );
    }
    if (seenIds) {
      const libByName = new Map(library.map((x) => [x.name, x]));
      for (const kit of Object.values(kitState.items)) {
        if (kit.status === "ban" || seenIds.has(kit.id)) continue;
        seenIds.add(kit.id);
        const lib = libByName.get(kit.id) ?? null;
        if (!matchesRawFilters(kit.category, kit.rating ?? 0, kit.tags ?? [], lib, true)) {
          continue;
        }
        candidates.push(toRow(kit.id, kit.category, kit, lib, abIndexMap, 1, [kit.id]));
      }
    }
    const { rows, scores } = filterKitRowsByQuery(candidates, query);
    rows.sort((a, b) => {
      const aPass = a.status === "pass" ? 1 : 0;
      const bPass = b.status === "pass" ? 1 : 0;
      if (aPass !== bPass) return aPass - bPass;
      if (scores) {
        const byScore = (scores.get(b) ?? 0) - (scores.get(a) ?? 0);
        if (byScore !== 0) return byScore;
      }
      if (aPass === 1) {
        return (
          (a.item?.updatedAt ?? "").localeCompare(b.item?.updatedAt ?? "") ||
          a.id.localeCompare(b.id)
        );
      }
      if (effSortBy) {
        return compareBySortMode(a, b, effSortBy, favoriteIds);
      }
      const aTier = a.libraryItem ? popularSourceTier(a.libraryItem) : 7;
      const bTier = b.libraryItem ? popularSourceTier(b.libraryItem) : 7;
      if (aTier !== bTier) return aTier - bTier;
      return compareNaturalFast(a.title, b.title) || a.id.localeCompare(b.id);
    });
    return rows;
  }

  const libByName = new Map(library.map((x) => [x.name, x]));
  const familyMembers = new Map<string, string[]>();
  for (const x of library) {
    if (!x.family) continue;
    const list = familyMembers.get(x.family);
    if (list) list.push(x.name);
    else familyMembers.set(x.family, [x.name]);
  }
  const activeTab: KitViewTab = view ? "core" : tab;
  const tabMatchedItems = Object.values(kitState.items).filter((kit) =>
    activeTab === "inbox"
      ? kit.status === "inbox" || kit.status === "pass"
      : kit.status === activeTab,
  );
  const inSameTab = new Set(tabMatchedItems.map((kit) => kit.id));
  const candidates: KitRow[] = [];
  for (const kit of tabMatchedItems) {
    const lib = libByName.get(kit.id) ?? null;
    if (!matchesRawFilters(kit.category, kit.rating ?? 0, kit.tags ?? [], lib, false)) continue;
    const members = lib?.family ? (familyMembers.get(lib.family) ?? [kit.id]) : [kit.id];
    const variantIds = [kit.id, ...members.filter((m) => m !== kit.id && !inSameTab.has(m))];
    candidates.push(toRow(kit.id, kit.category, kit, lib, abIndexMap, members.length, variantIds));
  }
  const { rows, scores } = filterKitRowsByQuery(candidates, query);

  if (activeTab === "core") {
    const coreSort: KitSortBy = effSortBy ?? "stars-desc";
    rows.sort(
      (a, b) =>
        (scores ? (scores.get(b) ?? 0) - (scores.get(a) ?? 0) : 0) ||
        compareBySortMode(a, b, coreSort, favoriteIds),
    );
  } else if (activeTab === "inbox") {
    rows.sort((a, b) => {
      const aPass = a.status === "pass" ? 1 : 0;
      const bPass = b.status === "pass" ? 1 : 0;
      if (aPass !== bPass) return aPass - bPass;
      if (scores) {
        const byScore = (scores.get(b) ?? 0) - (scores.get(a) ?? 0);
        if (byScore !== 0) return byScore;
      }
      if (aPass === 1) {
        return (
          (a.item?.updatedAt ?? "").localeCompare(b.item?.updatedAt ?? "") ||
          a.id.localeCompare(b.id)
        );
      }
      if (effSortBy) {
        return compareBySortMode(a, b, effSortBy, favoriteIds);
      }
      return (
        (b.item?.updatedAt ?? "").localeCompare(a.item?.updatedAt ?? "") || a.id.localeCompare(b.id)
      );
    });
  } else {
    rows.sort(
      (a, b) =>
        (scores ? (scores.get(b) ?? 0) - (scores.get(a) ?? 0) : 0) ||
        (effSortBy
          ? compareBySortMode(a, b, effSortBy, favoriteIds)
          : (b.item?.updatedAt ?? "").localeCompare(a.item?.updatedAt ?? "") ||
            a.id.localeCompare(b.id)),
    );
  }
  return rows;
};

export const groupKitRows = (
  rows: readonly KitRow[],
  opts: {
    mode: KitGroupMode;
    selectedTags?: readonly string[];
    selectedCategories?: readonly string[];
  },
): KitRowGroup[] => {
  if (!rows.length) return [];
  if (opts.mode === "none") {
    return [{ key: "__all__", label: "All", rows: [...rows] }];
  }
  if (opts.mode === "selected-vs-other") {
    const selTags = (opts.selectedTags ?? []).map((t) => t.trim()).filter(Boolean);
    const selCats = (opts.selectedCategories ?? []).map((c) => c.trim()).filter(Boolean);
    if (!selTags.length && !selCats.length) {
      return [{ key: "__all__", label: "All", rows: [...rows] }];
    }
    const tagSet = new Set(selTags.map((t) => t.toLowerCase()));
    const catSet = new Set(selCats.map((c) => c.toLowerCase()));
    const selected: KitRow[] = [];
    const other: KitRow[] = [];
    for (const row of rows) {
      const rowCat = row.category.toLowerCase();
      const libCat = row.libraryItem?.category?.toLowerCase() ?? "";
      const hit =
        catSet.has(rowCat) ||
        tagSet.has(rowCat) ||
        (libCat !== "" && (catSet.has(libCat) || tagSet.has(libCat))) ||
        row.tags.some((t) => tagSet.has(t.toLowerCase()));
      if (hit) selected.push(row);
      else other.push(row);
    }
    const labelParts: string[] = [];
    const seenLabels = new Set<string>();
    for (const raw of [...selCats, ...selTags]) {
      const label = formatTagOrCatLabel(raw);
      const key = label.toLowerCase();
      if (seenLabels.has(key)) continue;
      seenLabels.add(key);
      labelParts.push(label);
    }
    const groups: KitRowGroup[] = [];
    if (selected.length) {
      groups.push({ key: "__selected__", label: labelParts.join(" + "), rows: selected });
    }
    if (other.length) {
      groups.push({ key: "__other__", label: "Other", rows: other, isOther: true });
    }
    return groups;
  }
  if (opts.mode === "by-tag") {
    const byTag = new Map<string, { label: string; rows: KitRow[] }>();
    const other: KitRow[] = [];
    for (const row of rows) {
      const firstTag = row.tags.find((t) => t.trim().length > 0)?.trim();
      if (!firstTag) {
        other.push(row);
        continue;
      }
      const key = firstTag.toLowerCase();
      let bucket = byTag.get(key);
      if (!bucket) {
        bucket = { label: formatTagOrCatLabel(firstTag), rows: [] };
        byTag.set(key, bucket);
      }
      bucket.rows.push(row);
    }
    const groups: KitRowGroup[] = [...byTag.entries()]
      .sort((a, b) => compareNaturalFast(a[1].label, b[1].label))
      .map(([key, bucket]) => ({ key: `tag:${key}`, label: bucket.label, rows: bucket.rows }));
    if (other.length) {
      groups.push({ key: "__other__", label: "Other", rows: other, isOther: true });
    }
    return groups;
  }
  const byCat = new Map<string, KitRow[]>();
  const other: KitRow[] = [];
  for (const row of rows) {
    const cat = row.category;
    if (!cat || !KIT_CATEGORY_TITLE_MAP.has(cat)) {
      other.push(row);
      continue;
    }
    let list = byCat.get(cat);
    if (!list) {
      list = [];
      byCat.set(cat, list);
    }
    list.push(row);
  }
  const groups: KitRowGroup[] = [];
  for (const catId of KIT_CATEGORY_IDS) {
    const list = byCat.get(catId);
    if (list?.length) {
      groups.push({
        key: `cat:${catId}`,
        label: KIT_CATEGORY_TITLE_MAP.get(catId) ?? formatTagOrCatLabel(catId),
        rows: list,
      });
    }
  }
  if (other.length) {
    groups.push({ key: "__other__", label: "Other", rows: other, isOther: true });
  }
  return groups;
};

export const countCustomViewRows = (
  view: KitCustomView,
  library: readonly LibraryItem[],
  kitState: SoundKitState,
  popularPool?: readonly PopularPoolEntry[],
  narrationName: string | null = null,
): number => {
  const isSelectedVsOtherView = view.groupMode === "selected-vs-other";
  const effMinRating = view.minRating ?? 0;
  const effSources = normalizeWantedList(view.sources ?? []);
  const effTags = !isSelectedVsOtherView ? normalizeWantedList(view.tags ?? []) : [];
  const effCategories = !isSelectedVsOtherView ? normalizeWantedList(view.categories ?? []) : [];

  const matches = (
    rowCategory: string,
    rating: number,
    rowTags: readonly string[],
    lib: LibraryItem | null,
    checkMetaForTags: boolean,
  ): boolean => {
    if (effCategories.length && !matchesCategoryListRaw(rowCategory, lib, effCategories)) return false;
    if (effMinRating > 0 && rating < effMinRating) return false;
    if (effSources.length && !matchesSourceListRaw(lib, effSources)) return false;
    if (effTags.length && !matchesTagListRaw(rowTags, lib, effTags, checkMetaForTags)) return false;
    return true;
  };

  if (view.scope === "popular" || view.scope === "all") {
    const entries =
      popularPool ??
      buildPopularPool(library, kitState, {
        scope: view.scope === "all" ? "all" : "curated",
        includeSynth: view.scope === "all",
        includeMc: true,
        narrationName,
      });
    let count = 0;
    const seenIds = view.scope === "all" ? new Set<string>() : null;
    for (const entry of entries) {
      const kit = ownItem(kitState.items, entry.item.name) ?? null;
      if (seenIds) seenIds.add(entry.item.name);
      if (matches(entry.category, kit?.rating ?? 0, kit?.tags ?? [], entry.item, true)) {
        count++;
      }
    }
    if (seenIds) {
      const needsLib = effCategories.length > 0 || effSources.length > 0 || effTags.length > 0;
      const libByName = needsLib ? new Map(library.map((x) => [x.name, x])) : null;
      for (const kit of Object.values(kitState.items)) {
        if (kit.status === "ban" || seenIds.has(kit.id)) continue;
        const lib = libByName?.get(kit.id) ?? null;
        if (matches(kit.category, kit.rating ?? 0, kit.tags ?? [], lib, true)) {
          count++;
        }
      }
    }
    return count;
  }

  const needsLib = effCategories.length > 0 || effSources.length > 0;
  const libByName = needsLib ? new Map(library.map((x) => [x.name, x])) : null;
  let count = 0;
  for (const kit of Object.values(kitState.items)) {
    if (kit.status !== "core") continue;
    const lib = libByName?.get(kit.id) ?? null;
    if (matches(kit.category, kit.rating ?? 0, kit.tags ?? [], lib, false)) count++;
  }
  return count;
};

export const collectAvailableTags = (
  kitState: SoundKitState | null | undefined,
  library: readonly LibraryItem[] = [],
): string[] => {
  const seen = new Set<string>();
  const add = (raw: string | null | undefined) => {
    const val = raw?.trim().toLowerCase();
    if (!val || val.length > 40) return;
    seen.add(val);
  };
  if (kitState) {
    for (const item of Object.values(kitState.items)) {
      for (const tag of item.tags ?? []) add(tag);
    }
    for (const view of (kitState as SoundKitStateWithViews).customViews ?? []) {
      for (const tag of view.tags ?? []) add(tag);
    }
  }
  for (const catId of KIT_CATEGORY_IDS) add(catId);
  for (const item of library) {
    if (item.category) add(item.category);
  }
  return [...seen].sort((a, b) => compareNaturalFast(a, b));
};

export const computeCategoryCounts = (
  library: readonly LibraryItem[],
  kitState: SoundKitState,
  opts: PopularPoolOptions = {},
  popularPool?: readonly PopularPoolEntry[],
): KitCategoryCounts => {
  const byCategory = Object.fromEntries(
    KIT_CATEGORY_IDS.map((id) => [id, { inbox: 0, core: 0, pass: 0, ban: 0, popular: 0 }]),
  ) as KitCategoryCounts["byCategory"];
  const totals = { inbox: 0, core: 0, pass: 0, ban: 0, popular: 0 };

  for (const item of Object.values(kitState.items)) {
    const bucket = byCategory[item.category];
    if (!bucket) continue;
    bucket[item.status] += 1;
    totals[item.status] += 1;
  }
  for (const entry of popularPool ?? buildPopularPool(library, kitState, opts)) {
    const bucket = byCategory[entry.category];
    if (!bucket) continue;
    bucket.popular += 1;
    totals.popular += 1;
  }
  return { totals, byCategory };
};

export const nextFocusAfterTriage = (
  rows: readonly { id: string }[],
  currentId: string | null,
): string | null => {
  if (!rows.length || !currentId) return rows[0]?.id ?? null;
  const idx = rows.findIndex((r) => r.id === currentId);
  if (idx < 0) return rows[0]?.id ?? null;
  if (idx + 1 < rows.length) return rows[idx + 1]!.id;
  if (idx - 1 >= 0) return rows[idx - 1]!.id;
  return null;
};

export const toggleAbSlot = (currentSlots: readonly string[], id: string): string[] => {
  if (!isSafeSoundId(id)) return [...currentSlots];
  const existingIdx = currentSlots.indexOf(id);
  if (existingIdx >= 0) {
    return currentSlots.filter((s) => s !== id);
  }
  if (currentSlots.length < 4) {
    return [...currentSlots, id];
  }
  return [...currentSlots.slice(0, 3), id];
};

export const stepFocusIndex = (currentIdx: number, delta: -1 | 1, length: number): number => {
  if (length <= 0) return -1;
  if (currentIdx < 0) return delta > 0 ? 0 : length - 1;
  return Math.max(0, Math.min(length - 1, currentIdx + delta));
};

export const inferClipKitCategory = (
  clipName: string,
  list: "beds" | "sfx",
  libraryItem: LibraryItem | undefined,
  kitState: SoundKitState,
): KitCategoryId | null => {
  const tracked = ownItem(kitState.items, clipName);
  if (tracked) return tracked.category;
  if (libraryItem) {
    const classified = classifyPopularSound(libraryItem);
    if (classified) return classified;
  }
  if (list === "beds") return "bgm";
  return null;
};

export const inferLibraryKitCategory = (
  item: Pick<LibraryItem, "name" | "title" | "for" | "category" | "role" | "kind" | "seconds">,
  fallbackKind?: SoundKind,
  trackedCategory?: KitCategoryId,
): KitCategoryId => {
  if (trackedCategory) return trackedCategory;
  const classified = classifyPopularSound(item);
  if (classified) return classified;
  const kind = fallbackKind ?? item.kind ?? "sfx";
  if (kind === "bgm") return "bgm";
  const cat = String(item.category ?? "").toLowerCase();
  if (cat === "ambience" || cat === "nature" || cat === "weather") return "ambience";
  if (cat === "magic" || cat === "ui" || cat === "clicks" || cat === "notifications") {
    return "pop-ui";
  }
  if (cat === "combat" || cat === "impacts" || cat === "explosions") return "impact";
  if (cat === "transitions" || cat === "whoosh") return "whoosh";
  if (cat === "comedy" || cat === "glitch") return "comedy-glitch";
  if (cat === "horror" || cat === "riser") return "riser";
  return "foley-core";
};

export const buildLibraryVoteRows = ({
  groups,
  kitState,
  kindOf,
  favoriteIds,
  variantCursor,
}: {
  groups: readonly LibraryGroup[];
  kitState: SoundKitState;
  kindOf: (item: LibraryItem) => SoundKind;
  favoriteIds?: ReadonlySet<string>;
  variantCursor?: Readonly<Record<string, number>>;
}): KitRow[] => {
  const abIndexMap = new Map<string, number>();
  kitState.abSlots.forEach((slotId, idx) => abIndexMap.set(slotId, idx));

  const active: KitRow[] = [];
  const passed: KitRow[] = [];
  const banned: KitRow[] = [];

  for (const group of groups) {
    const variantCount = group.variants.length;
    if (!variantCount) continue;
    const variantIds = group.variants.map((v) => v.name);
    const cursorIdx = variantCursor?.[group.key];
    const picked =
      (cursorIdx !== undefined ? group.variants[cursorIdx % variantCount] : undefined) ??
      group.variants.find((v) => ownItem(kitState.items, v.name)?.status === "core") ??
      group.variants.find((v) => ownItem(kitState.items, v.name)?.status === "inbox") ??
      group.variants.find((v) => ownItem(kitState.items, v.name)?.status === "pass") ??
      group.variants.find((v) => ownItem(kitState.items, v.name)?.status === "ban") ??
      group.variants[0]!;
    const kit = ownItem(kitState.items, picked.name) ?? null;
    const category = inferLibraryKitCategory(picked, kindOf(picked), kit?.category);
    const row = toRow(
      picked.name,
      category,
      kit,
      picked,
      abIndexMap,
      variantCount,
      variantIds,
      soundFavoriteId(picked.name, variantIds, favoriteIds),
    );
    if (row.status === "pass") passed.push(row);
    else if (row.status === "ban") banned.push(row);
    else active.push(row);
  }

  const byUpdatedAsc = (a: KitRow, b: KitRow) =>
    (a.item?.updatedAt ?? "").localeCompare(b.item?.updatedAt ?? "") || a.id.localeCompare(b.id);
  passed.sort(byUpdatedAsc);
  banned.sort(byUpdatedAsc);

  return [...active, ...passed, ...banned];
};

const DRAG_BLOCK_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="radio"], [role="slider"], [data-slot="slider"], [data-slot="popover-content"], [role="menuitem"]';

export const isKitRowDragStartTarget = (target: EventTarget | ElementLike | null): boolean => {
  if (!target || typeof target !== "object") return false;
  const el = target as ElementLike;
  if (el.isContentEditable) return false;
  if (typeof el.closest === "function") {
    if (el.closest(DRAG_BLOCK_SELECTOR)) return false;
    if (el.closest("button") && !el.closest("[data-kit-row-focus]")) return false;
  }
  return true;
};

interface ElementLike {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => ElementLike | null;
  hasAttribute?: (name: string) => boolean;
  getAttribute?: (name: string) => string | null;
}

export const resolveKitTargetRowId = (target: EventTarget | ElementLike | null): string | null => {
  if (!target || typeof target !== "object") return null;
  const el = target as ElementLike;
  const direct = el.getAttribute?.("data-kit-row");
  if (direct) return direct;
  if (typeof el.closest === "function") {
    return el.closest("[data-kit-row]")?.getAttribute?.("data-kit-row") ?? null;
  }
  return null;
};

const INTERACTIVE_SELECTOR =
  'button, a[href], [role="button"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="slider"], [role="menuitem"]';

export const isInteractiveControlTarget = (target: EventTarget | ElementLike | null): boolean => {
  if (!target || typeof target !== "object") return false;
  const el = target as ElementLike;
  const tag = String(el.tagName ?? "").toUpperCase();
  if (tag === "BUTTON" || tag === "A") return true;
  if (typeof el.closest === "function" && el.closest(INTERACTIVE_SELECTOR)) return true;
  return false;
};

export const isKitRowFocusTarget = (target: EventTarget | ElementLike | null): boolean => {
  if (!target || typeof target !== "object") return false;
  const el = target as ElementLike;
  if (el.hasAttribute?.("data-kit-row-focus")) return true;
  if (typeof el.closest === "function" && el.closest("[data-kit-row-focus]")) return true;
  return false;
};

export const isKitHotkeyBlockedTarget = (target: EventTarget | ElementLike | null): boolean => {
  if (!target || typeof target !== "object") return false;
  const el = target as ElementLike;
  const tag = String(el.tagName ?? "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === "function") {
    if (el.closest('[role="alertdialog"], [role="menu"]')) return true;
    const dialog = el.closest('[role="dialog"]');
    if (dialog && !dialog.hasAttribute?.("data-sound-kit-dialog")) return true;
  }
  return false;
};

export const shouldInterceptKitKey = (
  target: EventTarget | ElementLike | null,
  key: string,
): boolean => {
  if (isKitHotkeyBlockedTarget(target)) return false;
  if (key === "Enter") return false;
  if (key === " ") {
    if (isKitRowFocusTarget(target)) return true;
    return !isInteractiveControlTarget(target);
  }
  return true;
};

export const isSoundKitModalFallbackTarget = (
  target: EventTarget | ElementLike | null,
): boolean => {
  const el = target as ElementLike | null;
  if (!el || typeof el.closest !== "function") return true;
  return !el.closest(
    "[data-sound-kit], input, textarea, [contenteditable='true'], [contenteditable='']",
  );
};

const CATEGORY_NOTE_PLACEHOLDERS: Record<KitCategoryId, string> = {
  bgm: "e.g. upbeat loop, clean under voice…",
  whoosh: "e.g. tight whip, no harsh tail…",
  "pop-ui": "e.g. crisp pop for callout badge…",
  impact: "e.g. punchy low thud for title slam…",
  riser: "e.g. clean 2s tension swell…",
  ambience: "e.g. soft room tone, low noise floor…",
  "foley-core": "e.g. dry wooden tap, crisp transient…",
  "comedy-glitch": "e.g. snappy boing for visual gag…",
};

export const notePlaceholderForCategory = (category: KitCategoryId): string =>
  CATEGORY_NOTE_PLACEHOLDERS[category] ?? "e.g. short taste note…";

export const suggestedTagsForCategory = (category: KitCategoryFilter): readonly string[] => {
  if (category === "all") return [];
  return KIT_CATEGORIES.find((c) => c.id === category)?.suggestedTags ?? [];
};

export const buildClipAlternativeOrder = (
  primary: string,
  tryAlts: readonly string[] | null | undefined,
  prevOrder: readonly string[] = [],
): string[] => {
  const unique: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => {
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    unique.push(trimmed);
  };
  if (primary) push(primary);
  for (const alt of tryAlts ?? []) push(alt);
  if (unique.length <= 1) return unique;
  if (!prevOrder.length) return unique;
  const kept = prevOrder.filter((id) => seen.has(id));
  const keptSet = new Set(kept);
  const added = unique.filter((id) => !keptSet.has(id));
  return [...kept, ...added];
};
