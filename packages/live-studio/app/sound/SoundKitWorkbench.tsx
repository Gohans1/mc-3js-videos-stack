import {
  AlertTriangle,
  ArrowUpDown,
  Keyboard,
  Layers,
  Maximize2,
  Pencil,
  Redo2,
  Search,
  Shuffle,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  memo,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { shallow } from "zustand/shallow";

import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import {
  classifyPopularSound,
  KIT_CATEGORIES,
  type KitCategoryId,
  type KitStatus,
} from "../../src/sound-kit-classify.mjs";
import { Tip } from "../components/Tip";
import { chunkRows } from "../components/virtual-utils";
import { VirtualList } from "../components/VirtualList";
import { get, say, type StudioState, useStudio } from "../core/store";
import { AssetFolders } from "./AssetFolders";
import { audioAssetError, promoteAudioToGlobal } from "./audio-assets";
import { AudioFilterChip } from "./AudioFilterChip";
import { FilterTriggerButton } from "./FilterTriggerButton";
import { HorizontalScrollRail } from "./HorizontalScrollRail";
import {
  cleanAudioTitle,
  formatSoundDuration,
  originOf,
  shuffleLibraryGroups,
  sourceOf,
  sourceTitle,
} from "./library-view";
import type { ClipRef } from "./slice";
import {
  audibleName,
  clearSoundReveal,
  clipOf,
  ensureSoundLibrary,
  itemOf,
  lanes,
  library,
  type LibraryItem,
  listening,
  locked,
  stopAudition,
  subscribeAudition,
  swapSounds,
} from "./sound";
import {
  acquireWorkbenchMount,
  allKitTags,
  applyKitSoundToFilm,
  getSoundKitSnapshot,
  isEditableSoundClip,
  playKitSound,
  redoKit,
  reloadSoundKit,
  removeKitItem,
  saveKitItem,
  stopMiniStudioBuffer,
  stopVideoPreview,
  toggleKitAbSlot,
  undoKit,
  useSoundKit,
  warmAbAudio,
} from "./sound-kit-client";
import { JevSearchModal } from "./JevSearchModal";
import type { JevSearchRun, JevSearchScope } from "./sound-jev-client";
import {
  buildKitRows,
  buildPopularPool,
  collectAvailableTags,
  computeCategoryCounts,
  countCustomViewRows,
  groupKitRows,
  isBulkPopularSource,
  type KitCategoryCounts,
  type KitCategoryFilter,
  type KitGroupMode,
  type KitRow,
  type KitSortBy,
  type KitViewTab,
  nextFocusAfterTriage,
  type PopularPoolScope,
  resolveKitTargetRowId,
  shouldInterceptKitKey,
  stepFocusIndex,
} from "./sound-kit-view";
import { SoundKitAbDeck } from "./SoundKitAbDeck";
import {
  type CustomViewNavItem,
  SoundKitCategoryRail,
  SoundKitCategoryStrip,
} from "./SoundKitCategoryNav";
import { KitRowCard } from "./SoundKitRowCard";
import { SoundKitSimilarDrawer } from "./SoundKitSimilarDrawer";

const VIEW_TABS: readonly { id: KitViewTab; label: string; shortLabel: string }[] = [
  { id: "core", label: "Core Kit", shortLabel: "Core" },
  { id: "popular", label: "Popular Pool", shortLabel: "Pool" },
  { id: "ban", label: "Banned", shortLabel: "Ban" },
];

const SORT_OPTIONS: readonly { id: KitSortBy; label: string; shortLabel: string }[] = [
  { id: "stars-desc", label: "Stars: High → Low", shortLabel: "Stars ↓" },
  { id: "stars-asc", label: "Stars: Low → High", shortLabel: "Stars ↑" },
  { id: "name-asc", label: "Name: A–Z", shortLabel: "Name A–Z" },
  { id: "used", label: "Most used", shortLabel: "Most used" },
  { id: "recent", label: "Recently updated", shortLabel: "Recent" },
  { id: "elo", label: "Elo rating", shortLabel: "Elo" },
];

const GROUP_OPTIONS: readonly { id: KitGroupMode; label: string; shortLabel: string }[] = [
  { id: "none", label: "Flat list", shortLabel: "Flat" },
  { id: "selected-vs-other", label: "Selected first + Other", shortLabel: "Selected / Other" },
  { id: "by-tag", label: "Group by Tag", shortLabel: "By Tag" },
  { id: "by-category", label: "Group by Category", shortLabel: "By Category" },
];

const KIT_GRID_GAP_PX = 8;
const KIT_GRID_MIN_CARD_REM = 16;
const KIT_ESTIMATED_ROW_PX = 92;
const KIT_DIVIDER_PX = 28;

type KitVirtualEntry =
  | { kind: "section"; key: string; label: string; count: number; isOther?: boolean }
  | { kind: "divider"; count: number }
  | { kind: "grid-row"; rows: readonly KitRow[] };

const kitEntryKey = (entry: KitVirtualEntry) =>
  entry.kind === "divider"
    ? "__passed_divider__"
    : entry.kind === "section"
      ? `__section__:${entry.key}`
      : entry.rows[0]!.id;

interface KitSessionView {
  chosenTab: KitViewTab | null;
  category: KitCategoryFilter;
  query: string;
  activeTag: string;
  poolScope: PopularPoolScope;
  includeSynth: boolean;
  includeMc: boolean;
  sortBy: KitSortBy;
  groupMode: KitGroupMode;
  focusTags: string[];
  focusCategories: KitCategoryId[];
  selectedAbSlot: number;
  focusedId: string | null;
  similarId: string | null;
}

let sessionView: KitSessionView = {
  chosenTab: null,
  category: "all",
  query: "",
  activeTag: "",
  poolScope: "curated",
  includeSynth: false,
  includeMc: false,
  sortBy: "stars-desc",
  groupMode: "none",
  focusTags: [],
  focusCategories: [],
  selectedAbSlot: 0,
  focusedId: null,
  similarId: null,
};

const saveSessionView = (next: KitSessionView) => {
  sessionView = next;
};

type KitSounds = {
  libraryItems: LibraryItem[];
  narrationName: string | null;
  bedNames: (string | null)[];
  sfxNames: (string | null)[];
  hasEditableClip: boolean;
  editableSelectedCount: number;
  selectedClipNames: Set<string>;
};

const createKitSoundSelector = () => {
  let lastInput:
    | (Pick<StudioState, "soundRev" | "groups" | "clip" | "clips"> & {
        previewTargetClip: ClipRef | null;
      })
    | undefined;
  let current: KitSounds | undefined;
  return ({ soundRev, groups, clip, clips }: StudioState, previewTargetClip: ClipRef | null) => {
    if (
      current &&
      lastInput?.soundRev === soundRev &&
      lastInput.groups === groups &&
      lastInput.clip === clip &&
      lastInput.clips === clips &&
      lastInput.previewTargetClip === previewTargetClip
    )
      return current;
    lastInput = { soundRev, groups, clip, clips, previewTargetClip };
    const narrationName = lanes?.narration ?? null;
    const bedNames = lanes?.beds.flatMap((row) => [row.name, audibleName(row)]) ?? [];
    const sfxNames = lanes?.sfx.flatMap((row) => [row.name, audibleName(row)]) ?? [];
    const hasEditableClip = isEditableSoundClip(clip) || isEditableSoundClip(previewTargetClip);
    const selectedClipNames = new Set<string>();
    let editableSelectedCount = 0;
    for (const ref of clips) {
      const row = clipOf(ref);
      if (row && !locked(ref)) editableSelectedCount += 1;
      const name = row ? (audibleName(row) ?? row.name) : undefined;
      if (name) selectedClipNames.add(name);
    }
    if (
      current?.libraryItems === library &&
      current.narrationName === narrationName &&
      current.hasEditableClip === hasEditableClip &&
      current.editableSelectedCount === editableSelectedCount &&
      shallow(current.bedNames, bedNames) &&
      shallow(current.sfxNames, sfxNames) &&
      shallow(current.selectedClipNames, selectedClipNames)
    )
      return current;
    return (current = {
      libraryItems: library,
      narrationName,
      bedNames,
      sfxNames,
      hasEditableClip,
      editableSelectedCount,
      selectedClipNames,
    });
  };
};

export const SoundKitWorkbench = memo(function SoundKitWorkbench({
  onDockToWatch,
  onExpand,
  hideRail = false,
  externalCategory,
  onCategoryChange,
  onSummaryChange,
  dock,
  onFallbackToLibrary,
  onJevCompleted,
  activeCustomViewId = null,
  customViewsNav,
  onSelectCustomView,
  onCreateCustomView,
  onEditCustomView,
}: {
  onDockToWatch?: () => void;
  onExpand?: () => void;
  hideRail?: boolean;
  externalCategory?: KitCategoryFilter;
  onCategoryChange?: (next: KitCategoryFilter) => void;
  onSummaryChange?: (summary: { tab: KitViewTab; counts: KitCategoryCounts }) => void;
  dock?: ReactNode;
  onFallbackToLibrary?: (names: string[]) => void;
  onJevCompleted?: (run: JevSearchRun, fromCache: boolean) => void;
  activeCustomViewId?: string | null;
  customViewsNav?: readonly CustomViewNavItem[];
  onSelectCustomView?: (id: string | null) => void;
  onCreateCustomView?: () => void;
  onEditCustomView?: (id: string) => void;
}) {
  const soundReveal = useStudio((s) => s.soundReveal);
  const favorites = useStudio((s) => s.favorites.sounds);
  const favoriteIds = useMemo(() => new Set(favorites), [favorites]);
  const kit = useSoundKit(true);
  const previewTargetClip = kit.videoPreview.active ? kit.videoPreview.targetClip : null;
  const selectKitSounds = useMemo(() => createKitSoundSelector(), []);
  const { libraryItems, narrationName, hasEditableClip, editableSelectedCount, selectedClipNames } =
    useStudio((s) => selectKitSounds(s, previewTargetClip));
  const nowPlaying = useSyncExternalStore(subscribeAudition, listening, listening);

  useEffect(() => {
    void ensureSoundLibrary();
    return acquireWorkbenchMount();
  }, []);

  useEffect(() => {
    if (kit.state.abSlots.length) warmAbAudio(kit.state.abSlots);
  }, [kit.state.abSlots]);

  const [chosenTab, setChosenTab] = useState<KitViewTab | null>(sessionView.chosenTab);
  const [internalCategory, setInternalCategory] = useState<KitCategoryFilter>(
    externalCategory ?? sessionView.category,
  );
  const category: KitCategoryFilter = externalCategory ?? internalCategory;
  const setCategory = useCallback(
    (next: KitCategoryFilter) => {
      setInternalCategory(next);
      onCategoryChange?.(next);
    },
    [onCategoryChange],
  );
  const [query, setQuery] = useState(sessionView.query);
  const deferredQuery = useDeferredValue(query);
  const [activeTag, setActiveTag] = useState(sessionView.activeTag);
  const [poolScope, setPoolScope] = useState<PopularPoolScope>(sessionView.poolScope);
  const [includeSynth, setIncludeSynth] = useState(sessionView.includeSynth);
  const [includeMc, setIncludeMc] = useState(sessionView.includeMc);
  const [sortBy, setSortBy] = useState<KitSortBy>(sessionView.sortBy);
  const [groupMode, setGroupMode] = useState<KitGroupMode>(sessionView.groupMode);
  const [focusTags, setFocusTags] = useState<string[]>(sessionView.focusTags);
  const [focusCategories, setFocusCategories] = useState<KitCategoryId[]>(
    sessionView.focusCategories,
  );
  const [promotingId, setPromotingId] = useState<string | null>(null);

  const handlePromoteGlobal = useCallback(async (row: KitRow) => {
    setPromotingId(row.id);
    try {
      const res = await promoteAudioToGlobal(row.id, row.title);
      say(
        res.alreadyGlobal
          ? `"${row.title}" is already in Global library`
          : `Added "${res.item.title || row.title}" to Global library${res.fromFilm ? ` (from ${res.fromFilm})` : ""}`,
        3200,
      );
    } catch (error) {
      say(audioAssetError(error), 4500);
    } finally {
      setPromotingId((cur) => (cur === row.id ? null : cur));
    }
  }, []);
  const [selectedAbSlot, setSelectedAbSlot] = useState(sessionView.selectedAbSlot);
  const [focusedId, setFocusedId] = useState<string | null>(sessionView.focusedId);
  const [metaOpenId, setMetaOpenId] = useState<string | null>(null);
  const [similarId, setSimilarId] = useState<string | null>(sessionView.similarId);
  const [filterOpen, setFilterOpen] = useState(false);
  const [shuffleSeed, setShuffleSeed] = useState<number | null>(null);
  const [gridCols, setGridCols] = useState(1);
  const [jevModal, setJevModal] = useState<{
    open: boolean;
    initialQuery: string;
    scope: JevSearchScope;
    candidateIds: string[];
  } | null>(null);
  type KitRevealUi =
    | { kind: "idle" }
    | { kind: "scrolling"; id: string; revealedId: string | null; filterIds: string[] | null }
    | { kind: "revealed"; id: string; filterIds: string[] | null }
    | { kind: "filtered"; filterIds: string[] };
  const [revealUi, setRevealUi] = useState<KitRevealUi>({ kind: "idle" });
  const revealFilterIds =
    revealUi.kind === "scrolling" || revealUi.kind === "revealed" || revealUi.kind === "filtered"
      ? revealUi.filterIds
      : null;
  const pendingScrollId = revealUi.kind === "scrolling" ? revealUi.id : null;
  const revealedId =
    revealUi.kind === "scrolling"
      ? revealUi.revealedId
      : revealUi.kind === "revealed"
        ? revealUi.id
        : null;
  const setRevealFilterIds = (filterIds: string[] | null) =>
    setRevealUi((prev) => {
      if (filterIds) {
        return prev.kind === "scrolling"
          ? { ...prev, filterIds }
          : prev.kind === "revealed"
            ? { ...prev, filterIds }
            : { kind: "filtered", filterIds };
      }
      if (prev.kind === "scrolling") return { ...prev, filterIds: null };
      if (prev.kind === "revealed") return { ...prev, filterIds: null };
      return { kind: "idle" };
    });
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRevealSeqRef = useRef(0);
  const searchId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const workbenchRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const kitScrollToRef = useRef<
    ((index: number, align?: "auto" | "center" | "start" | "end") => void) | null
  >(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(
    () => () => {
      if (revealTimerRef.current !== null) clearTimeout(revealTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    saveSessionView({
      chosenTab,
      category,
      query,
      activeTag,
      poolScope,
      includeSynth,
      includeMc,
      sortBy,
      groupMode,
      focusTags,
      focusCategories,
      selectedAbSlot,
      focusedId,
      similarId,
    });
  }, [
    chosenTab,
    category,
    query,
    activeTag,
    poolScope,
    includeSynth,
    includeMc,
    sortBy,
    groupMode,
    focusTags,
    focusCategories,
    selectedAbSlot,
    focusedId,
    similarId,
  ]);

  const defaultTab: KitViewTab = useMemo(() => {
    const items = Object.values(kit.state.items);
    if (items.some((x) => x.status === "core")) return "core";
    return "popular";
  }, [kit.state.items]);
  const tab: KitViewTab = chosenTab && chosenTab !== "inbox" ? chosenTab : defaultTab;
  const setTab = (next: KitViewTab) => setChosenTab(next);
  const pinTab = () => {
    if (chosenTab === null) setChosenTab(tab);
  };

  const kitItems = kit.state.items;
  const poolOpts = useMemo(
    () => ({ scope: poolScope, includeSynth, includeMc, narrationName }),
    [poolScope, includeSynth, includeMc, narrationName],
  );
  const popularPool = useMemo(
    () =>
      buildPopularPool(
        libraryItems,
        { version: 1, items: kitItems, abSlots: [], decisions: [], customViews: [] },
        poolOpts,
      ),
    [libraryItems, kitItems, poolOpts],
  );
  const counts = useMemo(
    () =>
      computeCategoryCounts(
        libraryItems,
        { version: 1, items: kitItems, abSlots: [], decisions: [], customViews: [] },
        poolOpts,
        popularPool,
      ),
    [libraryItems, kitItems, poolOpts, popularPool],
  );
  const activeCustomView = useMemo(
    () =>
      activeCustomViewId
        ? ((kit.state.customViews ?? []).find((v) => v.id === activeCustomViewId) ?? null)
        : null,
    [activeCustomViewId, kit.state.customViews],
  );
  const effectiveSortBy: KitSortBy = activeCustomView ? activeCustomView.sortBy : sortBy;
  const effectiveGroupMode: KitGroupMode = activeCustomView ? activeCustomView.groupMode : groupMode;
  const availableTags = useMemo(
    () => collectAvailableTags(kit.state, libraryItems),
    [kit.state, libraryItems],
  );
  const kitUsedTags = useMemo(() => allKitTags(kit.state), [kit.state]);
  const resolvedCustomViewsNav = useMemo<readonly CustomViewNavItem[]>(() => {
    if (customViewsNav) return customViewsNav;
    return (kit.state.customViews ?? []).map((view) => ({
      id: view.id,
      name: view.name,
      icon: view.icon,
      count: countCustomViewRows(view, libraryItems, kit.state, popularPool, narrationName),
    }));
  }, [customViewsNav, kit.state, libraryItems, popularPool, narrationName]);
  useEffect(() => {
    onSummaryChange?.({ tab, counts });
  }, [tab, counts, onSummaryChange]);
  const baseRows = useMemo(
    () =>
      buildKitRows({
        library: libraryItems,
        kitState: kit.state,
        tab,
        category: activeCustomView ? "all" : category,
        query: deferredQuery,
        tag: activeCustomView ? "" : activeTag,
        poolScope,
        includeSynth,
        includeMc,
        narrationName,
        popularPool,
        favoriteIds,
        sortBy: effectiveSortBy,
        customView: activeCustomView,
      }),
    [
      libraryItems,
      kit.state,
      tab,
      category,
      deferredQuery,
      activeTag,
      poolScope,
      includeSynth,
      includeMc,
      narrationName,
      popularPool,
      favoriteIds,
      effectiveSortBy,
      activeCustomView,
    ],
  );
  const revealedRows = useMemo(() => {
    if (!revealFilterIds) return baseRows;
    const abIndexMap = new Map<string, number>();
    kit.state.abSlots.forEach((slotId, idx) => abIndexMap.set(slotId, idx));
    const qWords = deferredQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const out: KitRow[] = [];
    for (const id of revealFilterIds) {
      const lib = itemOf(id) ?? null;
      const item = Object.hasOwn(kit.state.items, id) ? kit.state.items[id]! : null;
      const cat =
        item?.category ??
        (lib ? classifyPopularSound(lib) : null) ??
        (lib?.kind === "bgm" ? "bgm" : "foley-core");
      if (category !== "all" && cat !== category) continue;
      const kind: "bgm" | "sfx" | "mc" = lib?.kind ?? (cat === "bgm" ? "bgm" : "sfx");
      const seconds = Number(lib?.seconds ?? 0);
      const originalTitle = cleanAudioTitle(lib?.title?.trim() || id, { mc: kind === "mc" });
      const displayName = item?.displayName?.trim() ?? "";
      const title = displayName || originalTitle;
      if (qWords.length) {
        const hay =
          `${id} ${title} ${originalTitle} ${cat} ${lib?.source ?? ""} ${item?.tags.join(" ") ?? ""} ${item?.note ?? ""}`
            .replaceAll("_", " ")
            .toLowerCase();
        if (!qWords.every((w) => hay.includes(w))) continue;
      }
      out.push({
        id,
        favoriteId: id,
        title,
        displayName,
        originalTitle,
        category: cat,
        status: item?.status ?? null,
        item,
        libraryItem: lib,
        missingFromLibrary: !lib,
        seconds,
        durationLabel: seconds > 0 ? formatSoundDuration(seconds, kind) : "—",
        sourceLabel: lib ? sourceTitle(sourceOf(lib)) : "Not in film library",
        kind,
        variantCount: 1,
        variantIds: [id],
        abIndex: abIndexMap.get(id) ?? -1,
        rating: item?.rating ?? 0,
        tags: item?.tags ?? [],
        note: item?.note ?? "",
        elo: item?.elo ?? 1500,
        wins: item?.wins ?? 0,
        losses: item?.losses ?? 0,
        picks: item?.picks ?? 0,
      });
    }
    return out;
  }, [baseRows, revealFilterIds, kit.state, category, deferredQuery]);
  const rows = useMemo(() => {
    const ordered = revealFilterIds ? revealedRows : baseRows;
    if (shuffleSeed === null || revealFilterIds) return ordered;
    const active: KitRow[] = [];
    const passed: KitRow[] = [];
    for (const r of ordered) {
      if (r.status === "pass") passed.push(r);
      else active.push(r);
    }
    const shuffledActive = shuffleLibraryGroups(
      active.map((row) => ({ key: row.id, row })),
      shuffleSeed,
    ).map((x) => x.row);
    return [...shuffledActive, ...passed];
  }, [baseRows, revealedRows, revealFilterIds, shuffleSeed]);
  const handleShuffle = useCallback(() => {
    setShuffleSeed((prev) => {
      const next = (Math.floor(Math.random() * 0x7fffffff) ^ ((prev ?? 0) + 1)) || 1;
      return next === prev ? next + 1 : next;
    });
    kitScrollToRef.current?.(0, "start");
  }, []);
  const pendingScrollIdx = pendingScrollId
    ? rows.findIndex((r) => r.id === pendingScrollId || r.variantIds.includes(pendingScrollId))
    : -1;
  const hasKitGrid = kit.loaded && rows.length > 0;
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el || !hasKitGrid || typeof ResizeObserver === "undefined") return;
    const scrollEl = (el.firstElementChild as HTMLElement | null) ?? el;
    const syncCols = () => {
      const style = getComputedStyle(scrollEl);
      const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const minCardPx = KIT_GRID_MIN_CARD_REM * rootPx;
      const avail = Math.max(0, scrollEl.clientWidth - pad);
      const next = Math.max(
        1,
        Math.min(4, Math.floor((avail + KIT_GRID_GAP_PX) / (minCardPx + KIT_GRID_GAP_PX))),
      );
      setGridCols((prev) => (prev === next ? prev : next));
    };
    syncCols();
    const ro = new ResizeObserver(syncCols);
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [hasKitGrid]);
  const { virtualEntries, passedTotal, dividerEntryIdx } = useMemo(() => {
    if (revealFilterIds) {
      return {
        virtualEntries: chunkRows(rows, gridCols).map(
          (chunk): KitVirtualEntry => ({ kind: "grid-row", rows: chunk }),
        ),
        passedTotal: 0,
        dividerEntryIdx: -1,
      };
    }
    const activeRows: KitRow[] = [];
    const passedRows: KitRow[] = [];
    for (const r of rows) {
      if (r.status === "pass") passedRows.push(r);
      else activeRows.push(r);
    }
    const entries: KitVirtualEntry[] = [];
    if (effectiveGroupMode !== "none" && activeRows.length > 0) {
      const grouped = groupKitRows(activeRows, {
        mode: effectiveGroupMode,
        selectedTags: activeCustomView ? activeCustomView.tags : focusTags,
        selectedCategories: activeCustomView ? activeCustomView.categories : focusCategories,
      });
      for (const grp of grouped) {
        if (grp.rows.length === 0) continue;
        entries.push({
          kind: "section",
          key: grp.key,
          label: grp.label,
          count: grp.rows.length,
          isOther: grp.isOther,
        });
        for (const chunk of chunkRows(grp.rows, gridCols)) {
          entries.push({ kind: "grid-row", rows: chunk });
        }
      }
    } else {
      for (const chunk of chunkRows(activeRows, gridCols)) {
        entries.push({ kind: "grid-row", rows: chunk });
      }
    }
    let divIdx = -1;
    if (passedRows.length > 0) {
      divIdx = entries.length;
      entries.push({ kind: "divider", count: passedRows.length });
      for (const chunk of chunkRows(passedRows, gridCols)) {
        entries.push({ kind: "grid-row", rows: chunk });
      }
    }
    return {
      virtualEntries: entries,
      passedTotal: passedRows.length,
      dividerEntryIdx: divIdx,
    };
  }, [
    rows,
    revealFilterIds,
    gridCols,
    effectiveGroupMode,
    activeCustomView,
    focusTags,
    focusCategories,
  ]);
  const rowEntryIndex = useMemo(() => {
    const map = new Map<string, number>();
    virtualEntries.forEach((entry, idx) => {
      if (entry.kind === "grid-row") {
        for (const r of entry.rows) map.set(r.id, idx);
      }
    });
    return map;
  }, [virtualEntries]);
  const rowEntryIndexRef = useRef(rowEntryIndex);
  useEffect(() => {
    rowEntryIndexRef.current = rowEntryIndex;
  }, [rowEntryIndex]);
  const estimateKitEntrySize = useCallback(
    (index: number) => {
      const kind = virtualEntries[index]?.kind;
      return kind === "divider" || kind === "section" ? KIT_DIVIDER_PX : KIT_ESTIMATED_ROW_PX;
    },
    [virtualEntries],
  );
  const focusedRow =
    rows.find(
      (r) => r.id === focusedId || (focusedId !== null && r.variantIds.includes(focusedId)),
    ) ??
    rows[0] ??
    null;
  const stickyKitKeys = useMemo(() => {
    const out: string[] = [];
    const pushForRowId = (id: string) => {
      const idx = rowEntryIndex.get(id);
      if (idx === undefined) return;
      const entry = virtualEntries[idx];
      if (!entry) return;
      const key = kitEntryKey(entry);
      if (!out.includes(key)) out.push(key);
    };
    if (focusedRow) pushForRowId(focusedRow.id);
    if (revealedId) {
      const revRow = rows.find((r) => r.id === revealedId || r.variantIds.includes(revealedId));
      if (revRow) pushForRowId(revRow.id);
    }
    if (pendingScrollId) {
      const pendRow = rows.find(
        (r) => r.id === pendingScrollId || r.variantIds.includes(pendingScrollId),
      );
      if (pendRow) pushForRowId(pendRow.id);
    }
    return out;
  }, [focusedRow, revealedId, pendingScrollId, rows, rowEntryIndex, virtualEntries]);

  useEffect(() => {
    if (!soundReveal || soundReveal.seq === lastRevealSeqRef.current) return;
    if (soundReveal.target !== "kit" && soundReveal.target !== "auto") return;
    if (!kit.loaded) return;
    let cancelled = false;
    void ensureSoundLibrary().then(() => {
      if (cancelled || soundReveal.seq === lastRevealSeqRef.current) return;
      const eligible = soundReveal.names.filter((n) => n !== narrationName);
      lastRevealSeqRef.current = soundReveal.seq;
      clearSoundReveal(soundReveal.seq);
      if (soundReveal.category && !eligible.length) {
        const cat = soundReveal.category;
        const itemsInCat = Object.values(kit.state.items).filter((x) => x.category === cat);
        const nextTab: KitViewTab = itemsInCat.some((x) => x.status === "core")
          ? "core"
          : "popular";
        setRevealFilterIds(null);
        setQuery("");
        setActiveTag("");
        setCategory(cat);
        setChosenTab(nextTab);
        return;
      }
      if (!eligible.length) {
        if (soundReveal.names.length) {
          say("Voiceover clips live in All Library");
          onFallbackToLibrary?.(soundReveal.names);
        }
        return;
      }

      const startReveal = (id: string, filterIds: string[] | null) => {
        setRevealUi({ kind: "scrolling", id, revealedId: id, filterIds });
        if (revealTimerRef.current !== null) clearTimeout(revealTimerRef.current);
        revealTimerRef.current = setTimeout(() => {
          setRevealUi((prev) => {
            if (prev.kind === "scrolling") return { ...prev, revealedId: null };
            if (prev.kind === "revealed") {
              return prev.filterIds
                ? { kind: "filtered", filterIds: prev.filterIds }
                : { kind: "idle" };
            }
            return prev;
          });
          revealTimerRef.current = null;
        }, 2200);
      };

      if (eligible.length > 1) {
        setQuery("");
        setActiveTag("");
        setCategory("all");
        setFocusedId(eligible[0]!);
        startReveal(eligible[0]!, eligible);
        return;
      }

      const id = eligible[0]!;
      const tracked = Object.hasOwn(kit.state.items, id) ? kit.state.items[id]! : null;
      const libItem = itemOf(id) ?? null;
      const inferredCategory =
        tracked?.category ?? (libItem ? classifyPopularSound(libItem) : null);
      if (!tracked && (!libItem || !inferredCategory)) {
        say("Not in Core Kit's 8 popular categories — opened in All Library");
        onFallbackToLibrary?.([id]);
        return;
      }

      setQuery("");
      setActiveTag("");
      setCategory(inferredCategory ?? "all");
      if (tracked?.status === "core") setTab("core");
      else if (tracked?.status === "ban") setTab("ban");
      else {
        setTab("popular");
        if (libItem) {
          if (isBulkPopularSource(libItem)) setPoolScope("all");
          if (originOf(libItem) === "synth") setIncludeSynth(true);
          if (libItem.kind === "mc") setIncludeMc(true);
        }
      }
      setFocusedId(id);
      startReveal(id, null);
    });
    return () => {
      cancelled = true;
    };
  }, [soundReveal, kit.loaded, kit.state.items, narrationName, onFallbackToLibrary, setCategory]);

  useEffect(() => {
    if (!pendingScrollId) return;
    if (query !== deferredQuery) return;
    const finishScroll = () =>
      setRevealUi((prev) => {
        if (prev.kind !== "scrolling") return prev;
        if (prev.revealedId) {
          return { kind: "revealed", id: prev.revealedId, filterIds: prev.filterIds };
        }
        return prev.filterIds
          ? { kind: "filtered", filterIds: prev.filterIds }
          : { kind: "idle" };
      });
    if (pendingScrollIdx < 0) {
      if (!kit.loaded || !libraryItems.length) return;
      const frame = requestAnimationFrame(finishScroll);
      return () => cancelAnimationFrame(frame);
    }
    const targetRow = rows[pendingScrollIdx];
    if (!targetRow) return;
    const domId = targetRow.id;
    const entryIdx = rowEntryIndex.get(domId);
    if (entryIdx === undefined) return;
    kitScrollToRef.current?.(entryIdx, "center");
    let refineFrame: number | null = null;
    const frame = requestAnimationFrame(() => {
      kitScrollToRef.current?.(entryIdx, "center");
      refineFrame = requestAnimationFrame(() => {
        finishScroll();
        const rowEl = listRef.current?.querySelector<HTMLElement>(
          `[data-kit-row="${CSS.escape(domId)}"]`,
        );
        rowEl?.querySelector<HTMLElement>("[data-kit-row-focus]")?.focus({ preventScroll: true });
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (refineFrame !== null) cancelAnimationFrame(refineFrame);
    };
  }, [
    pendingScrollIdx,
    pendingScrollId,
    query,
    deferredQuery,
    rows,
    rowEntryIndex,
    kit.loaded,
    libraryItems.length,
  ]);

  const focusKitRow = (id: string | null) => {
    requestAnimationFrame(() => {
      if (id) {
        const entryIdx = rowEntryIndexRef.current.get(id);
        if (entryIdx !== undefined) kitScrollToRef.current?.(entryIdx, "auto");
        requestAnimationFrame(() => {
          const el = listRef.current?.querySelector<HTMLElement>(
            `[data-kit-row="${CSS.escape(id)}"]`,
          );
          if (el) {
            el.querySelector<HTMLElement>("[data-kit-row-focus]")?.focus({ preventScroll: true });
            return;
          }
          workbenchRef.current?.focus({ preventScroll: true });
        });
        return;
      }
      workbenchRef.current?.focus({ preventScroll: true });
    });
  };

  const stopRowPlaybackIfActive = (rowId: string) => {
    const live = getSoundKitSnapshot();
    if (live.videoPreview.active && live.videoPreview.soundId === rowId) {
      stopVideoPreview(true);
    } else if (live.loudnessPlayingId === rowId || listening() === rowId) {
      stopMiniStudioBuffer();
      stopAudition();
    }
  };

  const auditionRow = (row: KitRow, forcePlay = true) => {
    pinTab();
    setFocusedId(row.id);
    if (row.missingFromLibrary) return;
    playKitSound(row.id, { forcePlay, loudnessMatch: false });
  };

  const triageRow = async (row: KitRow, status: KitStatus) => {
    pinTab();
    const removesFromTab =
      (tab === "core" && status !== "core") ||
      (tab === "ban" && status !== "ban") ||
      (tab === "popular" && status === "ban");
    const sinksToBottom = status === "pass" && tab === "popular";
    const activeRows = rows.filter((r) => r.status !== "pass");
    const passedRows = rows.filter((r) => r.status === "pass");
    let nextId: string | null;
    if (sinksToBottom) {
      nextId = nextFocusAfterTriage(activeRows, row.id);
    } else if (row.status === "pass") {
      nextId = nextFocusAfterTriage(passedRows, row.id) ?? nextFocusAfterTriage(rows, row.id);
    } else if (removesFromTab) {
      nextId = nextFocusAfterTriage(activeRows, row.id);
    } else if (tab === "popular") {
      const activeIdx = activeRows.findIndex((r) => r.id === row.id);
      nextId =
        activeIdx >= 0 && activeIdx + 1 < activeRows.length
          ? activeRows[activeIdx + 1]!.id
          : row.id;
    } else {
      nextId = row.id;
    }
    const saved = await saveKitItem({
      id: row.id,
      category: row.category,
      status,
      addedBy: "human",
    });
    if (!saved) return;
    if (status === "core") say(`Approved "${row.title}" into Core Kit · Ctrl+Z to undo`);
    else if (status === "pass") say(`Passed "${row.title}" — pushed to bottom · Ctrl+Z to undo`);
    else if (status === "ban") say(`Banned "${row.title}" — Ctrl+Z to undo`);
    else say(`Restored "${row.title}" to Popular Pool · Ctrl+Z to undo`);

    if (nextId === null) {
      stopRowPlaybackIfActive(row.id);
      setFocusedId(null);
      focusKitRow(null);
      return;
    }

    const nextRow = nextId !== row.id ? rows.find((r) => r.id === nextId) : null;
    const autoPlayNext = Boolean(
      nextRow && !nextRow.missingFromLibrary && (status === "ban" || status === "pass"),
    );
    if ((removesFromTab || sinksToBottom) && !autoPlayNext) {
      stopRowPlaybackIfActive(row.id);
    }
    if (nextId !== row.id) {
      setFocusedId(nextId);
      focusKitRow(nextId);
      if (autoPlayNext && nextRow) {
        playKitSound(nextRow.id, { forcePlay: true, loudnessMatch: false });
      }
    } else {
      focusKitRow(row.id);
    }
  };

  const rateRow = async (row: KitRow, rating: number) => {
    pinTab();
    const saved = await saveKitItem({
      id: row.id,
      category: row.category,
      rating,
      addedBy: "human",
    });
    if (!saved) return;
    say(
      rating > 0
        ? `Rated "${row.title}" ${rating}/5★ · Ctrl+Z to undo`
        : `Cleared rating for "${row.title}" · Ctrl+Z to undo`,
    );
  };

  const restorePassedRow = async (row: KitRow) => {
    pinTab();
    const passedRows = rows.filter((r) => r.status === "pass");
    const nextId = nextFocusAfterTriage(passedRows, row.id) ?? nextFocusAfterTriage(rows, row.id);
    const keepRecord =
      kit.state.abSlots.includes(row.id) ||
      row.rating > 0 ||
      row.tags.length > 0 ||
      row.note.length > 0 ||
      row.wins > 0 ||
      row.losses > 0 ||
      row.picks > 0;
    const saved = keepRecord
      ? await saveKitItem({
          id: row.id,
          category: row.category,
          status: "inbox",
          addedBy: "human",
        })
      : await removeKitItem(row.id);
    if (!saved) return;
    say(`Restored "${row.title}" to Popular Pool`);
    if (nextId && nextId !== row.id) {
      setFocusedId(nextId);
      focusKitRow(nextId);
    } else if (keepRecord) {
      setFocusedId(row.id);
      focusKitRow(row.id);
    } else {
      stopRowPlaybackIfActive(row.id);
      setFocusedId(null);
      focusKitRow(null);
    }
  };

  const handleOpenJev = useCallback(() => {
    const unscoredRows = buildKitRows({
      library: libraryItems,
      kitState: kit.state,
      tab,
      category,
      query: "",
      tag: activeTag,
      poolScope,
      includeSynth,
      includeMc,
      narrationName,
      popularPool,
      favoriteIds,
    });
    const candidateIds = unscoredRows.filter((r) => !r.missingFromLibrary).map((r) => r.id);
    const tabLabel = VIEW_TABS.find((t) => t.id === tab)?.label ?? "Core Kit";
    const catLabel =
      category === "all"
        ? "All"
        : (KIT_CATEGORIES.find((c) => c.id === category)?.title ?? category);
    const scope: JevSearchScope = {
      mode: "kit",
      kitTab: tab,
      kitCategory: category,
      label: `${tabLabel} · ${catLabel}`,
    };
    setJevModal({
      open: true,
      initialQuery: query,
      scope,
      candidateIds,
    });
  }, [
    libraryItems,
    kit.state,
    tab,
    category,
    activeTag,
    poolScope,
    includeSynth,
    includeMc,
    narrationName,
    popularPool,
    favoriteIds,
    query,
  ]);

  const selectCategory = (next: KitCategoryFilter) => {
    pinTab();
    onSelectCustomView?.(null);
    setRevealFilterIds(null);
    setCategory(next);
    setActiveTag("");
  };

  const handleTabKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    const nextIdx =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? VIEW_TABS.length - 1
          : (idx + (e.key === "ArrowRight" ? 1 : -1) + VIEW_TABS.length) % VIEW_TABS.length;
    const next = VIEW_TABS[nextIdx];
    if (!next) return;
    setTab(next.id);
    tabRefs.current[nextIdx]?.focus();
  };

  const restoreWorkbenchFocus = () => {
    requestAnimationFrame(() => {
      workbenchRef.current?.focus({ preventScroll: true });
    });
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) {
        if (
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest("input, textarea"))
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
        if (kit.canUndo) void undoKit();
        return;
      }
      if (k === "y" || (k === "z" && e.shiftKey)) {
        if (
          e.target instanceof HTMLElement &&
          (e.target.isContentEditable || e.target.closest("input, textarea"))
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
        if (kit.canRedo) void redoKit();
        return;
      }
      return;
    }
    if (e.altKey || e.shiftKey) return;
    const key = e.key;
    if (!shouldInterceptKitKey(e.target, key)) return;
    const lower = key.toLowerCase();
    const consume = () => {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
    };

    if (key === "Escape") {
      if (similarId) {
        consume();
        const closingId = similarId;
        setSimilarId(null);
        focusKitRow(closingId);
      } else if (kit.videoPreview.active) {
        consume();
        stopVideoPreview(true);
      }
      return;
    }

    if (key === "1" || key === "2" || key === "3" || key === "4") {
      consume();
      const slotIdx = Number(key) - 1;
      const slotId = kit.state.abSlots[slotIdx];
      if (!slotId) return;
      setSelectedAbSlot(slotIdx);
      if (rows.some((r) => r.id === slotId)) setFocusedId(slotId);
      playKitSound(slotId, { forcePlay: true, loudnessMatch: true });
      return;
    }

    const targetRowId = resolveKitTargetRowId(e.target);
    const activeRow = (targetRowId ? rows.find((r) => r.id === targetRowId) : null) ?? focusedRow;

    if (key === "ArrowDown" || key === "ArrowUp") {
      consume();
      if (!rows.length) return;
      const curIdx = activeRow ? rows.findIndex((r) => r.id === activeRow.id) : -1;
      const nextIdx = stepFocusIndex(curIdx, key === "ArrowDown" ? 1 : -1, rows.length);
      const nextRow = rows[nextIdx];
      if (!nextRow) return;
      auditionRow(nextRow, true);
      focusKitRow(nextRow.id);
      return;
    }

    if (key === " ") {
      consume();
      if (!activeRow) return;
      if (kit.videoPreview.active && kit.videoPreview.soundId === activeRow.id) {
        stopVideoPreview(true);
      } else {
        auditionRow(activeRow, false);
      }
      return;
    }

    if (lower === "k") {
      consume();
      if (activeRow && activeRow.status !== "core") void triageRow(activeRow, "core");
      return;
    }

    if (lower === "p") {
      consume();
      if (activeRow && (activeRow.status === null || activeRow.status === "inbox")) {
        void triageRow(activeRow, "pass");
      }
      return;
    }

    if (lower === "x") {
      consume();
      if (activeRow && activeRow.status !== "ban") void triageRow(activeRow, "ban");
      return;
    }

    if (lower === "a") {
      consume();
      if (!activeRow || activeRow.status === "ban") return;
      pinTab();
      void toggleKitAbSlot(activeRow.id);
      return;
    }

    if (lower === "s") {
      consume();
      if (!activeRow) return;
      setSimilarId((cur) => (cur === activeRow.id ? null : activeRow.id));
    }
  };

  const activeSortOption =
    SORT_OPTIONS.find((opt) => opt.id === effectiveSortBy) ?? SORT_OPTIONS[0]!;
  const activeGroupOption =
    GROUP_OPTIONS.find((opt) => opt.id === effectiveGroupMode) ?? GROUP_OPTIONS[0]!;
  const hasActiveFilter = Boolean(
    query.trim() || activeTag || category !== "all" || revealFilterIds || activeCustomView,
  );
  const isPoolFiltered = poolScope === "all" || includeSynth || includeMc;
  const filterTitle = isPoolFiltered
    ? `Filter: ${[poolScope === "all" && "All packs", includeSynth && "Synth", includeMc && "MC"]
        .filter(Boolean)
        .join(" · ")}`
    : "Pool & source filters";

  return (
    <div
      ref={workbenchRef}
      tabIndex={-1}
      data-sound-kit
      data-keep-click-focus
      role="region"
      aria-label="Core Sound Kit workbench"
      onKeyDown={handleKeyDown}
      className="@container flex min-h-0 flex-1 flex-col overflow-hidden outline-none"
    >
      {(kit.warning || (kit.error && kit.loaded)) && (
        <div className="border-border/50 flex-none border-b px-3 py-1.5">
          <Alert variant="warn">
            <AlertTriangle aria-hidden />
            <AlertDescription>{kit.warning || kit.error}</AlertDescription>
            {kit.error && (
              <AlertAction>
                <Button variant="secondary" size="xs" onClick={() => void reloadSoundKit()}>
                  Retry
                </Button>
              </AlertAction>
            )}
          </Alert>
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {!hideRail && (
          <SoundKitCategoryRail
            tab={tab}
            category={category}
            counts={counts}
            onSelect={selectCategory}
            customViews={resolvedCustomViewsNav}
            activeCustomViewId={activeCustomViewId}
            onSelectCustomView={(id) => onSelectCustomView?.(id)}
            onCreateCustomView={onCreateCustomView}
            onEditCustomView={onEditCustomView}
          />
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <div className="border-border/50 flex flex-none flex-col gap-1.5 border-b px-3 pt-1.5 pb-1.5 @[560px]:gap-2 @[560px]:pt-2.5 @[560px]:pb-2">
            <SoundKitCategoryStrip
              tab={tab}
              category={category}
              counts={counts}
              onSelect={selectCategory}
              customViews={resolvedCustomViewsNav}
              activeCustomViewId={activeCustomViewId}
              onSelectCustomView={(id) => onSelectCustomView?.(id)}
              onCreateCustomView={onCreateCustomView}
              onEditCustomView={onEditCustomView}
            />

            <div className="flex items-center gap-1.5">
              <div className="border-input bg-backdrop focus-within:border-ring focus-within:ring-ring flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md border ps-2.5 pe-1 focus-within:ring-1">
                <label
                  htmlFor={searchId}
                  className="flex h-full min-w-0 flex-1 cursor-text items-center gap-1.5"
                >
                  <Search aria-hidden className="text-foreground/70 size-4 flex-none" />
                  <input
                    id={searchId}
                    ref={searchInputRef}
                    type="text"
                    role="searchbox"
                    value={query}
                    placeholder="Search Core Kit…"
                    aria-label="Filter Core Sound Kit"
                    onChange={(e) => {
                      pinTab();
                      if (revealFilterIds) setRevealFilterIds(null);
                      setQuery(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && !query) return;
                      e.stopPropagation();
                      e.nativeEvent.stopPropagation();
                      if (e.key === "Escape") {
                        e.preventDefault();
                        setQuery("");
                      }
                    }}
                    className="text-ui text-foreground placeholder:text-foreground/65 h-full min-w-0 flex-1 bg-transparent pe-1 outline-none"
                  />
                </label>
                {query && (
                  <Button
                    variant="tool"
                    size="icon-sm"
                    aria-label="Clear kit search"
                    onClick={() => {
                      setQuery("");
                      searchInputRef.current?.focus();
                    }}
                  >
                    <X />
                  </Button>
                )}
              </div>

              <Tip label="AI semantic JEV search across this Core Kit scope">
                <Button
                  variant="tool"
                  size="sm"
                  aria-label="Open JEV AI search for Core Kit"
                  onClick={handleOpenJev}
                  className="flex-none"
                >
                  <Sparkles data-icon="inline-start" />
                  JEV
                </Button>
              </Tip>

              {!revealFilterIds && (
                <Tip
                  label={
                    shuffleSeed !== null
                      ? "Shuffle again (new random order)"
                      : "Shuffle sounds randomly"
                  }
                >
                  <Button
                    variant="tool"
                    size="icon-sm"
                    aria-pressed={shuffleSeed !== null}
                    aria-label={
                      shuffleSeed !== null ? "Shuffle Core Kit again" : "Shuffle Core Kit randomly"
                    }
                    disabled={rows.length <= 1}
                    onClick={handleShuffle}
                    className="flex-none"
                  >
                    <Shuffle />
                  </Button>
                </Tip>
              )}

              <AssetFolders
                label="Open audio folders"
                ids={["sfx-project", "sfx-global", "bgm-project", "bgm-global", "voice-imports"]}
              />

              {tab === "popular" && !revealFilterIds && (
                <DropdownMenu open={filterOpen} onOpenChange={setFilterOpen}>
                  <DropdownMenuTrigger
                    render={
                      <FilterTriggerButton
                        active={isPoolFiltered}
                        open={filterOpen}
                        title={filterTitle}
                        aria-label={filterTitle}
                      />
                    }
                  />
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Popular pool</DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={poolScope}
                        onValueChange={(v) => {
                          pinTab();
                          setPoolScope(v as PopularPoolScope);
                        }}
                      >
                        <DropdownMenuRadioItem value="curated">
                          Curated packs (clean list)
                        </DropdownMenuRadioItem>
                        <DropdownMenuRadioItem value="all">
                          All packs (incl. Sonniss & OpenFilm)
                        </DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Extra sources</DropdownMenuLabel>
                      <DropdownMenuCheckboxItem
                        checked={includeSynth}
                        onCheckedChange={(v) => {
                          pinTab();
                          setIncludeSynth(Boolean(v));
                        }}
                      >
                        Include code / synth sounds
                      </DropdownMenuCheckboxItem>
                      <DropdownMenuCheckboxItem
                        checked={includeMc}
                        onCheckedChange={(v) => {
                          pinTab();
                          setIncludeMc(Boolean(v));
                        }}
                      >
                        Include Minecraft (.ogg)
                      </DropdownMenuCheckboxItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {!activeCustomView && (
                <div
                  role="tablist"
                  aria-label="Sound Kit status views"
                  className="bg-raised-2 border-border/60 inline-flex items-center rounded-lg border p-0.5"
                >
                  {VIEW_TABS.map((t, idx) => {
                    const selected = tab === t.id && !revealFilterIds;
                    const count = counts.totals[t.id];
                    return (
                      <button
                        key={t.id}
                        ref={(el) => {
                          tabRefs.current[idx] = el;
                        }}
                        type="button"
                        role="tab"
                        tabIndex={selected ? 0 : -1}
                        aria-selected={selected}
                        onKeyDown={(e) => handleTabKeyDown(e, idx)}
                        onClick={() => {
                          setRevealFilterIds(null);
                          setTab(t.id);
                        }}
                        className={cn(
                          "studio-press focus-visible:ring-ring text-tag inline-flex h-6 items-center gap-1 rounded-md px-2 font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
                          selected
                            ? "bg-tint text-primary-text"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <span className="hidden @min-[500px]:inline">{t.label}</span>
                        <span className="@min-[500px]:hidden">{t.shortLabel}</span>
                        <span
                          className={cn(
                            "tabular-nums",
                            selected ? "text-primary-text/90" : "text-muted-foreground",
                          )}
                        >
                          {count.toLocaleString()}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {!revealFilterIds && !activeCustomView && (
                <>
                  <DropdownMenu>
                    <Tip label={`Sort order: ${activeSortOption.label}`}>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="tool"
                            size="xs"
                            aria-label={`Sort Core Kit: ${activeSortOption.label}`}
                          />
                        }
                      >
                        <ArrowUpDown data-icon="inline-start" />
                        <span>{activeSortOption.shortLabel}</span>
                      </DropdownMenuTrigger>
                    </Tip>
                    <DropdownMenuContent align="start" className="w-48">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>Sort sounds</DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          value={sortBy}
                          onValueChange={(v) => setSortBy(v as KitSortBy)}
                        >
                          {SORT_OPTIONS.map((opt) => (
                            <DropdownMenuRadioItem key={opt.id} value={opt.id}>
                              {opt.label}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>

                  <DropdownMenu>
                    <Tip label={`Group layout: ${activeGroupOption.label}`}>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="tool"
                            size="xs"
                            aria-pressed={groupMode !== "none"}
                            aria-label={`Group Core Kit: ${activeGroupOption.label}`}
                          />
                        }
                      >
                        <Layers data-icon="inline-start" />
                        <span>{activeGroupOption.shortLabel}</span>
                      </DropdownMenuTrigger>
                    </Tip>
                    <DropdownMenuContent align="start" className="w-52">
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>Group & focus</DropdownMenuLabel>
                        <DropdownMenuRadioGroup
                          value={groupMode}
                          onValueChange={(v) => setGroupMode(v as KitGroupMode)}
                        >
                          {GROUP_OPTIONS.map((opt) => (
                            <DropdownMenuRadioItem key={opt.id} value={opt.id}>
                              {opt.label}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              )}

              {shuffleSeed !== null && !revealFilterIds && (
                <AudioFilterChip
                  label="Random"
                  onClear={() => {
                    setShuffleSeed(null);
                    kitScrollToRef.current?.(0, "start");
                  }}
                />
              )}

              {passedTotal > 0 && dividerEntryIdx >= 0 && !revealFilterIds && (
                <Tip label={`Jump to ${passedTotal.toLocaleString()} passed sounds at bottom`}>
                  <Button
                    variant="tool"
                    size="xs"
                    onClick={() => kitScrollToRef.current?.(dividerEntryIdx, "start")}
                  >
                    Passed ({passedTotal.toLocaleString()})
                  </Button>
                </Tip>
              )}

              <div className="ms-auto flex items-center gap-1">
                <Tip
                  label={
                    kit.lastUndoLabel ? `Undo: ${kit.lastUndoLabel} (Ctrl+Z)` : "Undo (Ctrl+Z)"
                  }
                >
                  <Button
                    variant="quiet"
                    size="icon-sm"
                    aria-label="Undo kit change"
                    disabled={!kit.canUndo}
                    onClick={() => {
                      void undoKit().finally(restoreWorkbenchFocus);
                    }}
                  >
                    <Undo2 />
                  </Button>
                </Tip>
                <Tip
                  label={
                    kit.lastRedoLabel ? `Redo: ${kit.lastRedoLabel} (Ctrl+Y)` : "Redo (Ctrl+Y)"
                  }
                >
                  <Button
                    variant="quiet"
                    size="icon-sm"
                    aria-label="Redo kit change"
                    disabled={!kit.canRedo}
                    onClick={() => {
                      void redoKit().finally(restoreWorkbenchFocus);
                    }}
                  >
                    <Redo2 />
                  </Button>
                </Tip>

                <Popover>
                  <Tip label="Keyboard shortcuts">
                    <PopoverTrigger
                      render={
                        <Button variant="quiet" size="icon-sm" aria-label="Keyboard shortcuts" />
                      }
                    >
                      <Keyboard />
                    </PopoverTrigger>
                  </Tip>
                  <PopoverContent align="end" className="w-64">
                    <div className="flex flex-col gap-2">
                      <p className="text-foreground text-xs font-semibold">Core Kit shortcuts</p>
                      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs">
                        <dt className="flex items-center gap-0.5">
                          <Kbd>↑</Kbd>
                          <Kbd>↓</Kbd>
                        </dt>
                        <dd className="text-muted-foreground">Play previous / next</dd>
                        <dt>
                          <Kbd>Space</Kbd>
                        </dt>
                        <dd className="text-muted-foreground">Play / pause</dd>
                        <dt className="flex items-center gap-0.5">
                          <Kbd>K</Kbd>
                          <Kbd>P</Kbd>
                          <Kbd>X</Kbd>
                        </dt>
                        <dd className="text-muted-foreground">Keep · Pass · Ban</dd>
                        <dt>
                          <Kbd>S</Kbd>
                        </dt>
                        <dd className="text-muted-foreground">Find similar</dd>
                        <dt className="flex items-center gap-0.5">
                          <Kbd>A</Kbd>
                          <Kbd>1–4</Kbd>
                        </dt>
                        <dd className="text-muted-foreground">Toggle A/B · Switch slots</dd>
                        <dt className="flex items-center gap-0.5">
                          <Kbd>Ctrl+Z</Kbd>
                          <Kbd>Ctrl+Y</Kbd>
                        </dt>
                        <dd className="text-muted-foreground">Undo / redo kit change</dd>
                      </dl>
                    </div>
                  </PopoverContent>
                </Popover>

                {onExpand && (
                  <Tip label="Expand Core Sound Kit Studio">
                    <Button
                      variant="quiet"
                      size="icon-sm"
                      aria-label="Expand Core Sound Kit Studio"
                      onClick={onExpand}
                    >
                      <Maximize2 />
                    </Button>
                  </Tip>
                )}
              </div>
            </div>

            {activeCustomView && (
              <div
                data-custom-view-banner={activeCustomView.id}
                className="border-primary/40 bg-tint/35 flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span aria-hidden className="text-sm leading-none">
                    {activeCustomView.icon}
                  </span>
                  <span className="text-foreground truncate font-semibold">
                    {activeCustomView.name}
                  </span>
                  <span className="text-muted-foreground truncate">
                    ·{" "}
                    {[
                      activeCustomView.scope === "core"
                        ? "Core Kit"
                        : activeCustomView.scope === "popular"
                          ? "Popular Pool"
                          : "All",
                      activeSortOption.shortLabel,
                      activeCustomView.minRating > 0 ? `${activeCustomView.minRating}★+` : null,
                      activeCustomView.tags.length
                        ? activeCustomView.tags.map((t) => `#${t}`).join(" ")
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                <div className="flex flex-none items-center gap-1">
                  {onEditCustomView && (
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => onEditCustomView(activeCustomView.id)}
                    >
                      <Pencil data-icon="inline-start" />
                      Edit view
                    </Button>
                  )}
                  {onSelectCustomView && (
                    <Button variant="ghost" size="xs" onClick={() => onSelectCustomView(null)}>
                      Close
                    </Button>
                  )}
                </div>
              </div>
            )}

            {revealFilterIds && (
              <div className="border-primary/40 bg-tint/40 flex items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs">
                <span className="text-primary-text truncate font-medium">
                  Showing {rows.length} selected sounds
                </span>
                <Button variant="ghost" size="xs" onClick={() => setRevealFilterIds(null)}>
                  Show all
                </Button>
              </div>
            )}

            {effectiveGroupMode === "selected-vs-other" &&
              !activeCustomView &&
              !revealFilterIds && (
                <HorizontalScrollRail
                  label="Focus top section (others stay in Other below)"
                  leftLabel="Scroll focus options left"
                  rightLabel="Scroll focus options right"
                  edgesKey={`focus:${focusCategories.join(",")}:${focusTags.join(",")}`}
                  className="items-center gap-1"
                >
                  <span className="text-tag text-muted-foreground flex-none pe-0.5 font-medium">
                    Top section:
                  </span>
                  {KIT_CATEGORIES.map((cat) => {
                    const selected = focusCategories.includes(cat.id as KitCategoryId);
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setFocusCategories((prev) =>
                            prev.includes(cat.id as KitCategoryId)
                              ? prev.filter((id) => id !== cat.id)
                              : [...prev, cat.id as KitCategoryId],
                          )
                        }
                        className={cn(
                          "studio-press focus-visible:ring-ring text-tag h-6 flex-none rounded-full border px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
                          selected
                            ? "border-primary/50 bg-tint text-primary-text font-medium"
                            : "border-border/60 text-muted-foreground hover:text-foreground bg-transparent",
                        )}
                      >
                        {cat.title}
                      </button>
                    );
                  })}
                  {kitUsedTags.map((tag) => {
                    const selected = focusTags.includes(tag);
                    return (
                      <button
                        key={`tag:${tag}`}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          setFocusTags((prev) =>
                            prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
                          )
                        }
                        className={cn(
                          "studio-press focus-visible:ring-ring text-tag h-6 flex-none rounded-full border px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
                          selected
                            ? "border-primary/50 bg-tint text-primary-text font-medium"
                            : "border-border/60 text-muted-foreground hover:text-foreground bg-transparent",
                        )}
                      >
                        #{tag}
                      </button>
                    );
                  })}
                </HorizontalScrollRail>
              )}

            {effectiveGroupMode !== "selected-vs-other" &&
              kitUsedTags.length > 0 &&
              !activeCustomView &&
              !revealFilterIds && (
                <HorizontalScrollRail
                  label="Filter by your tags"
                  leftLabel="Scroll tags left"
                  rightLabel="Scroll tags right"
                  edgesKey={`${category}:${activeTag}:${kitUsedTags.length}`}
                  className="gap-1"
                >
                  {kitUsedTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={activeTag === tag}
                      onClick={() => {
                        pinTab();
                        setActiveTag((cur) => (cur === tag ? "" : tag));
                      }}
                      className={cn(
                        "studio-press focus-visible:ring-ring text-tag h-6 flex-none rounded-full border px-2 whitespace-nowrap transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none",
                        activeTag === tag
                          ? "border-primary/50 bg-tint text-primary-text font-medium"
                          : "border-border/60 text-muted-foreground hover:text-foreground bg-transparent",
                      )}
                    >
                      #{tag}
                    </button>
                  ))}
                </HorizontalScrollRail>
              )}
          </div>

          {!kit.loaded && !kit.error ? (
            <div
              role="status"
              aria-busy="true"
              aria-label="Loading Core Sound Kit"
              className="flex min-h-0 flex-1 flex-col gap-2 px-3 py-2"
            >
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : !kit.loaded && kit.error ? (
            <div className="flex min-h-0 flex-1 items-center justify-center p-4">
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <AlertTriangle />
                  </EmptyMedia>
                  <EmptyTitle>Could not load Core Sound Kit</EmptyTitle>
                  <EmptyDescription>
                    <span className="text-muted-foreground">
                      {kit.error}. Check that Live Studio is running and retry.
                    </span>
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={kit.loading}
                    onClick={() => void reloadSoundKit()}
                  >
                    Retry
                  </Button>
                </EmptyContent>
              </Empty>
            </div>
          ) : rows.length === 0 ? (
            <div className="flex min-h-0 flex-1 items-center justify-center p-4">
              <Empty>
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Sparkles />
                  </EmptyMedia>
                  <EmptyTitle>
                    {hasActiveFilter
                      ? query.trim()
                        ? `No results for “${query.trim()}”`
                        : "No matching sounds"
                      : tab === "core"
                        ? "No Core Kit sounds yet"
                        : tab === "ban"
                          ? "No banned sounds"
                          : "No matching sounds"}
                  </EmptyTitle>
                  <EmptyDescription>
                    <span className="text-muted-foreground">
                      {hasActiveFilter
                        ? "Clear active filters or switch to another category to keep browsing."
                        : tab === "core"
                          ? "Audition Popular Pool and press K to approve sounds into your Core Kit."
                          : tab === "ban"
                            ? "Sounds you ban with X appear here so you can restore them anytime."
                            : "No vault sounds match these popular categories yet."}
                    </span>
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent>
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {hasActiveFilter && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setQuery("");
                          setActiveTag("");
                          setCategory("all");
                          setRevealFilterIds(null);
                          onSelectCustomView?.(null);
                        }}
                      >
                        Reset filters
                      </Button>
                    )}
                    {tab === "popular" && poolScope === "curated" && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          pinTab();
                          setPoolScope("all");
                        }}
                      >
                        Search all packs
                      </Button>
                    )}
                    {tab !== "popular" && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setTab("popular");
                          setActiveTag("");
                        }}
                      >
                        Browse Popular Pool
                      </Button>
                    )}
                  </div>
                </EmptyContent>
              </Empty>
            </div>
          ) : (
            <div
              ref={listRef}
              style={
                {
                  "--sound-grid-cols": gridCols,
                  "--sound-grid-gap": `${KIT_GRID_GAP_PX}px`,
                } as CSSProperties
              }
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <VirtualList
                items={virtualEntries}
                getKey={kitEntryKey}
                estimateSize={estimateKitEntrySize}
                gap={KIT_GRID_GAP_PX}
                overscan={6}
                measure={false}
                role="list"
                ariaLabel="Sound kit candidates"
                className="scroll-fade px-3 py-3"
                stickyKeys={stickyKitKeys}
                scrollToRef={kitScrollToRef}
                resetKey={`${tab}\0${category}\0${deferredQuery}\0${activeTag}\0${poolScope}\0${includeSynth}\0${includeMc}\0${effectiveSortBy}\0${effectiveGroupMode}\0${activeCustomView?.id ?? ""}\0${focusCategories.join(",")}\0${focusTags.join(",")}\0${shuffleSeed ?? ""}\0${revealFilterIds?.join(",") ?? ""}`}
                renderItem={(entry) => {
                  if (entry.kind === "section") {
                    return (
                      <div
                        role="presentation"
                        data-kit-group-section={entry.key}
                        className={cn(
                          "text-tag flex items-center gap-2 pt-2 pb-0.5 font-semibold",
                          entry.isOther ? "text-muted-foreground" : "text-primary-text",
                        )}
                      >
                        <span className="whitespace-nowrap">
                          {entry.label} ({entry.count.toLocaleString()})
                        </span>
                        <span className="bg-border/70 h-px flex-1" aria-hidden />
                      </div>
                    );
                  }
                  if (entry.kind === "divider") {
                    return (
                      <div
                        role="presentation"
                        data-kit-passed-divider=""
                        className="text-tag text-muted-foreground flex items-center gap-2 pt-2 pb-0.5"
                      >
                        <span className="bg-border/70 h-px flex-1" aria-hidden />
                        <span className="whitespace-nowrap">
                          Passed ({entry.count.toLocaleString()}) · still searchable by AI
                        </span>
                        <span className="bg-border/70 h-px flex-1" aria-hidden />
                      </div>
                    );
                  }
                  return (
                    <div className="grid h-[92px] grid-cols-[repeat(var(--sound-grid-cols),minmax(0,1fr))] items-stretch gap-x-(--sound-grid-gap)">
                      {entry.rows.map((row) => {
                        const isFocused = focusedRow?.id === row.id;
                        const isPlaying = kit.videoPreview.active
                          ? kit.videoPreview.soundId === row.id
                          : kit.loudnessPlayingId === row.id || nowPlaying === row.id;
                        return (
                          <KitRowCard
                            key={row.id}
                            row={row}
                            tab={tab}
                            isFocused={isFocused}
                            isPlaying={isPlaying}
                            isTimelineSelected={row.variantIds.some((vid) =>
                              selectedClipNames.has(vid),
                            )}
                            isRevealed={
                              revealedId !== null &&
                              (revealedId === row.id || row.variantIds.includes(revealedId))
                            }
                            hasSelectedClip={hasEditableClip}
                            selectedClipCount={editableSelectedCount}
                            similarOpen={similarId === row.id}
                            metaOpen={metaOpenId === row.id}
                            availableTags={availableTags}
                            onFocus={() => setFocusedId(row.id)}
                            onStartCarry={onDockToWatch}
                            onToggleMeta={() => {
                              setFocusedId(row.id);
                              setMetaOpenId((cur) => (cur === row.id ? null : row.id));
                            }}
                            onTogglePlay={() => {
                              if (isPlaying) {
                                if (kit.videoPreview.active) stopVideoPreview(true);
                                else
                                  playKitSound(row.id, { forcePlay: false, loudnessMatch: false });
                              } else {
                                auditionRow(row, false);
                              }
                            }}
                            onTriage={(nextStatus) => {
                              void triageRow(row, nextStatus);
                            }}
                            onRate={(rating) => {
                              void rateRow(row, rating);
                            }}
                            onRestorePass={() => {
                              void restorePassedRow(row);
                            }}
                            onToggleAb={() => {
                              pinTab();
                              void toggleKitAbSlot(row.id);
                            }}
                            onToggleSimilar={() =>
                              setSimilarId((cur) => (cur === row.id ? null : row.id))
                            }
                            onApply={() => void applyKitSoundToFilm(row.id, row.category)}
                            promotingGlobal={promotingId === row.id}
                            onPromoteGlobal={() => void handlePromoteGlobal(row)}
                            onBatchSwitch={() => {
                              stopVideoPreview(true);
                              const editable = get().clips.filter(
                                (ref) => clipOf(ref) && !locked(ref),
                              );
                              const switched = swapSounds(editable, row.id);
                              if (switched > 0) {
                                say(
                                  `Switched ${switched} ${switched === 1 ? "clip" : "clips"} to ${row.title} · Ctrl+Z to undo`,
                                );
                              }
                            }}
                            onRemove={() => {
                              pinTab();
                              const nextId = nextFocusAfterTriage(rows, row.id);
                              void removeKitItem(row.id).then((saved) => {
                                if (!saved) return;
                                stopRowPlaybackIfActive(row.id);
                                setFocusedId(nextId);
                                focusKitRow(nextId);
                                say(`Removed "${row.title}" from Sound Kit · Ctrl+Z to undo`);
                              });
                            }}
                            onSaveDisplayName={(displayName) => {
                              pinTab();
                              void saveKitItem({
                                id: row.id,
                                category: row.category,
                                ...(row.status ? { status: row.status } : {}),
                                displayName,
                                addedBy: "human",
                              }).then((saved) => {
                                if (!saved) return;
                                say(
                                  displayName
                                    ? `Renamed to "${displayName}" · Ctrl+Z to undo`
                                    : `Reset name to "${row.originalTitle}" · Ctrl+Z to undo`,
                                );
                              });
                            }}
                            onSaveCategory={(nextCategory) => {
                              pinTab();
                              void saveKitItem({
                                id: row.id,
                                category: nextCategory,
                                ...(row.status ? { status: row.status } : {}),
                                addedBy: "human",
                              }).then((saved) => {
                                if (!saved) return;
                                say(`Moved "${row.title}" to ${nextCategory} · Ctrl+Z to undo`);
                              });
                            }}
                            onSaveTags={(tags) => {
                              pinTab();
                              void saveKitItem({
                                id: row.id,
                                category: row.category,
                                ...(row.status ? { status: row.status } : {}),
                                tags,
                                addedBy: "human",
                              });
                            }}
                            onSaveNote={(note) => {
                              pinTab();
                              void saveKitItem({
                                id: row.id,
                                category: row.category,
                                ...(row.status ? { status: row.status } : {}),
                                note,
                                addedBy: "human",
                              });
                            }}
                          />
                        );
                      })}
                    </div>
                  );
                }}
              />
            </div>
          )}

          {similarId && (
            <SoundKitSimilarDrawer
              targetId={similarId}
              fallbackCategory={
                rows.find((r) => r.id === similarId)?.category ??
                (category !== "all" ? category : "foley-core")
              }
              kitState={kit.state}
              videoMode={false}
              videoPreview={kit.videoPreview}
              loudnessPlayingId={kit.loudnessPlayingId}
              onPinTab={pinTab}
              onRestoreFocus={restoreWorkbenchFocus}
              onClose={() => {
                const closingId = similarId;
                setSimilarId(null);
                focusKitRow(closingId);
              }}
            />
          )}

          <SoundKitAbDeck
            state={kit.state}
            reasons={kit.reasons}
            videoMode={false}
            videoPreview={kit.videoPreview}
            loudnessPlayingId={kit.loudnessPlayingId}
            abLoudnessMatch={kit.abLoudnessMatch}
            activeCategory={category}
            selectedSlot={selectedAbSlot}
            onSelectSlotIndex={setSelectedAbSlot}
            onSelectSlot={(id) => {
              if (rows.some((r) => r.id === id)) setFocusedId(id);
            }}
            onPinTab={pinTab}
            onDockToWatch={onDockToWatch}
            onRestoreFocus={restoreWorkbenchFocus}
          />
          {dock}
          {jevModal && (
            <JevSearchModal
              open={jevModal.open}
              onOpenChange={(open) => {
                if (!open) setJevModal((prev) => (prev ? { ...prev, open: false } : null));
              }}
              initialQuery={jevModal.initialQuery}
              scope={jevModal.scope}
              candidateIds={jevModal.candidateIds}
              onCompleted={(run, fromCache) => {
                setJevModal((prev) => (prev ? { ...prev, open: false } : null));
                onJevCompleted?.(run, fromCache);
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
});
