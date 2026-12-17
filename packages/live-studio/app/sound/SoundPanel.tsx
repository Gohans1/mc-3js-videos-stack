import {
  ArrowLeftRight,
  AudioWaveform,
  Box,
  ChevronDown,
  Film,
  FolderHeart,
  Globe,
  ListChecks,
  ListMusic,
  Loader2,
  LocateFixed,
  type LucideIcon,
  Maximize2,
  Mic,
  MoreHorizontal,
  Music,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  Search,
  SearchX,
  Shuffle,
  Sparkles,
  Star,
  StickyNote,
  Tag,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  createContext,
  type CSSProperties,
  lazy,
  memo,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  startTransition,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { shallow } from "zustand/shallow";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { isSafeSoundId, type KitCategoryId } from "../../src/sound-kit-classify.mjs";
import type { SharedVoiceEntry } from "../../src/voice-library.mjs";
import {
  ChipGroup,
  EmptyCard,
  FieldRow,
  KeyNav,
  Reset,
  SaveStatus,
  Section,
  Segmented,
  SliderRow,
} from "../components/inspector";
import { Tip } from "../components/Tip";
import { chunkRows } from "../components/virtual-utils";
import { VirtualList } from "../components/VirtualList";
import { canRedo, canUndo, redo, undo } from "../core/doc";
import { toggleFavorite } from "../core/favorites";
import { SHOTS } from "../core/filmMeta";
import { S } from "../core/state";
import { get, say, type StudioState, useDialogModal, useStudio } from "../core/store";
import { FPS, r3, stamp } from "../core/time";
import { useFrame } from "../core/useFrame";
import { seek, setPlaying } from "../playback/transport";
import { AssetFolders } from "./AssetFolders";
import { audioAssetError, promoteAudioToGlobal } from "./audio-assets";
import {
  type AsyncAudioSearchResult,
  isAudioSearchWorkerAvailable,
  requestAudioSearchWorker,
  subscribeAudioSearchWorkerAvailability,
  warmAudioSearchWorker,
} from "./audio-search-client";
import { AudioFilterChip } from "./AudioFilterChip";
import { AudioLibraryImport } from "./AudioLibraryImport";
const AudioSpeed = lazy(() =>
  import("./AudioSpeed").then((m) => ({ default: m.AudioSpeed })),
);
import { AuditionDock } from "./AuditionDock";
const ClipKitSwapBar = lazy(() =>
  import("./ClipKitSwapBar").then((m) => ({ default: m.ClipKitSwapBar })),
);
import { type Band, readEq, type Slope, withBands, withCut, withShelf, withWidth } from "./eq";
import { FilterTriggerButton } from "./FilterTriggerButton";
import { GAIN_KEY_EPS, gainAt, toggleGainKey, writeGain } from "./gain";
import { HorizontalScrollRail } from "./HorizontalScrollRail";
const JevSearchModal = lazy(() =>
  import("./JevSearchModal").then((m) => ({ default: m.JevSearchModal })),
);
const JevSearchView = lazy(() =>
  import("./JevSearchView").then((m) => ({ default: m.JevSearchView })),
);
import { startCarry } from "./lanes";
import {
  ALL,
  categoryHeading,
  cleanAudioTitle,
  CONTENT_ID_NOTE,
  type EditionFilter,
  editionOf,
  editionTitle,
  formatSoundDuration,
  groupLibraryFamilies,
  indexTimelineSounds,
  INITIAL_NAV,
  INITIAL_OPEN_GROUPS,
  itemVariantTitle,
  type LibraryGroup,
  type NavGroupId,
  type NavPick,
  type NavSection,
  type OpenGroups,
  type OriginFilter,
  originOf,
  originTitle,
  prepareLibraryNavState,
  resolveLibraryRevealPlan,
  searchPlaceholder,
  selectLibraryView,
  shuffleLibraryGroups,
  soundCardDetail,
  soundCardText,
  soundFavoriteId,
  type SoundKind,
  sourceForLibraryGroup,
  sourceOf,
  sourceTitle,
  stepNavHeader,
  timelineLibraryView,
  type YoursLeaf,
} from "./library-view";
import { decoded } from "./mixer";
const NormalizeClip = lazy(() =>
  import("./NormalizeClip").then((m) => ({ default: m.NormalizeClip })),
);
import { pictureTimeAt } from "./scene-spatial";
import { type ClipRef } from "./slice";
import {
  addClip,
  allClipsMuted,
  audibleName,
  auditionTarget,
  type Bed,
  clearSoundReveal,
  clipOf,
  cutAfter,
  edit,
  ensureSoundLibrary,
  familyItemsOf,
  isVoiceClip as isVoiceRef,
  itemOf,
  kindOf,
  type Lanes,
  lanes,
  library,
  type LibraryItem,
  lightSounds,
  listen,
  listening,
  loadPeaks,
  locked,
  maxClipLength,
  moveTo,
  moveToTrack,
  type OneShot,
  pickAt,
  pickNamesUses,
  preview,
  removeClip,
  removeClips,
  resetBasic,
  restore,
  revealSoundInAudio,
  setClips,
  setField,
  setTrack,
  snapshot,
  span,
  subscribeAudition,
  swapSound,
  swapSounds,
  toggleMuteClips,
  useCountOfNames,
  varyFamilyTakes,
} from "./sound";
import type * as SoundJevClientMod from "./sound-jev-client";
import type {
  JevScoreTier,
  JevSearchResultItem,
  JevSearchRun,
  JevSearchScope,
  JevSearchState,
} from "./sound-jev-client";
import type { CustomViewDraft } from "./CustomViewModal";
const CustomViewModal = lazy(() =>
  import("./CustomViewModal").then((m) => ({ default: m.CustomViewModal })),
);
const EMPTY_STRINGS: readonly string[] = [];
import {
  deleteCustomView,
  playKitSound,
  saveCustomView,
  saveKitItem,
  type SoundKitSnapshot,
  stopVideoPreview,
  useSoundKit,
} from "./sound-kit-client";
import {
  buildKitRows,
  collectAvailableTags,
  computeCategoryCounts,
  countCustomViewRows,
  inferLibraryKitCategory,
  type KitCategoryCounts,
  type KitCategoryFilter,
  type KitViewTab,
} from "./sound-kit-view";
import { type CustomViewNavItem, SoundKitCategoryButtons } from "./SoundKitCategoryNav";
import { StarRatingPicker } from "./StarRatingPicker";
const SoundMetaPopoverContent = lazy(() =>
  import("./SoundMetaPopover").then((m) => ({ default: m.SoundMetaPopoverContent })),
);
const SoundSwapPicker = lazy(() =>
  import("./SoundSwapPicker").then((m) => ({ default: m.SoundSwapPicker })),
);
const ReverbSection = lazy(() =>
  import("./SpatialInspector").then((m) => ({ default: m.ReverbSection })),
);
const SpatialSection = lazy(() =>
  import("./SpatialInspector").then((m) => ({ default: m.SpatialSection })),
);
import { playedPart, type SyncMode, syncPoint } from "./sync";
import { cachedVoiceClipLabel, useVoiceSync, useVoiceTakes } from "./voice-client";
import {
  syncVoiceLibraryNow,
  useCachedV4VoiceCount,
  useVoiceLibrary,
} from "./voice-library-client";
import {
  buildVoiceUseCaseIndex,
  DEFAULT_VOICE_FILTERS,
  EMPTY_VOICE_FACETS,
  EMPTY_VOICE_USE_CASE_INDEX,
  isVoiceStarId,
  selectVoicesFromIndex,
  voiceFacetOptions,
  type VoiceFilters,
  voiceLeavesWithFavs,
} from "./voice-library-view";
import {
  setVoicePlaygroundInlineOpen,
  setVoicePlaygroundWorkbenchOpen,
  useVoicePlaygroundSummary,
} from "./voice-playground-state";
import type * as VoicePlaygroundViewMod from "./voice-playground-view";
import { filterVoiceTakes } from "./voice-view";
import { voiceAssetEntries } from "./voice-asset-entries";
const VoiceAssets = lazy(() =>
  import("./VoiceAssets").then((m) => ({ default: m.VoiceAssets })),
);
const VoiceChanger = lazy(() =>
  import("./VoiceChanger").then((m) => ({ default: m.VoiceChanger })),
);
const VoiceClipSection = lazy(() =>
  import("./VoiceClipSection").then((m) => ({ default: m.VoiceClipSection })),
);
const VoiceoverList = lazy(() =>
  import("./VoiceoverList").then((m) => ({ default: m.VoiceoverList })),
);

const VoicePlaygroundInline = lazy(() =>
  import("./VoicePlaygroundWorkspace").then((m) => ({ default: m.VoicePlaygroundInline })),
);
const VoiceLibraryPane = lazy(() => import("./VoiceLibraryPane"));
const VoiceFilterMenu = lazy(() =>
  import("./VoiceLibraryFilters").then((m) => ({ default: m.VoiceFilterMenu })),
);
const VoiceFilterChips = lazy(() =>
  import("./VoiceLibraryFilters").then((m) => ({ default: m.VoiceFilterChips })),
);
const SoundKitWorkbench = lazy(() =>
  import("./SoundKitWorkbench").then((m) => ({ default: m.SoundKitWorkbench })),
);
const LibraryVotePane = lazy(() =>
  import("./LibraryVotePane").then((m) => ({ default: m.LibraryVotePane })),
);

const soundDoc = { snapshot, restore };
const SOUND_GRID_GAP_PX = 8;
const SOUND_GRID_MIN_CARD_REM = 15;
const SOUND_ESTIMATED_CARD_PX = 92;
const soundRowKey = (row: readonly LibraryGroup[]) => row[0]!.key;
const EMPTY_UNAVAILABLE_SET: ReadonlySet<string> = new Set<string>();
const EMPTY_JEV_STATE: JevSearchState = {
  loaded: false,
  loading: false,
  running: false,
  error: null,
  retentionDays: 30,
  provider: null,
  runs: [],
  activeRunId: null,
};
const readEmptyJevState = () => EMPTY_JEV_STATE;
const subscribeNoop = () => () => {};

function JevScoreBadge({
  rank,
  score,
  fit,
  vote,
  tier,
}: {
  rank: number;
  score: number;
  fit: number;
  vote: number;
  tier: JevScoreTier;
}) {
  const fitPct = Math.round(fit * 100);
  const votePct = Math.round(vote * 100);
  const tierClass =
    tier === "high"
      ? "bg-ok/15 text-ok-text border-ok/40"
      : tier === "medium"
        ? "bg-warn/15 text-warn-text border-warn/40"
        : "bg-destructive/15 text-destructive-text border-destructive/40";

  return (
    <span
      data-jev-score-tier={tier}
      title={`Fit ${fitPct}% · Choice ${votePct}% · Rank #${rank}`}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-xs leading-none font-semibold whitespace-nowrap tabular-nums",
        tierClass,
      )}
    >
      #{rank} · {score}%
    </span>
  );
}

const selectAuditionGenVoice = () => (auditionTarget() || listening()).startsWith("gv:");
const readActiveAuditionTarget = () => auditionTarget() || listening();
const selectGroupAuditionSlot = (variants: readonly LibraryItem[]): number => {
  const now = listening();
  const target = auditionTarget() || now;
  if (!now && !target) return 0;
  let playingIdx = -1;
  let targetIdx = -1;
  for (let i = 0; i < variants.length; i++) {
    const name = variants[i]!.name;
    if (playingIdx < 0 && name === now) playingIdx = i;
    if (targetIdx < 0 && name === target) targetIdx = i;
  }
  return (playingIdx + 1) * 1024 + (targetIdx + 1);
};
const EMPTY_FAVS: readonly string[] = [];
const EMPTY_FAV_SET = new Set<string>();
const EMPTY_LIBRARY_ITEMS: readonly LibraryItem[] = [];
const EMPTY_SEARCH_SCORES = new Map<LibraryItem, number>();
const EMPTY_PRECOMPUTED_SEARCH = {
  matched: EMPTY_LIBRARY_ITEMS,
  scores: EMPTY_SEARCH_SCORES,
};
const EMPTY_POPULAR_POOL: readonly never[] = [];
const EMPTY_VOICES: readonly SharedVoiceEntry[] = [];
const EMPTY_VOICE_SECTION = { count: 0, leaves: [] as const };

const SLOPES = ["6", "12", "24", "36"] as const;
const MAX_BANDS = 6;
type Filters = string[] | undefined;
const setFilters = (x: { filters?: string[] } | undefined, change: (f: Filters) => Filters) => {
  if (!x) return;
  const next = change(x.filters);
  if (next) x.filters = next;
  else delete x.filters;
};
const writeFilters = (l: Lanes, clip: ClipRef, change: (f: Filters) => Filters) =>
  setFilters(l[clip.list][clip.i] as { filters?: string[] }, change);
const writeTrackFilters = (l: Lanes, id: string, change: (f: Filters) => Filters) =>
  setFilters(
    l.tracks?.find((t) => t.id === id),
    change,
  );
const NO_EQ = (f: Filters) =>
  withBands(
    withShelf(withShelf(withCut(withCut(f, "low", 0), "high", 0), "low", 0, 0), "high", 0, 0),
    [],
  );

function EqSection({
  title,
  write,
  filters,
}: {
  title: string;
  write: (l: Lanes, change: (f: Filters) => Filters) => void;
  filters: Filters;
}) {
  const eq = readEq(filters);
  const slider = (
    label: string,
    value: number,
    [min, max, step]: [number, number, number],
    unit: string,
    change: (f: Filters, v: number) => Filters,
    more: {
      hint?: string;
      log?: boolean;
      origin?: number;
      digits?: number;
      compact?: boolean;
    } = {},
  ) => (
    <SliderRow
      label={label}
      value={value}
      min={min}
      max={max}
      step={step}
      digits={more.digits ?? 0}
      unit={unit}
      hint={more.hint}
      log={more.log}
      origin={more.origin}
      compact={more.compact}
      doc={soundDoc}
      preview={(v) => preview((l) => write(l, (f) => change(f, v)))}
      save={(v) => edit((l) => write(l, (f) => change(f, v)))}
    />
  );
  const cut = (kind: "low" | "high", label: string, hint: string) => {
    const off = kind === "low" ? 0 : 20000,
      hz = eq[kind],
      slope = eq[kind === "low" ? "lowSlope" : "highSlope"];
    return (
      <>
        {slider(
          label,
          hz || off,
          kind === "low" ? [0, 1000, 10] : [1000, 20000, 100],
          "Hz",
          (f, v) => withCut(f, kind, v === off ? 0 : v),
          { hint },
        )}
        {hz > 0 && (
          <FieldRow label="Slope">
            <Segmented
              label={`${label} slope in dB per octave`}
              value={String(slope) as (typeof SLOPES)[number]}
              items={SLOPES.map((id) => ({ id, title: `${id} dB` }))}
              onChange={(v) =>
                edit((l) => write(l, (f) => withCut(f, kind, hz, Number(v) as Slope)))
              }
              className="flex-1"
            />
          </FieldRow>
        )}
      </>
    );
  };
  const shelf = (kind: "low" | "high", label: string) => {
    const { f: hz, g } = eq[kind === "low" ? "lowShelf" : "highShelf"];
    return (
      <>
        {slider(label, g, [-15, 15, 0.5], "dB", (f, v) => withShelf(f, kind, hz, v), {
          origin: 0,
          digits: 1,
        })}
        {g !== 0 &&
          slider(
            `${label} from`,
            hz,
            kind === "low" ? [20, 1000, 1] : [1000, 20000, 10],
            "Hz",
            (f, v) => withShelf(f, kind, v, g),
            { log: true, compact: true },
          )}
      </>
    );
  };
  const band = (i: number, b: Band) => {
    const change = (f: Filters, patch: Partial<Band>) =>
      withBands(
        f,
        readEq(f).bands.map((x, j) => (j === i ? { ...x, ...patch } : x)),
      );
    return (
      <div key={i} className="flex flex-col gap-1 rounded-md border p-2">
        <div className="flex items-center justify-between">
          <span className="text-ui text-foreground/90">Band {i + 1}</span>
          <Tip label={`Remove band ${i + 1}`}>
            <Button
              variant="quiet"
              size="icon-sm"
              aria-label={`Remove band ${i + 1}`}
              onClick={() =>
                edit((l) =>
                  write(l, (f) =>
                    withBands(
                      f,
                      readEq(f).bands.filter((_, j) => j !== i),
                    ),
                  ),
                )
              }
            >
              <X />
            </Button>
          </Tip>
        </div>
        {slider("Frequency", b.f, [20, 20000, 1], "Hz", (f, v) => change(f, { f: v }), {
          log: true,
          compact: true,
        })}
        {slider("Gain", b.g, [-18, 18, 0.5], "dB", (f, v) => change(f, { g: v }), {
          origin: 0,
          digits: 1,
          compact: true,
        })}
        {slider("Q", b.q, [0.1, 10, 0.05], "", (f, v) => change(f, { q: v }), {
          digits: 2,
          compact: true,
          hint: "High Q notches a ring or whistle; 0.7-1 shapes the tone",
        })}
      </div>
    );
  };
  return (
    <Section
      title={title}
      right={
        <Reset
          label="Remove the cuts, shelves and bands"
          disabled={NO_EQ(filters)?.length === filters?.length}
          onClick={() => edit((l) => write(l, NO_EQ))}
        />
      }
    >
      {cut("low", "Low cut", "High-pass: 80-150 Hz clears rumble from clicks and foley; 0 is off")}
      {cut("high", "High cut", "Low-pass: 9-13 kHz softens hiss and harsh tops; 20 kHz is off")}
      {shelf("low", "Low shelf")}
      {shelf("high", "High shelf")}
      {eq.bands.map((b, i) => band(i, b))}
      {eq.bands.length < MAX_BANDS && (
        <Button
          variant="secondary"
          size="sm"
          className="h-8"
          onClick={() =>
            edit((l) =>
              write(l, (f) => withBands(f, [...readEq(f).bands, { f: 1000, q: 1, g: 0 }])),
            )
          }
        >
          <Plus /> Add band
        </Button>
      )}
    </Section>
  );
}

const SYNC: { id: SyncMode; label: string; tip: string }[] = [
  { id: "start", label: "Start", tip: "its start" },
  { id: "attack", label: "Attack", tip: "where it hits (impacts, clicks, keys)" },
  { id: "peak", label: "Peak", tip: "its loudest moment (whooshes, swells)" },
  { id: "end", label: "End", tip: "where it dies out (risers into a hit)" },
];
const syncToPlayhead = async (clip: ClipRef, mode: SyncMode) => {
  const c = clipOf(clip);
  if (!c) return;
  const [from, to] = span(clip),
    rate = (c.rate as number | undefined) ?? 1;
  const buf = mode === "start" ? null : await decoded(c.name);
  if (mode !== "start" && !buf) {
    say("This sound hasn't loaded yet. Try again in a moment");
    return;
  }
  let at = 0;
  if (buf) {
    const s0 = Math.round(((c.start as number | undefined) ?? 0) * buf.sampleRate),
      s1 = Math.min(buf.length, s0 + Math.round((to - from) * rate * buf.sampleRate));
    const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
    at = syncPoint(playedPart(channels, s0, s1, !!c.reverse), buf.sampleRate, mode) / rate;
  }
  moveTo(clip, S.t - at);
};

const serializeClipProps = (c: Bed | OneShot, bed: boolean): string => {
  const copy: Record<string, unknown> = {};
  for (const k of Object.keys(c)) {
    if (!bed && k === "at") continue;
    if (bed && (k === "from" || k === "to")) continue;
    copy[k] = (c as unknown as Record<string, unknown>)[k];
  }
  return JSON.stringify(copy);
};

const reverbContextKey = (from: number, to: number): string => {
  const mid = pictureTimeAt(0.5 * (from + to));
  let shotIdx = -1;
  for (let i = 0; i < SHOTS.length; i++) {
    if (SHOTS[i]!.t <= mid + 1e-4) shotIdx = i;
  }
  let spaceIdx = -1;
  const spaces = lanes?.spaces;
  if (spaces?.length) {
    for (let i = 0; i < spaces.length; i++) {
      const sp = spaces[i]!;
      if (mid >= sp.from && (sp.to === undefined || mid < sp.to)) {
        spaceIdx = i;
      }
    }
  }
  return `${shotIdx}:${spaceIdx}`;
};

type InspectorSnapshot = {
  sig: string;
  item: LibraryItem | undefined;
  c: Bed | OneShot;
  from: number;
  to: number;
  maxLen: number;
  clipLocked: boolean;
  isVoiceClip: boolean;
  siblings: readonly LibraryItem[];
};

const createInspectorSelector = (list: ClipRef["list"], i: number) => {
  const clip: ClipRef = { list, i };
  const bed = list === "beds";
  let lastSoundRev = -1;
  let lastTimingRev = -1;
  let current: InspectorSnapshot | null = null;
  return ({ soundRev, timingRev }: StudioState): InspectorSnapshot | null => {
    if (lastSoundRev === soundRev && lastTimingRev === timingRev) return current;
    lastSoundRev = soundRev;
    lastTimingRev = timingRev;
    const c = clipOf(clip);
    if (!c) {
      current = null;
      return null;
    }
    const [from, to] = span(clip);
    const duration = r3(to - from);
    const maxLen = bed ? 0 : r3(maxClipLength(c));
    const clipLocked = locked(clip);
    const isVoiceClip = isVoiceRef(clip);
    const item = itemOf(c.name);
    const siblings = isVoiceClip ? EMPTY_LIBRARY_ITEMS : familyItemsOf(c.name);
    const voiceLabel =
      isVoiceClip && lanes?.narration && c.name === lanes.narration
        ? cachedVoiceClipLabel(c as OneShot)
        : "";
    const sig = `${serializeClipProps(c, bed)}|${duration}|${maxLen}|${clipLocked ? 1 : 0}|${isVoiceClip ? 1 : 0}|${siblings.length}|${lanes?.narration ?? ""}|${lanes?.voice === false ? 0 : 1}|${voiceLabel}|${reverbContextKey(from, to)}|${JSON.stringify(lanes?.tracks ?? null)}|${JSON.stringify(lanes?.reverb ?? null)}|${JSON.stringify(lanes?.spaces ?? null)}`;
    if (current && current.sig === sig && current.item === item) return current;
    current = { sig, item, c, from, to, maxLen, clipLocked, isVoiceClip, siblings };
    return current;
  };
};

const ClipRunsReadout = memo(function ClipRunsReadout({ clip }: { clip: ClipRef }) {
  const text = useStudio((s) => {
    void s.soundRev;
    void s.timingRev;
    if (!clipOf(clip)) return "";
    const [from, to] = span(clip);
    return `${stamp(from)} – ${stamp(to)}`;
  });
  return <span className="text-ui min-w-0 flex-1 tabular-nums">{text}</span>;
});

const ClipVolumeWithKeys = memo(function ClipVolumeWithKeys({ clip }: { clip: ClipRef }) {
  useStudio((s) => s.soundRev);
  useStudio((s) => s.timingRev);
  useFrame();
  const c = clipOf(clip);
  if (!c) return null;
  const [from, to] = span(clip);
  const u = r3(Math.min(to - from, Math.max(0, Math.round((S.t - from) * FPS) / FPS)));
  const volume = gainAt(c, u);
  const keys = (c.gainKeys ?? []).filter((k) => k.t >= 0 && k.t <= to - from);
  const prev = keys.findLast((k) => k.t < u - GAIN_KEY_EPS);
  const next = keys.find((k) => k.t > u + GAIN_KEY_EPS);
  const here = keys.some((k) => Math.abs(k.t - u) < GAIN_KEY_EPS);
  return (
    <SliderRow
      label="Volume"
      value={volume}
      min={Math.min(-40, volume)}
      max={Math.max(20, volume)}
      step={0.1}
      digits={1}
      unit="dB"
      doc={soundDoc}
      preview={(v) => preview((l) => writeGain(l[clip.list][clip.i], u, v))}
      save={(v) => edit((l) => writeGain(l[clip.list][clip.i], u, v))}
      nav={
        <KeyNav
          what="volume"
          prev={!!prev}
          next={!!next}
          here={here}
          onPrev={() => prev && seek(from + prev.t)}
          onNext={() => next && seek(from + next.t)}
          onToggle={() => edit((l) => toggleGainKey(l[clip.list][clip.i], u))}
        />
      }
    />
  );
});

const ClipVolumeRow = memo(function ClipVolumeRow({
  clip,
  hasGainKeys,
  gain,
}: {
  clip: ClipRef;
  hasGainKeys: boolean;
  gain: number;
}) {
  if (hasGainKeys) return <ClipVolumeWithKeys clip={clip} />;
  const currentU = () => {
    const [from, to] = span(clip);
    return r3(Math.min(to - from, Math.max(0, Math.round((S.t - from) * FPS) / FPS)));
  };
  return (
    <SliderRow
      label="Volume"
      value={gain}
      min={Math.min(-40, gain)}
      max={Math.max(20, gain)}
      step={0.1}
      digits={1}
      unit="dB"
      doc={soundDoc}
      preview={(v) => preview((l) => writeGain(l[clip.list][clip.i], currentU(), v))}
      save={(v) => edit((l) => writeGain(l[clip.list][clip.i], currentU(), v))}
      nav={
        <KeyNav
          what="volume"
          prev={false}
          next={false}
          here={false}
          onPrev={() => {}}
          onNext={() => {}}
          onToggle={() => edit((l) => toggleGainKey(l[clip.list][clip.i], currentU()))}
        />
      }
    />
  );
});

const Inspector = memo(
  function Inspector({ clip, tab }: { clip: ClipRef; tab: "basic" | "voice" | "speed" }) {
    const selectInspector = useMemo(
      () => createInspectorSelector(clip.list, clip.i),
      [clip.list, clip.i],
    );
    const snap = useStudio(selectInspector);
    useVoiceSync();
    if (!snap) return null;
    const { c, from, to, maxLen, clipLocked, isVoiceClip, item, siblings } = snap;
    const bed = clip.list === "beds";
    const hasGainKeys = Boolean(c.gainKeys?.length);
    const track = lanes?.tracks.find((t) => t.id === c.track);
    const tracks = [
      ...(lanes?.tracks ?? []).map((t) => ({
        value: t.id,
        label: `${t.name}${t.lock ? " (locked)" : ""}`,
      })),
      { value: "new", label: "New track at the bottom" },
    ];
    const live = (key: string, scale: number) => (v: number) =>
      preview((l) => {
        if (key === "length") {
          const [curFrom] = span(clip);
          cutAfter(l.sfx[clip.i], "sfx", curFrom + v);
        } else ((bed ? l.beds : l.sfx)[clip.i] as Record<string, unknown>)[key] = v / scale;
      });
    const row = (
      label: string,
      key: "gain" | "fadeIn" | "fadeOut" | "duck" | "length" | "pan",
      value: number,
      min: number,
      max: number,
      step: number,
      unit: string,
      digits: number,
      hint?: string,
      scale = 1,
    ) => (
      <SliderRow
        label={label}
        value={value}
        min={min}
        max={max}
        step={step}
        digits={digits}
        unit={unit}
        hint={hint}
        origin={key === "pan" ? 0 : undefined}
        doc={soundDoc}
        preview={live(key, scale)}
        save={(v) => setField(clip, key, v / scale)}
      />
    );
    const hear = () => {
      const [curFrom] = span(clip);
      seek(Math.max(0, curFrom - 0.5));
      setPlaying(true);
    };
    const fadeMax = Math.max(0.05, Math.min(10, to - from)),
      fi = (c.fadeIn as number | undefined) ?? 0,
      fo = (c.fadeOut as number | undefined) ?? 0;
    const headerTitle =
      isVoiceClip && lanes?.narration && c.name === lanes.narration
        ? cachedVoiceClipLabel(c as OneShot)
        : item?.audioAssetKind && item.title
          ? item.title
          : item
            ? itemVariantTitle(item)
            : c.name;

    return (
      <div key={`${clip.list}${clip.i}`} className="flex min-w-0 flex-col">
        {clipLocked && (
          <p className="text-muted-foreground px-3 pb-2 text-xs">
            Track locked. Unlock it in the track header to edit.
          </p>
        )}
        <div className="flex items-center gap-2 px-3 pb-1">
          <Badge variant={isVoiceClip ? "voice" : "audio"}>
            {isVoiceClip ? "Voice" : bed ? "BED" : "SFX"}
          </Badge>
          {!isVoiceClip && item && originOf(item) === "synth" && <Badge variant="synth">Code</Badge>}
          {!isVoiceClip && item?.contentId && (
            <Badge variant="claim" title={CONTENT_ID_NOTE}>
              Content ID
            </Badge>
          )}
          {c.muted && <Badge variant="tag">Disabled</Badge>}
          <span
            className="text-ui text-muted-foreground min-w-0 flex-1 truncate"
            title={isVoiceClip ? headerTitle : item ? soundCardDetail(item) : c.name}
          >
            {headerTitle}
          </span>
          <Tip label={isVoiceClip ? "Reveal in Voice library" : "Reveal in Audio tab"}>
            <Button
              variant="secondary"
              size="xs"
              aria-label={`Reveal ${headerTitle} in ${isVoiceClip ? "Voice" : "Audio"} library`}
              onClick={() => revealSoundInAudio([clip], isVoiceClip ? "voice" : "auto")}
            >
              <LocateFixed data-icon="inline-start" />
              Reveal
            </Button>
          </Tip>
          <Tip label={c.muted ? "Enable clip (D)" : "Disable clip (D)"}>
            <Button
              variant="tool"
              size="icon-lg"
              disabled={clipLocked}
              className="pointer-coarse:size-10"
              aria-pressed={Boolean(c.muted)}
              aria-label={c.muted ? `Enable ${c.name}` : `Disable ${c.name}`}
              onClick={() => toggleMuteClips([clip])}
            >
              {c.muted ? <VolumeX /> : <Volume2 />}
            </Button>
          </Tip>
          <Tip label="Delete clip (Delete)">
            <Button
              variant="remove"
              size="icon-lg"
              disabled={clipLocked}
              className="-me-1 pointer-coarse:size-10"
              aria-label={`Delete ${c.name}`}
              onClick={() => removeClip(clip)}
            >
              <Trash2 />
            </Button>
          </Tip>
        </div>
        <fieldset aria-label="Selected clip" disabled={clipLocked} className="flex min-w-0 flex-col">
          <Suspense fallback={null}>
          {tab === "voice" ? (
            <VoiceChanger key={`voice:${clip.list}:${clip.i}`} clip={clip} />
          ) : tab === "speed" ? (
            <AudioSpeed key={`speed:${clip.list}:${clip.i}`} clip={clip} />
          ) : (
            <>
              {(c.dialogue || c.name === lanes?.narration) && <VoiceClipSection clip={clip} />}
              {!isVoiceClip && <ClipKitSwapBar clip={clip} className="mx-3" />}
              <Section
                title="Basic"
                right={
                  <Reset
                    label="Reset volume, pan and fades"
                    disabled={!c.gain && !hasGainKeys && !c.pan && !fi && !fo}
                    onClick={() => resetBasic(clip)}
                  />
                }
              >
                <ClipVolumeRow clip={clip} hasGainKeys={hasGainKeys} gain={c.gain ?? 0} />
                {row(
                  "Pan",
                  "pan",
                  Math.round((c.pan ?? 0) * 100),
                  -100,
                  100,
                  1,
                  "",
                  0,
                  "Left −100, right 100: put the sound where it is in the picture",
                  100,
                )}
                <SliderRow
                  label="Width"
                  value={Math.round(readEq(c.filters as Filters).width * 100)}
                  min={0}
                  max={200}
                  step={5}
                  digits={0}
                  unit="%"
                  origin={100}
                  hint="0 is mono, 100 as recorded, above 100 wider: narrow a busy bed under the voice"
                  doc={soundDoc}
                  preview={(v) =>
                    preview((l) => writeFilters(l, clip, (f) => withWidth(f, v / 100)))
                  }
                  save={(v) => edit((l) => writeFilters(l, clip, (f) => withWidth(f, v / 100)))}
                />
                {row("Fade in", "fadeIn", fi, 0, fadeMax, 0.05, "s", 2)}
                {row("Fade out", "fadeOut", fo, 0, fadeMax, 0.05, "s", 2)}
                {bed &&
                  row(
                    "Ducking under the voice",
                    "duck",
                    (c.duck as number | undefined) ?? 0,
                    0,
                    24,
                    1,
                    "dB",
                    0,
                  )}
                {bed && lanes?.voice === false && !lanes.narration && (
                  <p className="text-muted-foreground text-xs">
                    This film has no narration in its mix yet, so nothing ducks until it does.
                  </p>
                )}
                {!bed &&
                  row(
                    "Duration",
                    "length",
                    to - from,
                    1 / 30,
                    Math.max(1 / 30, maxLen),
                    0.01,
                    "s",
                    2,
                  )}
              </Section>
              <EqSection
                title="EQ"
                write={(l, change) => writeFilters(l, clip, change)}
                filters={c.filters as string[] | undefined}
              />
              <ReverbSection
                key={`rev:${clip.list}:${clip.i}`}
                clip={clip}
                c={c}
                from={from}
                to={to}
              />
              <SpatialSection key={`sp:${clip.list}:${clip.i}`} clip={clip} c={c} />
              <NormalizeClip key={`${clip.list}:${clip.i}`} clip={clip} />
              <Section title="Clip">
                <FieldRow label="Sound">
                  <SoundSwapPicker
                    value={c.name}
                    currentItem={item}
                    narrationName={lanes?.narration ?? null}
                    disabled={clipLocked}
                    onChange={(v) => swapSound(clip, v)}
                  />
                </FieldRow>
                {!isVoiceClip && siblings.length > 1 && (
                  <FieldRow label="Variant">
                    <ChipGroup
                      label="Sound variation"
                      value={c.name}
                      items={siblings.map((s, idx) => ({
                        id: s.name,
                        title: `#${s.variant ?? idx + 1}`,
                      }))}
                      onChange={(v) => v !== c.name && swapSound(clip, v)}
                      className="min-w-0 flex-1"
                    />
                  </FieldRow>
                )}
                <FieldRow label="Track">
                  <Select
                    items={tracks}
                    value={c.track ?? ""}
                    onValueChange={(v) => v && v !== c.track && moveToTrack(clip, v as string)}
                  >
                    <SelectTrigger className="h-8 w-full min-w-0" aria-label="Track">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {tracks.map((n) => (
                        <SelectItem key={n.value} value={n.value}>
                          {n.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FieldRow>
                {track && (
                  <SliderRow
                    label="Track volume"
                    value={track.gain ?? 0}
                    min={-30}
                    max={12}
                    step={0.5}
                    digits={1}
                    unit="dB"
                    origin={0}
                    hint={`Turns every clip on ${track.name} up or down, after its own volume`}
                    doc={soundDoc}
                    preview={(v) =>
                      preview((l) => {
                        const t = l.tracks.find((x) => x.id === track.id);
                        if (t) t.gain = v || undefined;
                      })
                    }
                    save={(v) => setTrack(track.id, { gain: v || undefined })}
                  />
                )}
                <FieldRow label="Runs">
                  <ClipRunsReadout clip={clip} />
                </FieldRow>
                {!bed && (
                  <FieldRow label="Sync">
                    {SYNC.map((m) => (
                      <Tip key={m.id} label={`Put ${m.tip} on the playhead`}>
                        <Button
                          variant="secondary"
                          size="sm"
                          className="h-8 min-w-0 flex-1"
                          onClick={() => void syncToPlayhead(clip, m.id)}
                        >
                          {m.label}
                        </Button>
                      </Tip>
                    ))}
                  </FieldRow>
                )}
                <div className="flex gap-2">
                  {bed && (
                    <Tip label="Move the clip's start to the playhead">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-8 flex-1"
                        onClick={() => moveTo(clip, S.t)}
                      >
                        Move to playhead
                      </Button>
                    </Tip>
                  )}
                  <Tip label="Plays from half a second before the clip">
                    <Button variant="secondary" size="sm" className="h-8 flex-1" onClick={hear}>
                      Listen
                    </Button>
                  </Tip>
                </div>
                {item?.license && (
                  <p className="text-muted-foreground text-xs">
                    {item.license}
                    {item.url && (
                      <>
                        {" "}
                        ·{" "}
                        <a
                          className="hover:text-foreground underline underline-offset-2"
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          source
                        </a>
                      </>
                    )}
                  </p>
                )}
              </Section>
              {track && (
                <EqSection
                  title={`Track EQ: ${track.name}`}
                  write={(l, change) => writeTrackFilters(l, track.id, change)}
                  filters={track.filters}
                />
              )}
            </>
          )}
          </Suspense>
        </fieldset>
      </div>
    );
  },
  (prev, next) =>
    prev.tab === next.tab && prev.clip.list === next.clip.list && prev.clip.i === next.clip.i,
);

const audioDisplayTitle = cleanAudioTitle;

function AudioSearchBox({
  name,
  value,
  resetRev,
  onChange,
  onClear,
  onEscape,
  label,
  placeholder,
  className,
}: {
  name: string;
  value: string;
  resetRev: number;
  onChange: (q: string) => void;
  onClear: () => void;
  onEscape?: () => void;
  label: string;
  placeholder: string;
  className?: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const [syncedReset, setSyncedReset] = useState(resetRev);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  if (syncedReset !== resetRev) {
    setSyncedReset(resetRev);
    setDraft(value);
  }
  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );
  const commit = (next: string) => {
    setDraft(next);
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!next) {
      onChange(next);
      return;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      onChange(next);
    }, 160);
  };
  const clear = () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setDraft("");
    onClear();
  };
  return (
    <label
      htmlFor={id}
      className={cn(
        "border-input bg-backdrop focus-within:border-ring focus-within:ring-ring flex h-8 flex-none items-center gap-1.5 rounded-md border ps-2.5 pe-1 focus-within:ring-1 pointer-coarse:h-10",
        className,
      )}
    >
      <Search aria-hidden className="text-foreground/70 size-4 flex-none" />
      <input
        id={id}
        type="text"
        role="searchbox"
        name={name}
        autoComplete="off"
        spellCheck={false}
        value={draft}
        placeholder={placeholder}
        aria-label={label}
        className="text-ui text-foreground placeholder:text-foreground/65 min-w-0 flex-1 bg-transparent pe-1 outline-none pointer-coarse:text-base"
        onChange={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && timerRef.current !== null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
            onChange(draft);
          } else if (e.key === "Escape") {
            if (draft) {
              e.preventDefault();
              clear();
            } else {
              onEscape?.();
            }
          }
        }}
      />
      {draft && (
        <Button
          type="button"
          variant="tool"
          size="icon-sm"
          className="flex-none pointer-coarse:size-9"
          aria-label="Clear search"
          onClick={clear}
        >
          <X />
        </Button>
      )}
    </label>
  );
}

function AudioCategoryChips({
  label,
  value,
  items,
  showCounts,
  onChange,
}: {
  label: string;
  value: string;
  items: readonly NavSection["leaves"][number][];
  showCounts: boolean;
  onChange: (id: string) => void;
}) {
  const edgesKey = `${label}:${items.map((x) => `${x.id}:${x.count}`).join(",")}:${showCounts}`;

  return (
    <HorizontalScrollRail
      label={label}
      leftLabel="Scroll categories left"
      rightLabel="Scroll categories right"
      edgesKey={edgesKey}
      className="gap-1 @[441px]:gap-1.5"
    >
      {items.map((x, idx) => (
        <button
          key={x.id}
          type="button"
          role="radio"
          aria-checked={value === x.id}
          tabIndex={value === x.id ? 0 : -1}
          onClick={() => onChange(x.id)}
          onKeyDown={(e) => {
            let nextIdx: number | null = null;
            if (e.key === "ArrowRight") nextIdx = (idx + 1) % items.length;
            else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + items.length) % items.length;
            else if (e.key === "Home") nextIdx = 0;
            else if (e.key === "End") nextIdx = items.length - 1;
            if (nextIdx === null) return;
            e.preventDefault();
            onChange(items[nextIdx].id);
            (e.currentTarget.parentElement?.children[nextIdx] as HTMLElement | undefined)?.focus();
          }}
          className={cn(
            "focus-visible:ring-ring studio-press flex h-7 flex-none items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none pointer-coarse:h-9",
            value === x.id
              ? "border-primary/45 bg-tint text-primary-text"
              : "border-border/50 text-foreground/80 hover:border-border/80 hover:text-foreground bg-transparent",
          )}
        >
          <span>{x.title}</span>
          {showCounts && (
            <span
              className={cn(
                "text-tag tabular-nums",
                value === x.id ? "text-primary-text" : "text-foreground/70",
              )}
            >
              {x.count.toLocaleString()}
            </span>
          )}
        </button>
      ))}
    </HorizontalScrollRail>
  );
}

const NAV_GROUP_ICON: Record<NavGroupId, LucideIcon> = {
  yours: FolderHeart,
  bgm: Music,
  sfx: AudioWaveform,
  mc: Box,
  voices: Mic,
};

const YOURS_LEAF_ICON: Record<YoursLeaf, LucideIcon> = {
  fav: Star,
  kit: Sparkles,
  voice: Mic,
  film: Film,
  timeline: ListMusic,
};

const CategoryTree = memo(function CategoryTree({
  tree,
  activeNav,
  open,
  voiceCountKnown,
  isKitMode,
  isJevMode,
  jevRunCount,
  kitCategory,
  kitRailTab,
  kitRailCounts,
  kitStats,
  customViews,
  activeCustomViewId,
  onHeader,
  onSelect,
  onSelectJev,
  onSelectKitCategory,
  onSelectCustomView,
  onCreateCustomView,
  onEditCustomView,
  onExpandKit,
}: {
  tree: readonly NavSection[];
  activeNav: NavPick;
  open: OpenGroups;
  voiceCountKnown: boolean;
  isKitMode: boolean;
  isJevMode: boolean;
  jevRunCount: number;
  kitCategory: KitCategoryFilter;
  kitRailTab: KitViewTab;
  kitRailCounts: KitCategoryCounts;
  kitStats: { core: number; inbox: number };
  customViews: readonly CustomViewNavItem[];
  activeCustomViewId: string | null;
  onHeader: (group: NavGroupId) => void;
  onSelect: (pick: NavPick) => void;
  onSelectJev: () => void;
  onSelectKitCategory: (cat: KitCategoryFilter) => void;
  onSelectCustomView: (id: string) => void;
  onCreateCustomView: () => void;
  onEditCustomView: (id: string) => void;
  onExpandKit: () => void;
}) {
  const timeline = tree
    .find((section) => section.id === "yours")
    ?.leaves.find((leaf) => leaf.id === "timeline");
  const timelineActive =
    !isKitMode && !isJevMode && activeNav.group === "yours" && activeNav.leaf === "timeline";
  return (
    <nav
      aria-label="Audio categories"
      className="border-border/50 flex w-46 flex-none flex-col gap-1 overflow-y-auto overscroll-contain border-e px-2 py-2.5 @max-[440px]:hidden"
    >
      {timeline && (
        <Button
          variant={timelineActive ? "secondary" : "tool"}
          size="sm"
          className="mb-1 min-h-8 w-full justify-start text-start"
          aria-current={timelineActive || undefined}
          onClick={() => onSelect({ group: "yours", leaf: "timeline" })}
        >
          <ListMusic aria-hidden />
          <span className="min-w-0 flex-1 wrap-anywhere">{timeline.title}</span>
          <span className="text-muted-foreground tabular-nums">
            {timeline.count.toLocaleString()}
          </span>
        </Button>
      )}
      <Button
        variant={isJevMode ? "secondary" : "tool"}
        size="sm"
        className="mb-2 min-h-8 w-full justify-start text-start"
        aria-current={isJevMode || undefined}
        onClick={onSelectJev}
      >
        <Sparkles aria-hidden />
        <span className="min-w-0 flex-1 wrap-anywhere">JEV Search</span>
        {jevRunCount > 0 && (
          <span className="text-muted-foreground tabular-nums">
            {jevRunCount.toLocaleString()}
          </span>
        )}
      </Button>
      {tree.map((sec) => {
        const isGroupActive = !isKitMode && !isJevMode && activeNav.group === sec.id;
        const isOpen = open[sec.id];
        const showCount = sec.id !== "voices" || voiceCountKnown;
        const leaves = sec.leaves;
        const GroupIcon = NAV_GROUP_ICON[sec.id];
        return (
          <Collapsible
            key={sec.id}
            open={isOpen}
            onOpenChange={() => onHeader(sec.id)}
            className="flex flex-col"
          >
            <CollapsibleTrigger
              render={
                <button
                  type="button"
                  aria-label={sec.title}
                  className={cn(
                    "hover:bg-card/80 focus-visible:ring-ring studio-press flex h-7 w-full cursor-pointer items-center justify-between gap-1 rounded-md px-2 text-start text-xs font-medium transition-colors duration-150 outline-none focus-visible:ring-2 motion-reduce:transition-none pointer-coarse:h-10",
                    isGroupActive && !isOpen
                      ? "bg-raised-3/70 text-primary-text"
                      : isGroupActive
                        ? "text-foreground"
                        : "text-foreground/75 hover:text-foreground",
                  )}
                />
              }
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <GroupIcon
                  aria-hidden
                  className={cn(
                    "size-3.5 flex-none",
                    isGroupActive ? "text-primary-text" : "text-muted-foreground",
                  )}
                />
                <span className="truncate">{sec.title}</span>
              </span>
              {showCount && (
                <span className="text-tag text-foreground/70 ms-auto pe-0.5 tabular-nums">
                  {sec.count.toLocaleString()}
                </span>
              )}
              <ChevronDown
                aria-hidden
                className={cn(
                  "ease-studio-out size-3 flex-none transition-transform duration-180 motion-reduce:transition-none",
                  isOpen && "rotate-180",
                  isGroupActive ? "text-primary-text" : "text-foreground/70",
                )}
              />
            </CollapsibleTrigger>
            <CollapsibleContent variant="reveal">
              <div className="border-border/40 ms-1.5 flex flex-col gap-0.5 border-s ps-1.5 pt-1 pb-1">
                {leaves.map((leaf) => {
                  const isCurrent = isGroupActive && activeNav.leaf === leaf.id;
                  const nextPick: NavPick =
                    sec.id === "yours"
                      ? { group: "yours", leaf: leaf.id as YoursLeaf }
                      : { group: sec.id, leaf: leaf.id };
                  const LeafIcon =
                    sec.id === "yours" ? YOURS_LEAF_ICON[leaf.id as YoursLeaf] : undefined;
                  return (
                    <button
                      key={leaf.id}
                      type="button"
                      aria-current={isCurrent ? "true" : undefined}
                      onClick={() => onSelect(nextPick)}
                      className={cn(
                        "focus-visible:ring-ring studio-press flex h-7 w-full items-center justify-between gap-1.5 rounded-md px-2 text-start text-xs transition-colors duration-150 outline-none focus-visible:ring-2 motion-reduce:transition-none pointer-coarse:h-9",
                        isCurrent
                          ? "bg-raised-3 text-primary-text font-medium"
                          : "text-foreground/80 hover:bg-card/80 hover:text-foreground",
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        {LeafIcon && (
                          <LeafIcon
                            aria-hidden
                            className={cn(
                              "size-3 flex-none",
                              isCurrent ? "text-primary-text" : "text-muted-foreground",
                            )}
                          />
                        )}
                        <span className="truncate">{leaf.title}</span>
                      </span>
                      {showCount && (
                        <span
                          className={cn(
                            "text-tag tabular-nums",
                            isCurrent ? "text-primary-text" : "text-foreground/70",
                          )}
                        >
                          {leaf.count.toLocaleString()}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </CollapsibleContent>
          </Collapsible>
        );
      })}

      <Separator className="my-2" />

      <div className="flex flex-col gap-0.5" data-sidebar-kit-section="">
        <div className="flex items-center gap-1 px-2 pb-1">
          <Sparkles aria-hidden className="text-primary-text size-3 flex-none" />
          <span className="text-foreground/85 truncate text-xs font-medium">Core Kit</span>
          {kitStats.core > 0 && (
            <span className="text-tag text-muted-foreground ms-auto tabular-nums">
              {kitStats.core}
            </span>
          )}
          <Tip label="Expand Core Sound Kit Studio">
            <Button
              variant="quiet"
              size="icon-xs"
              className="-me-1 flex-none"
              aria-label="Expand Core Sound Kit Studio"
              onClick={onExpandKit}
            >
              <Maximize2 />
            </Button>
          </Tip>
        </div>
        <SoundKitCategoryButtons
          tab={kitRailTab}
          activeCategory={isKitMode ? kitCategory : null}
          counts={kitRailCounts}
          onSelect={onSelectKitCategory}
          customViews={customViews}
          activeCustomViewId={isKitMode ? activeCustomViewId : null}
          onSelectCustomView={onSelectCustomView}
          onCreateCustomView={onCreateCustomView}
          onEditCustomView={onEditCustomView}
        />
      </div>
    </nav>
  );
});

const singleSoundCard = (item: LibraryItem): LibraryGroup => ({
  key: item.name,
  primary: item,
  variants: [item],
});

type LibrarySounds = {
  libraryItems: LibraryItem[];
  narrationName: string | null;
  bedNames: (string | null)[];
  sfxNames: (string | null)[];
  selectedClipNames: Set<string>;
  editableSelectedCount: number;
  timelineUses: ReturnType<typeof indexTimelineSounds>;
  hasRawNarrationClip: boolean;
};

const createLibrarySoundSelector = () => {
  let lastInput: Pick<StudioState, "soundRev" | "groups" | "clips"> | undefined;
  let current: LibrarySounds | undefined;
  return ({ soundRev, groups, clips }: StudioState) => {
    if (
      current &&
      lastInput?.soundRev === soundRev &&
      lastInput.groups === groups &&
      lastInput.clips === clips
    ) return current;
    lastInput = { soundRev, groups, clips };
    const narrationName = lanes?.narration ?? null;
    const bedNames = lanes?.beds.flatMap((clip) => [clip.name, audibleName(clip)]) ?? [];
    const sfxNames = lanes?.sfx.flatMap((clip) => [clip.name, audibleName(clip)]) ?? [];
    const selectedClipNames = new Set<string>();
    let editableSelectedCount = 0;
    for (const ref of clips) {
      const clip = clipOf(ref);
      if (clip && !locked(ref)) editableSelectedCount += 1;
      const name = clip ? (audibleName(clip) ?? clip.name) : undefined;
      if (name) selectedClipNames.add(name);
    }
    if (
      current?.libraryItems === library &&
      current.narrationName === narrationName &&
      current.editableSelectedCount === editableSelectedCount &&
      shallow(current.bedNames, bedNames) &&
      shallow(current.sfxNames, sfxNames) &&
      shallow(current.selectedClipNames, selectedClipNames)
    ) return current;
    return (current = {
      libraryItems: library,
      narrationName,
      bedNames,
      sfxNames,
      selectedClipNames,
      editableSelectedCount,
      timelineUses: indexTimelineSounds(lanes, audibleName),
      hasRawNarrationClip: Boolean(
        narrationName && (bedNames.includes(narrationName) || sfxNames.includes(narrationName)),
      ),
    });
  };
};

type KitItemEntry = SoundKitSnapshot["state"]["items"][string];

interface SoundCardActions {
  onPreview: (groupKey: string, hasVariants: boolean, name: string) => void;
  onAddToTrack: (groupKey: string, name: string, curIdx: number, variantCount: number) => void;
  onNextVariant: (groupKey: string, nextIdx: number, nextName: string) => void;
  onCardPointerDown: (
    e: ReactPointerEvent,
    name: string,
    timelineClips: readonly ClipRef[] | undefined,
    allNames: readonly string[],
    title: string,
    groupKey: string,
    curIdx: number,
    variantCount: number,
  ) => void;
  onSelectUses: (
    timelineClips: readonly ClipRef[] | undefined,
    allNames: readonly string[],
    title: string,
  ) => void;
  onToggleKit: (
    item: LibraryItem,
    itemKind: SoundKind,
    title: string,
    tracked: KitItemEntry | undefined,
  ) => void;
  onRateKit: (
    item: LibraryItem,
    itemKind: SoundKind,
    title: string,
    tracked: KitItemEntry,
    rating: number,
  ) => void;
  onSaveKitMeta: (
    item: LibraryItem,
    itemKind: SoundKind,
    title: string,
    tracked: KitItemEntry | undefined,
    patch: { displayName?: string; category?: KitCategoryId; tags?: string[]; note?: string },
  ) => void;
  onSwitchSelected: (name: string, title: string) => void;
  onRequestTags?: () => void;
}

interface SoundCardProps extends SoundCardActions {
  group: LibraryGroup;
  curIdx: number;
  isPlaying: boolean;
  isTarget: boolean;
  isTimelineSelected: boolean;
  isRevealed: boolean;
  starId: string;
  isFavorite: boolean;
  uses: number;
  selectedSwitchCount: number;
  timelineClips: readonly ClipRef[] | undefined;
  unavailable: boolean;
  isTimelineLeaf: boolean;
  showCategory: boolean;
  activeSource: string;
  isFilmLeaf: boolean;
  tracked: KitItemEntry | undefined;
  availableTags: readonly string[];
  jevBadge?: ReactNode;
}

const SoundCard = memo(function SoundCard({
  group,
  curIdx,
  isPlaying,
  isTarget,
  isTimelineSelected,
  isRevealed,
  starId,
  isFavorite,
  uses,
  selectedSwitchCount,
  timelineClips,
  unavailable,
  isTimelineLeaf,
  showCategory,
  activeSource,
  isFilmLeaf,
  tracked,
  availableTags,
  jevBadge,
  onPreview,
  onAddToTrack,
  onNextVariant,
  onCardPointerDown,
  onSelectUses,
  onToggleKit,
  onRateKit,
  onSaveKitMeta,
  onSwitchSelected,
  onRequestTags,
}: SoundCardProps) {
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteMounted, setNoteMounted] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuMounted, setMenuMounted] = useState(false);
  const [promotingGlobal, setPromotingGlobal] = useState(false);
  const variantCount = group.variants.length;
  const hasVariants = variantCount > 1;
  const x = group.variants[curIdx]!;
  const allNames = useMemo(
    () => (hasVariants ? group.variants.map((v) => v.name) : [x.name]),
    [hasVariants, group.variants, x.name],
  );
  const highlightedNames = isTimelineLeaf ? null : allNames;
  const itemKind = kindOf(x);
  const isSynth = originOf(x) === "synth";
  const showSource =
    !unavailable &&
    activeSource === ALL &&
    !isFilmLeaf &&
    !(isSynth && showCategory && Boolean(x.category));
  const {
    title: rawTitle,
    subtitle,
    duration,
  } = soundCardText(x, itemKind, {
    showCategory,
    showSource,
    showVariant: !hasVariants,
  });
  const originalTitle = audioDisplayTitle(rawTitle, { mc: itemKind === "mc" });
  const trackedDisplayName = tracked?.displayName?.trim() ?? "";
  const title = trackedDisplayName || originalTitle;
  const detail = soundCardDetail(x);
  const trackedNote = tracked?.note ?? "";
  const trackedTags = tracked?.tags ?? EMPTY_FAVS;
  const hasKitMeta =
    trackedNote.length > 0 || trackedTags.length > 0 || trackedDisplayName.length > 0;
  const canEditKitMeta = !unavailable && isSafeSoundId(x.name);
  const inferredCategory = useMemo(
    () => (noteOpen ? inferLibraryKitCategory(x, itemKind, tracked?.category) : (tracked?.category ?? "foley-core")),
    [noteOpen, x, itemKind, tracked?.category],
  );
  const cardDetailTitle = [
    trackedDisplayName && originalTitle !== trackedDisplayName ? `Original: ${originalTitle}` : "",
    detail,
    trackedNote ? `Note: ${trackedNote}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return (
    <div
      data-sound-group={group.key}
      data-timeline-selected={isTimelineSelected || undefined}
      onPointerDown={
        unavailable
          ? undefined
          : (e) =>
              onCardPointerDown(
                e,
                x.name,
                timelineClips,
                allNames,
                title,
                group.key,
                curIdx,
                variantCount,
              )
      }
      onDragStart={(e) => e.preventDefault()}
      onPointerEnter={() => {
        lightSounds(highlightedNames);
        if (!unavailable) void loadPeaks(x.name);
      }}
      onPointerLeave={() => lightSounds(null)}
      onFocus={() => {
        lightSounds(highlightedNames);
        if (!unavailable) void loadPeaks(x.name);
      }}
      onBlur={() => lightSounds(null)}
      className={cn(
        "group flex h-full min-w-0 flex-col overflow-hidden rounded-lg border px-2.5 py-2 transition-colors duration-150 motion-reduce:transition-none",
        !unavailable && "cursor-grab touch-none active:cursor-grabbing",
        isRevealed
          ? "border-primary bg-tint/45 ring-primary/50 ring-2"
          : isTimelineSelected
            ? "border-primary/70 bg-tint/25 ring-primary/35 ring-1"
            : isPlaying
              ? "border-primary/75 bg-raised-3"
              : isTarget
                ? "border-primary/45 bg-raised-3"
                : "bg-card/85 hover:border-raised-4/50 hover:bg-raised-3 focus-within:border-raised-4/60 focus-within:bg-raised-3 border-border",
      )}
    >
      <div className="flex min-h-11 flex-1 items-start gap-2">
        <Button
          variant="cover"
          size="cover"
          className="mt-0.5 flex-none"
          aria-pressed={isPlaying}
          disabled={unavailable}
          title={unavailable ? "File unavailable" : isPlaying ? "Pause preview" : "Preview audio"}
          aria-label={`${isPlaying ? "Pause" : "Preview"} ${title}`}
          onClick={() => onPreview(group.key, hasVariants, x.name)}
        >
          <span aria-hidden className="grid place-items-center">
            <Play
              className={cn(
                "col-start-1 row-start-1 translate-x-[0.5px] fill-current transition-opacity duration-150 motion-reduce:transition-none",
                isPlaying && "opacity-0",
              )}
            />
            <Pause
              className={cn(
                "col-start-1 row-start-1 fill-current transition-opacity duration-150 motion-reduce:transition-none",
                !isPlaying && "opacity-0",
              )}
            />
          </span>
        </Button>
        <div
          className="flex min-w-0 flex-1 flex-col justify-between gap-0.5 self-stretch"
          title={cardDetailTitle}
        >
          <div className="flex min-h-6 items-start gap-1">
            <div className="flex min-w-0 flex-1 flex-col py-0.5">
              {jevBadge && <div className="mb-0.5 flex items-center gap-1">{jevBadge}</div>}
              <span
                className={cn(
                  "text-ui text-foreground min-w-0 leading-snug font-medium wrap-anywhere",
                  trackedNote || jevBadge ? "line-clamp-1" : "line-clamp-2",
                )}
              >
                {title}
              </span>
              {trackedNote && (
                <span className="text-primary-text/85 text-tag flex min-w-0 items-center gap-1 leading-tight">
                  <StickyNote aria-hidden className="size-3 flex-none opacity-80" />
                  <span className="min-w-0 truncate">{trackedNote}</span>
                </span>
              )}
            </div>
            <span className="ms-auto flex flex-none items-center gap-1">
              {canEditKitMeta &&
                (noteMounted ? (
                  <Popover
                    open={noteOpen}
                    onOpenChange={(next) => {
                      if (next) onRequestTags?.();
                      setNoteOpen(next);
                    }}
                  >
                    <PopoverTrigger
                      render={
                        <Button
                          variant="card-action"
                          size="icon-sm"
                          className="flex-none pointer-coarse:size-9"
                          aria-pressed={hasKitMeta || noteOpen}
                          title={
                            trackedNote
                              ? `Note: ${trackedNote}`
                              : hasKitMeta
                                ? "Edit name, tags & note"
                                : "Rename, tag & note"
                          }
                          aria-label={`Name, tags and note for ${title}`}
                        />
                      }
                    >
                      <StickyNote className={cn(hasKitMeta && "text-primary-text")} />
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-80">
                      {noteOpen && (
                        <Suspense fallback={null}>
                          <SoundMetaPopoverContent
                            id={x.name}
                            originalTitle={originalTitle}
                            displayName={trackedDisplayName}
                            category={inferredCategory}
                            tags={trackedTags}
                            note={trackedNote}
                            availableTags={availableTags}
                            meta={{
                              vaultCategory: x.category,
                              sourceLabel: sourceTitle(sourceOf(x)),
                              originLabel: originTitle(originOf(x)),
                              license: x.license,
                              durationLabel: duration,
                              variantCount,
                              kind: itemKind,
                            }}
                            onSaveDisplayName={(displayName) =>
                              onSaveKitMeta(x, itemKind, originalTitle, tracked, { displayName })
                            }
                            onSaveCategory={(category) =>
                              onSaveKitMeta(x, itemKind, title, tracked, { category })
                            }
                            onSaveTags={(tags) => onSaveKitMeta(x, itemKind, title, tracked, { tags })}
                            onSaveNote={(note) => onSaveKitMeta(x, itemKind, title, tracked, { note })}
                          />
                        </Suspense>
                      )}
                    </PopoverContent>
                  </Popover>
                ) : (
                  <Button
                    variant="card-action"
                    size="icon-sm"
                    className="flex-none pointer-coarse:size-9"
                    aria-pressed={hasKitMeta}
                    title={
                      trackedNote
                        ? `Note: ${trackedNote}`
                        : hasKitMeta
                          ? "Edit name, tags & note"
                          : "Rename, tag & note"
                    }
                    aria-label={`Name, tags and note for ${title}`}
                    onClick={() => {
                      setNoteMounted(true);
                      setNoteOpen(true);
                      onRequestTags?.();
                    }}
                  >
                    <StickyNote className={cn(hasKitMeta && "text-primary-text")} />
                  </Button>
                ))}
              {!unavailable && Boolean(x.audioAssetKind) && (
                <Button
                  variant="card-action"
                  size="icon-sm"
                  className="flex-none pointer-coarse:size-9"
                  disabled={promotingGlobal}
                  aria-busy={promotingGlobal}
                  title="Add to Global library so every film can use this sound"
                  aria-label={`Add ${title} to Global library`}
                  onClick={() => {
                    setPromotingGlobal(true);
                    void promoteAudioToGlobal(x.name, title)
                      .then((res) => {
                        say(
                          res.alreadyGlobal
                            ? `"${title}" is already in Global library`
                            : `Added "${res.item.title || title}" to Global library`,
                          3000,
                        );
                      })
                      .catch((err) => say(audioAssetError(err), 4500))
                      .finally(() => setPromotingGlobal(false));
                  }}
                >
                  {promotingGlobal ? (
                    <Loader2 className="motion-safe:animate-spin" />
                  ) : (
                    <Globe />
                  )}
                </Button>
              )}
              {!unavailable && (
                <Button
                  variant="card-action"
                  size="icon-sm"
                  className="flex-none pointer-coarse:size-9"
                  aria-pressed={tracked?.status === "core"}
                  title={
                    tracked?.status === "core"
                      ? "Remove from Core Sound Kit"
                      : "Add to Core Sound Kit"
                  }
                  aria-label={
                    tracked?.status === "core"
                      ? `Remove ${title} from Core Sound Kit`
                      : `Add ${title} to Core Sound Kit`
                  }
                  onClick={() => onToggleKit(x, itemKind, title, tracked)}
                >
                  <Sparkles
                    className={cn(
                      tracked?.status === "core" && "text-primary-text fill-current",
                    )}
                  />
                </Button>
              )}
              <Button
                variant="card-action"
                size="icon-sm"
                className="flex-none pointer-coarse:size-9"
                disabled={unavailable}
                title={
                  hasVariants
                    ? `Add variation #${x.variant ?? curIdx + 1} to track (auto-cycles)`
                    : "Add to track"
                }
                aria-label={`Add ${title} to track`}
                onClick={() => onAddToTrack(group.key, x.name, curIdx, variantCount)}
              >
                <Plus />
              </Button>
              {!unavailable &&
                (menuMounted ? (
                  <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="card-action"
                          size="icon-sm"
                          className="flex-none pointer-coarse:size-9"
                          aria-label={`More actions for ${title}`}
                        />
                      }
                    >
                      <MoreHorizontal />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuItem onClick={() => toggleFavorite("sounds", starId, title)}>
                        <Star className={cn(isFavorite && "text-favorite fill-current")} />
                        <span>{isFavorite ? "Remove from Favorites" : "Add to Favorites"}</span>
                      </DropdownMenuItem>
                      {canEditKitMeta && (
                        <DropdownMenuItem
                          onClick={() => {
                            setNoteMounted(true);
                            setNoteOpen((prev) => !prev);
                          }}
                        >
                          <Tag />
                          <span>{noteOpen ? "Hide name, tags & note" : "Name, tags & note"}</span>
                        </DropdownMenuItem>
                      )}
                      {uses > 0 && (
                        <DropdownMenuItem
                          onClick={() => onSelectUses(timelineClips, allNames, title)}
                        >
                          <span>Select {uses > 1 ? `${uses} clips` : "clip"} on timeline</span>
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : (
                  <Button
                    variant="card-action"
                    size="icon-sm"
                    className="flex-none pointer-coarse:size-9"
                    aria-label={`More actions for ${title}`}
                    onClick={() => {
                      setMenuMounted(true);
                      setMenuOpen(true);
                    }}
                  >
                    <MoreHorizontal />
                  </Button>
                ))}
            </span>
          </div>
          <div className="mt-auto flex h-6 min-w-0 items-center justify-between gap-1.5">
            <span className="text-muted-foreground flex min-w-0 flex-1 items-center gap-x-1.5 text-xs leading-snug">
              {(isTimelineSelected ||
                isSynth ||
                x.contentId ||
                trackedTags.length > 0 ||
                subtitle) && (
                <span className="flex min-w-0 items-center gap-1 overflow-hidden">
                  {isTimelineSelected && <Badge variant="audio">Selected</Badge>}
                  {isSynth && <Badge variant="synth">Code</Badge>}
                  {x.contentId && (
                    <Badge variant="claim" title={CONTENT_ID_NOTE}>
                      Content ID
                    </Badge>
                  )}
                  {trackedTags.slice(0, 2).map((tag) => (
                    <Badge key={tag} variant="tag">
                      #{tag}
                    </Badge>
                  ))}
                  {trackedTags.length > 2 && <Badge variant="tag">+{trackedTags.length - 2}</Badge>}
                  {subtitle && <span className="min-w-0 truncate">{subtitle}</span>}
                </span>
              )}
              <span className="flex-none tabular-nums">
                {unavailable ? "File unavailable" : duration}
              </span>
            </span>
            {(!unavailable && (tracked?.status === "core" || selectedSwitchCount >= 1)) ||
            hasVariants ||
            uses > 0 ? (
              <span className="flex flex-none items-center gap-1">
                {!unavailable && selectedSwitchCount >= 1 && (
                  <Tip
                    label={
                      selectedSwitchCount > 1
                        ? `Switch all ${selectedSwitchCount} selected clips on timeline to ${title}`
                        : `Switch selected clip on timeline to ${title}`
                    }
                  >
                    <Button
                      variant="secondary"
                      size="xs"
                      aria-label={
                        selectedSwitchCount > 1
                          ? `Switch ${selectedSwitchCount} selected clips to ${title}`
                          : `Switch selected clip to ${title}`
                      }
                      onClick={() => onSwitchSelected(x.name, title)}
                    >
                      <ArrowLeftRight data-icon="inline-start" />
                      {selectedSwitchCount > 1 ? `Switch ${selectedSwitchCount}` : "Switch"}
                    </Button>
                  </Tip>
                )}
                {!unavailable && tracked?.status === "core" && (
                  <StarRatingPicker
                    rating={tracked.rating ?? 0}
                    title={title}
                    onChange={(rating) => onRateKit(x, itemKind, title, tracked, rating)}
                  />
                )}
                {hasVariants && (
                  <Tip label={`Variation ${curIdx + 1} of ${variantCount} — click for next`}>
                    <button
                      type="button"
                      aria-label={`Next variation of ${title} (${curIdx + 1} of ${variantCount})`}
                      onClick={() => {
                        const nextIdx = (curIdx + 1) % variantCount;
                        onNextVariant(group.key, nextIdx, group.variants[nextIdx]!.name);
                      }}
                      className={cn(
                        "text-tag text-foreground/80 hover:bg-raised-4 hover:text-foreground focus-visible:ring-ring studio-press inline-flex h-6 flex-none items-center rounded-md border px-1.5 font-mono tabular-nums transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none pointer-coarse:min-h-9 pointer-coarse:px-2",
                        isPlaying || isTarget
                          ? "bg-raised-4/75 border-border/60"
                          : "bg-raised-3 group-hover:bg-raised-4/75 border-transparent",
                      )}
                    >
                      {curIdx + 1}/{variantCount}
                    </button>
                  </Tip>
                )}
                {uses > 0 && (
                  <Tip
                    label={
                      uses > 1
                        ? `Select its ${uses} clips on the tracks`
                        : "Select its clip on the tracks"
                    }
                  >
                    <button
                      type="button"
                      className={cn(
                        "focus-visible:ring-ring studio-press text-tag inline-flex h-6 flex-none items-center rounded-md px-2 font-medium tabular-nums transition-colors outline-none focus-visible:ring-2 motion-reduce:transition-none pointer-coarse:min-h-9",
                        isTarget
                          ? "bg-tint text-primary-text"
                          : isPlaying
                            ? "bg-raised-4/75 text-foreground hover:bg-tint hover:text-primary-text"
                            : "bg-raised-3 group-hover:bg-raised-4/75 text-foreground/85 hover:bg-tint hover:text-primary-text",
                      )}
                      aria-label={`Select the ${uses > 1 ? `${uses} clips` : "clip"} of ${title}`}
                      onClick={() => onSelectUses(timelineClips, allNames, title)}
                    >
                      {uses}×
                    </button>
                  </Tip>
                )}
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
});

interface SoundGridRowProps extends SoundCardActions {
  row: readonly LibraryGroup[];
  selectedClipNames: ReadonlySet<string>;
  revealedKey: string | null;
  variantCursor: Record<string, number>;
  favSet: ReadonlySet<string>;
  isTimelineLeaf: boolean;
  timelineUses: ReturnType<typeof indexTimelineSounds>;
  unavailableSounds: ReadonlySet<string>;
  showCategory: boolean;
  activeSource: string;
  isFilmLeaf: boolean;
  kitItems: SoundKitSnapshot["state"]["items"];
  availableTags: readonly string[];
  selectedSwitchCount: number;
}

const AuditionSoundCard = memo(function AuditionSoundCard({
  group,
  defaultVariantIdx,
  selectedClipNames,
  revealedKey,
  variantCursor,
  favSet,
  isTimelineLeaf,
  timelineUses,
  unavailableSounds,
  showCategory,
  activeSource,
  isFilmLeaf,
  kitItems,
  availableTags,
  selectedSwitchCount,
  jevBadge,
  onPreview,
  onAddToTrack,
  onNextVariant,
  onCardPointerDown,
  onSelectUses,
  onToggleKit,
  onRateKit,
  onSaveKitMeta,
  onSwitchSelected,
  onRequestTags,
}: Omit<SoundGridRowProps, "row"> & {
  group: LibraryGroup;
  defaultVariantIdx?: number;
  jevBadge?: ReactNode;
}) {
  const variantCount = group.variants.length;
  const slot = useSyncExternalStore(
    subscribeAudition,
    () => selectGroupAuditionSlot(group.variants),
    () => 0,
  );
  const playingIdx = Math.floor(slot / 1024) - 1;
  const targetIdx = (slot % 1024) - 1;
  const selectedVariantIdx = selectedClipNames.size
    ? group.variants.findIndex((v) => selectedClipNames.has(v.name))
    : -1;
  const cursorIdx = variantCursor[group.key];
  const curIdx =
    playingIdx >= 0
      ? playingIdx
      : targetIdx >= 0
        ? targetIdx
        : selectedVariantIdx >= 0
          ? selectedVariantIdx
          : cursorIdx !== undefined
            ? cursorIdx % variantCount
            : (defaultVariantIdx ?? 0);
  const x = group.variants[curIdx]!;
  const variantNames = variantCount > 1 ? group.variants.map((v) => v.name) : [x.name];
  const starId = soundFavoriteId(x.name, variantNames, favSet);
  const timelineClips = isTimelineLeaf ? timelineUses.get(x.name)?.clips : undefined;
  const uses = timelineClips?.length ?? useCountOfNames(variantNames);
  const tracked = Object.hasOwn(kitItems, x.name) ? kitItems[x.name] : undefined;
  return (
    <SoundCard
      group={group}
      curIdx={curIdx}
      isPlaying={playingIdx >= 0}
      isTarget={targetIdx >= 0}
      isTimelineSelected={selectedVariantIdx >= 0}
      isRevealed={revealedKey === group.key}
      starId={starId}
      isFavorite={favSet.has(starId)}
      uses={uses}
      selectedSwitchCount={selectedSwitchCount}
      timelineClips={timelineClips}
      unavailable={isTimelineLeaf && unavailableSounds.has(x.name)}
      isTimelineLeaf={isTimelineLeaf}
      showCategory={showCategory}
      activeSource={activeSource}
      isFilmLeaf={isFilmLeaf}
      tracked={tracked}
      availableTags={availableTags}
      jevBadge={jevBadge}
      onPreview={onPreview}
      onAddToTrack={onAddToTrack}
      onNextVariant={onNextVariant}
      onCardPointerDown={onCardPointerDown}
      onSelectUses={onSelectUses}
      onToggleKit={onToggleKit}
      onRateKit={onRateKit}
      onSaveKitMeta={onSaveKitMeta}
      onSwitchSelected={onSwitchSelected}
      onRequestTags={onRequestTags}
    />
  );
});

const EMPTY_ROW_KEYS: readonly string[] = [];

const SoundVirtualGrid = memo(function SoundVirtualGrid({
  groupRows,
  gridCols,
  groups,
  revealedKey,
  pendingRevealIdx,
  side,
  scrollToRef,
  resetKey,
  renderItem,
}: {
  groupRows: readonly (readonly LibraryGroup[])[];
  gridCols: number;
  groups: readonly LibraryGroup[];
  revealedKey: string | null;
  pendingRevealIdx: number;
  side: boolean;
  scrollToRef: { current: ((index: number, align?: "auto" | "center" | "start" | "end") => void) | null };
  resetKey: string;
  renderItem: (row: readonly LibraryGroup[]) => ReactNode;
}) {
  const activeTarget = useSyncExternalStore(
    subscribeAudition,
    readActiveAuditionTarget,
    () => "",
  );
  const stickyKeys = useMemo(() => {
    const ids: string[] = [];
    const pushStickyIndex = (idx: number) => {
      if (idx < 0) return;
      const key = groupRows[Math.floor(idx / gridCols)]?.[0]?.key;
      if (key && !ids.includes(key)) ids.push(key);
    };
    if (revealedKey) pushStickyIndex(groups.findIndex((g) => g.key === revealedKey));
    if (pendingRevealIdx >= 0) pushStickyIndex(pendingRevealIdx);
    if (activeTarget) {
      pushStickyIndex(groups.findIndex((g) => g.variants.some((v) => v.name === activeTarget)));
    }
    return ids.length ? ids : EMPTY_ROW_KEYS;
  }, [groupRows, gridCols, groups, revealedKey, pendingRevealIdx, activeTarget]);

  useEffect(() => {
    const limit = Math.min(6, groups.length);
    for (let i = 0; i < limit; i++) {
      const item = groups[i]?.primary;
      if (item && item.audioAssetKind !== "voice") {
        void loadPeaks(item.name);
      }
    }
  }, [groups]);

  return (
    <VirtualList
      items={groupRows}
      getKey={soundRowKey}
      estimateSize={SOUND_ESTIMATED_CARD_PX}
      gap={SOUND_GRID_GAP_PX}
      overscan={2}
      measure={false}
      role="region"
      ariaLabel="Audio library sounds"
      className={side ? "scroll-fade px-3 py-3" : "scroll-fade"}
      stickyKeys={stickyKeys}
      scrollToRef={scrollToRef}
      resetKey={resetKey}
      data-arrow-scroll
      renderItem={renderItem}
    />
  );
});

const SoundVotePaneWithAudition = memo(function SoundVotePaneWithAudition({
  groups,
  kit,
  selectedClipNames,
  revealedKey,
  favoriteIds,
  variantCursor,
  side,
  resetKey,
}: {
  groups: readonly LibraryGroup[];
  kit: ReturnType<typeof useSoundKit>;
  selectedClipNames: ReadonlySet<string>;
  revealedKey: string | null;
  favoriteIds: ReadonlySet<string>;
  variantCursor: Readonly<Record<string, number>>;
  side: boolean;
  resetKey: string;
}) {
  const nowPlaying = useSyncExternalStore(subscribeAudition, listening, listening);
  return (
    <LibraryVotePane
      groups={groups}
      kit={kit}
      selectedClipNames={selectedClipNames}
      revealedKey={revealedKey}
      favoriteIds={favoriteIds}
      variantCursor={variantCursor}
      nowPlaying={nowPlaying}
      side={side}
      resetKey={resetKey}
    />
  );
});

const SoundGridRow = memo(function SoundGridRow({
  row,
  selectedClipNames,
  revealedKey,
  variantCursor,
  favSet,
  isTimelineLeaf,
  timelineUses,
  unavailableSounds,
  showCategory,
  activeSource,
  isFilmLeaf,
  kitItems,
  availableTags,
  selectedSwitchCount,
  onPreview,
  onAddToTrack,
  onNextVariant,
  onCardPointerDown,
  onSelectUses,
  onToggleKit,
  onRateKit,
  onSaveKitMeta,
  onSwitchSelected,
  onRequestTags,
}: SoundGridRowProps) {
  return (
    <div className="grid h-[92px] grid-cols-[repeat(var(--sound-grid-cols),minmax(0,1fr))] items-stretch gap-x-(--sound-grid-gap)">
      {row.map((g) => (
        <AuditionSoundCard
          key={g.key}
          group={g}
          selectedClipNames={selectedClipNames}
          revealedKey={revealedKey}
          variantCursor={variantCursor}
          favSet={favSet}
          isTimelineLeaf={isTimelineLeaf}
          timelineUses={timelineUses}
          unavailableSounds={unavailableSounds}
          showCategory={showCategory}
          activeSource={activeSource}
          isFilmLeaf={isFilmLeaf}
          kitItems={kitItems}
          availableTags={availableTags}
          selectedSwitchCount={selectedSwitchCount}
          onPreview={onPreview}
          onAddToTrack={onAddToTrack}
          onNextVariant={onNextVariant}
          onCardPointerDown={onCardPointerDown}
          onSelectUses={onSelectUses}
          onToggleKit={onToggleKit}
          onRateKit={onRateKit}
          onSaveKitMeta={onSaveKitMeta}
          onSwitchSelected={onSwitchSelected}
          onRequestTags={onRequestTags}
        />
      ))}
    </div>
  );
});

const SoundLibraryActiveContext = createContext(true);

const Library = memo(function Library({ side }: { side: boolean }) {
  const active = useContext(SoundLibraryActiveContext);
  const selectLibrarySounds = useMemo(() => createLibrarySoundSelector(), []);
  const {
    libraryItems,
    narrationName,
    selectedClipNames,
    editableSelectedCount,
    timelineUses,
    hasRawNarrationClip,
  } = useStudio(selectLibrarySounds);
  const soundReveal = useStudio((s) => s.soundReveal);
  useEffect(() => {
    void ensureSoundLibrary();
  }, []);
  const [kitExpanded, setKitExpanded] = useState(false);
  useDialogModal("soundKit", kitExpanded);
  const [libraryMode, setLibraryMode] = useState<"all" | "kit" | "jev">(() => {
    try {
      const saved = sessionStorage.getItem("studio-audio-mode");
      return saved === "kit" || saved === "jev" ? saved : "all";
    } catch {
      return "all";
    }
  });
  const [jevModal, setJevModal] = useState<{
    open: boolean;
    initialQuery: string;
    scope: JevSearchScope;
    candidateIds?: string[];
  } | null>(null);
  const [jevMod, setJevMod] = useState<typeof SoundJevClientMod | null>(null);
  const jevEager = libraryMode === "jev" || Boolean(jevModal?.open);
  useEffect(() => {
    if (!jevEager || jevMod) return;
    let cancelled = false;
    void import("./sound-jev-client").then((mod) => {
      if (!cancelled) {
        setJevMod(mod);
        void mod.ensureJevHistory();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [jevEager, jevMod]);
  const jevState = useSyncExternalStore<JevSearchState>(
    jevMod ? jevMod.subscribeJevSearchState : subscribeNoop,
    jevMod ? jevMod.getJevSearchState : readEmptyJevState,
    readEmptyJevState,
  );
  const selectJevRunLazy = useCallback(
    (id: string | null) => {
      if (jevMod) {
        jevMod.selectJevRun(id);
        return;
      }
      void import("./sound-jev-client").then((mod) => {
        setJevMod(mod);
        mod.selectJevRun(id);
      });
    },
    [jevMod],
  );
  const [kitCategory, setKitCategory] = useState<KitCategoryFilter>("all");
  const [activeCustomViewId, setActiveCustomViewId] = useState<string | null>(null);
  const [customViewModal, setCustomViewModal] = useState<{
    open: boolean;
    initial: CustomViewDraft | null;
  }>({ open: false, initial: null });
  const [kitSummary, setKitSummary] = useState<{
    tab: KitViewTab;
    counts: KitCategoryCounts;
  } | null>(null);
  const [shuffleSeed, setShuffleSeed] = useState<number | null>(null);
  const [voteMode, setVoteMode] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem("studio-audio-vote-mode") === "1";
    } catch {
      return false;
    }
  });
  const soundKit = useSoundKit(true);
  const switchLibraryMode = useCallback((next: "all" | "kit" | "jev") => {
    setLibraryMode(next);
    try {
      sessionStorage.setItem("studio-audio-mode", next);
    } catch {}
  }, []);
  const handleSelectJev = useCallback(() => {
    switchLibraryMode("jev");
  }, [switchLibraryMode]);
  const handleJevCompleted = useCallback(
    (run: JevSearchRun) => {
      setJevModal((prev) => (prev ? { ...prev, open: false } : null));
      setKitExpanded(false);
      selectJevRunLazy(run.id);
      switchLibraryMode("jev");
    },
    [switchLibraryMode, selectJevRunLazy],
  );
  const toggleVoteMode = useCallback(() => {
    setVoteMode((prev) => {
      const next = !prev;
      try {
        sessionStorage.setItem("studio-audio-vote-mode", next ? "1" : "0");
      } catch {}
      return next;
    });
  }, []);
  const handleExpandKit = useCallback(() => setKitExpanded(true), []);
  const handleSelectKitCategory = useCallback(
    (cat: KitCategoryFilter) => {
      setActiveCustomViewId(null);
      setKitCategory(cat);
      switchLibraryMode("kit");
    },
    [switchLibraryMode],
  );
  const handleSelectCustomView = useCallback(
    (id: string | null) => {
      setActiveCustomViewId(id);
      if (id) switchLibraryMode("kit");
    },
    [switchLibraryMode],
  );
  const handleCreateCustomView = useCallback(() => {
    setCustomViewModal({ open: true, initial: null });
  }, []);
  const handleEditCustomView = useCallback(
    (id: string) => {
      const found = (soundKit.state.customViews ?? []).find((v) => v.id === id);
      if (!found) return;
      setCustomViewModal({
        open: true,
        initial: {
          id: found.id,
          name: found.name,
          icon: found.icon,
          scope: found.scope,
          tags: [...found.tags],
          categories: [...found.categories],
          sources: [...found.sources],
          minRating: found.minRating,
          groupMode: found.groupMode,
          sortBy: found.sortBy,
        },
      });
    },
    [soundKit.state.customViews],
  );
  const handleSaveCustomView = useCallback(
    async (draft: CustomViewDraft) => {
      const saved = await saveCustomView(draft);
      if (!saved) return;
      const savedList = saved.customViews ?? [];
      const created = draft.id
        ? savedList.find((v) => v.id === draft.id)
        : (savedList.find((v) => v.name === draft.name) ?? savedList[savedList.length - 1]);
      setCustomViewModal({ open: false, initial: null });
      if (created) {
        setActiveCustomViewId(created.id);
        switchLibraryMode("kit");
      }
      say(`Saved custom view "${draft.name}"`);
    },
    [switchLibraryMode],
  );
  const handleDeleteCustomView = useCallback(async (id: string) => {
    const saved = await deleteCustomView(id);
    if (!saved) return;
    setActiveCustomViewId((cur) => (cur === id ? null : cur));
    setCustomViewModal({ open: false, initial: null });
    say("Deleted custom view");
  }, []);
  type SoundRevealUi =
    | { kind: "idle" }
    | { kind: "voiceover" }
    | { kind: "voiceFile"; item: LibraryItem; seq: number }
    | { kind: "pending"; name: string; filterNames: string[] | null }
    | { kind: "revealed"; key: string; filterNames: string[] | null }
    | { kind: "filtered"; filterNames: string[] };
  const [revealUi, setRevealUi] = useState<SoundRevealUi>({ kind: "idle" });
  const revealFilterNames =
    revealUi.kind === "pending" || revealUi.kind === "revealed" || revealUi.kind === "filtered"
      ? revealUi.filterNames
      : null;
  const pendingRevealName = revealUi.kind === "pending" ? revealUi.name : null;
  const revealedKey = revealUi.kind === "revealed" ? revealUi.key : null;
  const voiceoverRevealed = revealUi.kind === "voiceover";
  const revealedVoiceFile = revealUi.kind === "voiceFile" ? revealUi : null;
  const [showRawNarrationOnTimeline, setShowRawNarrationOnTimeline] = useState(false);
  const [gridCols, setGridCols] = useState(1);
  const gridHostRef = useRef<HTMLDivElement>(null);
  const libraryScrollToRef = useRef<
    ((index: number, align?: "auto" | "center" | "start" | "end") => void) | null
  >(null);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRevealSeqRef = useRef(0);
  useEffect(
    () => () => {
      if (revealTimerRef.current !== null) clearTimeout(revealTimerRef.current);
    },
    [],
  );
  const { kitStats, coreKitIds, coreKitSet } = useMemo(() => {
    let core = 0;
    let inbox = 0;
    const ids: string[] = [];
    for (const item of Object.values(soundKit.state.items)) {
      if (item.status === "core") {
        core += 1;
        ids.push(item.id);
      } else if (item.status === "inbox") {
        inbox += 1;
      }
    }
    return { kitStats: { core, inbox }, coreKitIds: ids, coreKitSet: new Set(ids) };
  }, [soundKit.state.items]);
  const kitCountsNeeded = libraryMode === "kit" || kitExpanded;
  const kitLibraryItems = kitCountsNeeded ? libraryItems : EMPTY_LIBRARY_ITEMS;
  const fallbackKitCounts = useMemo(
    () =>
      computeCategoryCounts(
        kitLibraryItems,
        { version: 1, items: soundKit.state.items, abSlots: [], decisions: [], customViews: [] },
        { scope: "all", includeSynth: false, includeMc: false, narrationName },
        kitCountsNeeded ? undefined : EMPTY_POPULAR_POOL,
      ),
    [kitCountsNeeded, kitLibraryItems, soundKit.state.items, narrationName],
  );
  const [metaListsRequested, setMetaListsRequested] = useState(false);
  const requestMetaLists = useCallback(() => setMetaListsRequested(true), []);
  const needMetaLists = metaListsRequested || customViewModal.open;
  const availableTags = useMemo(
    () => (needMetaLists ? collectAvailableTags(soundKit.state, libraryItems) : EMPTY_STRINGS),
    [needMetaLists, soundKit.state, libraryItems],
  );
  const availableSources = useMemo(() => {
    if (!needMetaLists) return EMPTY_STRINGS;
    const seen = new Set<string>();
    for (const item of libraryItems) {
      if (item.name === narrationName) continue;
      const s = sourceOf(item);
      if (s && s !== ALL) seen.add(s);
    }
    return [...seen].sort();
  }, [needMetaLists, libraryItems, narrationName]);
  const customViewsNav = useMemo<readonly CustomViewNavItem[]>(
    () =>
      (soundKit.state.customViews ?? []).map((view) => ({
        id: view.id,
        name: view.name,
        icon: view.icon,
        count: countCustomViewRows(view, libraryItems, soundKit.state, undefined, narrationName),
      })),
    [soundKit.state, libraryItems, narrationName],
  );
  const kitRailTab: KitViewTab = kitSummary?.tab ?? (libraryMode === "kit" ? "popular" : "core");
  const kitRailCounts: KitCategoryCounts = kitSummary?.counts ?? fallbackKitCounts;
  const favs = useStudio((s) => s.favorites.sounds);
  const effectFavs = useStudio((s) => s.favorites.effects);
  const voiceTakes = useVoiceTakes();
  const [q, setQ] = useState("");
  const [searchResetRev, setSearchResetRev] = useState(0);
  const deferredQ = q;
  const [asyncSearch, setAsyncSearch] = useState<AsyncAudioSearchResult | null>(null);
  const pendingSearchCancelRef = useRef<(() => void) | null>(null);
  const [nav, setNav] = useState<NavPick>(INITIAL_NAV);
  const [open, setOpen] = useState<OpenGroups>(INITIAL_OPEN_GROUPS);
  const [origin, setOrigin] = useState<OriginFilter>(ALL);
  const [edition, setEdition] = useState<EditionFilter>(ALL);
  const [src, setSrc] = useState(ALL);
  const [voiceFilters, setVoiceFilters] = useState<VoiceFilters>(DEFAULT_VOICE_FILTERS);
  const typed = deferredQ.trim() !== "";
  const auditioningGenVoice = useSyncExternalStore(
    subscribeAudition,
    selectAuditionGenVoice,
    () => false,
  );
  const voicesActive =
    open.voices || nav.group === "voices" || auditioningGenVoice;
  const voiceLib = useVoiceLibrary(voicesActive);
  const [vpViewMod, setVpViewMod] = useState<typeof VoicePlaygroundViewMod | null>(null);
  useEffect(() => {
    if (!voicesActive || vpViewMod) return;
    let cancelled = false;
    void import("./voice-playground-view").then((mod) => {
      if (!cancelled) setVpViewMod(mod);
    });
    return () => {
      cancelled = true;
    };
  }, [voicesActive, vpViewMod]);
  const cachedV4VoiceCount = useCachedV4VoiceCount(
    libraryMode === "all" && !voicesActive && !voiceLib.loaded,
  );
  const voiceCountKnown = voicesActive
    ? voiceLib.loaded || (!typed && cachedV4VoiceCount !== null)
    : !typed && (voiceLib.loaded || cachedV4VoiceCount !== null);
  const pgSummary = useVoicePlaygroundSummary();
  const savedCastingVoices = pgSummary.favoriteVoices;
  const playgroundUsage = pgSummary.usage;
  const savedRecordings = pgSummary.items;
  const savedTemplates = pgSummary.templates;
  const starredTakeUids = pgSummary.starredTakeUids;
  const viewingVoices = nav.group === "voices";
  const audioQuery = viewingVoices ? "" : deferredQ;
  const voiceQuery = voicesActive ? deferredQ : "";
  const unifiedEntries = useMemo(
    () =>
      voicesActive && vpViewMod
        ? vpViewMod.buildUnifiedEntries(savedRecordings, voiceTakes, new Set(starredTakeUids), savedTemplates)
        : EMPTY_POPULAR_POOL,
    [voicesActive, vpViewMod, savedRecordings, voiceTakes, starredTakeUids, savedTemplates],
  );
  const favoriteEntries = useMemo(
    () =>
      voicesActive && vpViewMod
        ? vpViewMod.savedFavoriteEntries(unifiedEntries, voiceQuery)
        : EMPTY_POPULAR_POOL,
    [voicesActive, vpViewMod, unifiedEntries, voiceQuery],
  );
  const [variantCursor, setVariantCursor] = useState<Record<string, number>>({});
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [voiceFilterMenuOpen, setVoiceFilterMenuOpen] = useState(false);
  const [copiedVoiceId, setCopiedVoiceId] = useState<string | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const favSet = useMemo(() => new Set(favs), [favs]);

  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    },
    [],
  );

  const handleCopyVoiceId = useCallback((voice: SharedVoiceEntry) => {
    const write = navigator.clipboard?.writeText(voice.id);
    if (!write) {
      say(`Voice ID: ${voice.id}`);
      return;
    }
    void write.then(
      () => {
        setCopiedVoiceId(voice.id);
        say(`Copied voice ID for ${voice.name}`);
        if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          setCopiedVoiceId(null);
          copyTimerRef.current = null;
        }, 1400);
      },
      () => {
        say(`Voice ID: ${voice.id}`);
      },
    );
  }, []);
  const matchedVoiceTakes = useMemo(
    () => filterVoiceTakes(voiceTakes, audioQuery),
    [voiceTakes, audioQuery],
  );
  const filmVoiceIds = useMemo(
    () =>
      voicesActive && vpViewMod
        ? new Set(
            vpViewMod
              .activeFilmVoices(voiceTakes, playgroundUsage)
              .filter((voice) => voice.provider === "elevenlabs")
              .map((voice) => voice.voiceId),
          )
        : EMPTY_FAV_SET,
    [voicesActive, vpViewMod, voiceTakes, playgroundUsage],
  );
  const voiceFavKey = useMemo(() => effectFavs.filter(isVoiceStarId).join("\0"), [effectFavs]);
  const voiceFavs = useMemo(
    () => (voiceFavKey ? voiceFavKey.split("\0") : EMPTY_FAVS),
    [voiceFavKey],
  );
  const facetVoiceFilters = useMemo<VoiceFilters>(
    () => ({
      v4Mode: voiceFilters.v4Mode,
      category: voiceFilters.category,
      gender: voiceFilters.gender,
      age: voiceFilters.age,
      accent: voiceFilters.accent,
      descriptive: voiceFilters.descriptive,
      access: voiceFilters.access,
      sort: "usage1y",
    }),
    [
      voiceFilters.v4Mode,
      voiceFilters.category,
      voiceFilters.gender,
      voiceFilters.age,
      voiceFilters.accent,
      voiceFilters.descriptive,
      voiceFilters.access,
    ],
  );
  const voiceUseCaseIndex = useMemo(
    () =>
      voicesActive
        ? buildVoiceUseCaseIndex(voiceLib.voices, facetVoiceFilters, voiceQuery)
        : EMPTY_VOICE_USE_CASE_INDEX,
    [voicesActive, voiceLib.voices, facetVoiceFilters, voiceQuery],
  );
  const savedCastingMatches = useMemo(
    () =>
      voicesActive && vpViewMod
        ? vpViewMod.filterSavedCastingVoices(savedCastingVoices, voiceQuery, voiceFilters)
        : EMPTY_POPULAR_POOL,
    [voicesActive, vpViewMod, savedCastingVoices, voiceQuery, voiceFilters],
  );
  const extraCastingFavorites = useMemo(
    () =>
      voicesActive
        ? savedCastingMatches.filter(
            (voice) =>
              (voice.provider && voice.provider !== "elevenlabs") ||
              !voiceUseCaseIndex.matchingIds.has(voice.id),
          ).length
        : 0,
    [voicesActive, savedCastingMatches, voiceUseCaseIndex],
  );
  const voiceLeaves = useMemo(
    () =>
      voicesActive
        ? voiceLeavesWithFavs(voiceUseCaseIndex, voiceFavs).map((leaf) =>
            leaf.id === "fav"
              ? { ...leaf, count: leaf.count + extraCastingFavorites + favoriteEntries.length }
              : leaf,
          )
        : EMPTY_POPULAR_POOL,
    [voicesActive, voiceUseCaseIndex, voiceFavs, extraCastingFavorites, favoriteEntries.length],
  );
  const inactiveVoiceCount = typed
    ? 0
    : voiceLib.loaded
      ? voiceFilters.v4Mode === "all"
        ? voiceLib.totalEnglish
        : voiceLib.totalEnglishV4
      : (cachedV4VoiceCount ?? 0);
  const voiceSection = useMemo(
    () => ({
      count: voicesActive
        ? voiceLib.loaded
          ? voiceUseCaseIndex.total
          : typed
            ? 0
            : (cachedV4VoiceCount ?? 0)
        : inactiveVoiceCount,
      leaves: voiceLeaves,
    }),
    [
      voicesActive,
      voiceLib.loaded,
      voiceUseCaseIndex.total,
      typed,
      cachedV4VoiceCount,
      inactiveVoiceCount,
      voiceLeaves,
    ],
  );
  const voiceLibraryItems = useMemo(
    () =>
      libraryItems.filter((item) => item.audioAssetKind === "voice" || item.name === narrationName),
    [libraryItems, narrationName],
  );
  const voiceEntries = useMemo(
    () => voiceAssetEntries(voiceLibraryItems, savedRecordings, audioQuery, narrationName),
    [voiceLibraryItems, savedRecordings, audioQuery, narrationName],
  );
  const includeRawNarration = Boolean(
    narrationName &&
    hasRawNarrationClip &&
    !timelineUses.has(narrationName) &&
    nav.group === "yours" &&
    nav.leaf === "timeline" &&
    (showRawNarrationOnTimeline ||
      pendingRevealName === narrationName ||
      revealedKey === narrationName),
  );
  const { unavailableSounds, timelineItems } = useMemo(() => {
    void libraryItems;
    const missing = new Set<string>();
    const items: LibraryItem[] = [];
    for (const [name, { kind }] of timelineUses) {
      const item = itemOf(name);
      if (!item) missing.add(name);
      items.push(item ?? { name, kind, seconds: 0 });
    }
    if (includeRawNarration && narrationName) {
      const item = itemOf(narrationName);
      if (!item) missing.add(narrationName);
      items.unshift(item ?? { name: narrationName, kind: "sfx", seconds: 0 });
    }
    return { unavailableSounds: missing, timelineItems: items };
  }, [timelineUses, libraryItems, includeRawNarration, narrationName]);

  const workerSearchAvailable = useSyncExternalStore(
    subscribeAudioSearchWorkerAvailability,
    isAudioSearchWorkerAvailable,
    () => false,
  );
  useEffect(() => {
    if (workerSearchAvailable) warmAudioSearchWorker(libraryItems);
  }, [libraryItems, workerSearchAvailable]);
  useEffect(() => {
    if (!audioQuery.trim() || !workerSearchAvailable) return;
    if (
      asyncSearch &&
      asyncSearch.query === audioQuery &&
      asyncSearch.itemsRef === libraryItems &&
      asyncSearch.kitRef === soundKit.state.items
    ) {
      return;
    }
    return (
      requestAudioSearchWorker(
        libraryItems,
        audioQuery,
        soundKit.state.items,
        (res) => {
          startTransition(() => setAsyncSearch(res));
        },
        () => {
          startTransition(() => setAsyncSearch(null));
        },
      ) ?? undefined
    );
  }, [libraryItems, audioQuery, soundKit.state.items, asyncSearch, workerSearchAvailable]);
  const resetSearchBox = useCallback(() => {
    pendingSearchCancelRef.current?.();
    pendingSearchCancelRef.current = null;
    setAsyncSearch(null);
    setQ("");
    setSearchResetRev((r) => r + 1);
  }, []);
  const handleSearchInputChange = useCallback(
    (next: string) => {
      pendingSearchCancelRef.current?.();
      pendingSearchCancelRef.current = null;
      if (!next.trim()) {
        startTransition(() => {
          setAsyncSearch(null);
          setQ("");
        });
        return;
      }
      if (!viewingVoices && libraryItems.length > 512 && isAudioSearchWorkerAvailable()) {
        const cancel = requestAudioSearchWorker(
          libraryItems,
          next,
          soundKit.state.items,
          (res) => {
            pendingSearchCancelRef.current = null;
            startTransition(() => {
              setAsyncSearch(res);
              setQ(res.query);
            });
          },
          () => {
            pendingSearchCancelRef.current = null;
            startTransition(() => {
              setAsyncSearch(null);
              setQ(next);
            });
          },
        );
        if (cancel) {
          pendingSearchCancelRef.current = cancel;
          return;
        }
      }
      startTransition(() => {
        setAsyncSearch(null);
        setQ(next);
      });
    },
    [viewingVoices, libraryItems, soundKit.state.items],
  );
  useEffect(
    () => () => {
      pendingSearchCancelRef.current?.();
    },
    [],
  );

  const effectiveSourceGroup = !viewingVoices && src && src !== ALL ? nav.group : ALL;
  const voiceCount = matchedVoiceTakes.length + voiceEntries.length;
  const activeWorkerSearch = useMemo(
    () =>
      audioQuery.trim() && libraryItems.length > 512 && workerSearchAvailable
        ? asyncSearch && asyncSearch.itemsRef === libraryItems
          ? {
              matched: asyncSearch.matched,
              scores: asyncSearch.scores,
              preSortedByScore: asyncSearch.preSortedByScore,
            }
          : EMPTY_PRECOMPUTED_SEARCH
        : null,
    [audioQuery, libraryItems, asyncSearch, workerSearchAvailable],
  );
  const preparedNav = useMemo(
    () =>
      prepareLibraryNavState({
        items: libraryItems,
        favs,
        coreKitIds,
        kitItems: soundKit.state.items,
        navGroup: effectiveSourceGroup,
        origin,
        edition,
        source: src,
        query: audioQuery,
        kindOf,
        narrationName,
        voiceCount,
        voiceSection: EMPTY_VOICE_SECTION,
        precomputedSearch: activeWorkerSearch,
      }),
    [
      libraryItems,
      favs,
      coreKitIds,
      soundKit.state.items,
      effectiveSourceGroup,
      origin,
      edition,
      src,
      audioQuery,
      narrationName,
      voiceCount,
      activeWorkerSearch,
    ],
  );

  const {
    tree: catalogTree,
    activeNav,
    origins,
    activeOrigin,
    editions,
    activeEdition,
    sources,
    activeSource,
    shown: catalogItems,
  } = useMemo(
    () =>
      selectLibraryView(preparedNav, {
        nav,
        origin,
        edition,
        source: src,
        skipFilterCounts: !filterMenuOpen,
      }),
    [preparedNav, nav, origin, edition, src, filterMenuOpen],
  );
  const isVoiceLeaf = activeNav.group === "yours" && activeNav.leaf === "voice";
  const isVoicesGroup = activeNav.group === "voices";
  const isFavLeaf = activeNav.group === "yours" && activeNav.leaf === "fav";
  const isTimelineLeaf = activeNav.group === "yours" && activeNav.leaf === "timeline";
  const timelineFilterNames = isTimelineLeaf ? revealFilterNames : null;
  const { tree: timelineTree, shown: placedItems } = useMemo(
    () =>
      timelineLibraryView(
        catalogTree,
        timelineItems,
        audioQuery,
        isTimelineLeaf,
        timelineFilterNames,
      ),
    [catalogTree, timelineItems, audioQuery, isTimelineLeaf, timelineFilterNames],
  );
  const tree = useMemo(
    () =>
      timelineTree.map((section) =>
        section.id === "voices"
          ? {
              ...section,
              count: voiceSection.count,
              leaves: voiceSection.leaves.length
                ? [...voiceSection.leaves]
                : [{ id: ALL, title: "All", count: 0 }],
            }
          : section,
      ),
    [timelineTree, voiceSection],
  );
  const elsewhere = useMemo(
    () => tree.filter((s) => s.id !== activeNav.group && s.count > 0),
    [tree, activeNav.group],
  );
  const activeVoiceLeafFavs = isVoicesGroup && activeNav.leaf === "fav" ? voiceFavs : EMPTY_FAVS;
  const filteredVoices = useMemo(
    () =>
      isVoicesGroup
        ? selectVoicesFromIndex(
            voiceLib.voices,
            voiceUseCaseIndex,
            activeNav.leaf,
            voiceFilters.sort,
            activeVoiceLeafFavs,
          )
        : EMPTY_VOICES,
    [
      isVoicesGroup,
      voiceLib.voices,
      voiceUseCaseIndex,
      activeNav.leaf,
      voiceFilters.sort,
      activeVoiceLeafFavs,
    ],
  );
  const voiceFacets = useMemo(
    () =>
      isVoicesGroup && voiceFilterMenuOpen
        ? voiceFacetOptions(
            voiceLib.voices,
            activeNav.leaf,
            facetVoiceFilters,
            activeVoiceLeafFavs,
            deferredQ,
          )
        : EMPTY_VOICE_FACETS,
    [
      isVoicesGroup,
      voiceFilterMenuOpen,
      voiceLib.voices,
      activeNav.leaf,
      facetVoiceFilters,
      activeVoiceLeafFavs,
      deferredQ,
    ],
  );
  const clearQuery = useCallback(() => {
    resetSearchBox();
  }, [resetSearchBox]);
  const activeSection = tree.find((s) => s.id === activeNav.group)!;
  const catalogGroups = useMemo(
    () => (isFavLeaf ? catalogItems.map(singleSoundCard) : groupLibraryFamilies(catalogItems)),
    [isFavLeaf, catalogItems],
  );
  const timelineGroups = useMemo(
    () => (isTimelineLeaf ? placedItems.map(singleSoundCard) : null),
    [isTimelineLeaf, placedItems],
  );
  const rawGroups = timelineGroups ?? catalogGroups;
  const isAudioListView = !isVoicesGroup && !isVoiceLeaf;
  const groups = useMemo(
    () =>
      shuffleSeed !== null && isAudioListView
        ? shuffleLibraryGroups(rawGroups, shuffleSeed)
        : rawGroups,
    [rawGroups, shuffleSeed, isAudioListView],
  );
  const handleShuffle = useCallback(() => {
    setShuffleSeed((prev) => {
      const next = (Math.floor(Math.random() * 0x7fffffff) ^ ((prev ?? 0) + 1)) || 1;
      return next === prev ? next + 1 : next;
    });
    libraryScrollToRef.current?.(0, "start");
  }, []);
  const pendingRevealIdx = useMemo(
    () =>
      pendingRevealName && libraryMode === "all"
        ? groups.findIndex((g) => g.variants.some((v) => v.name === pendingRevealName))
        : -1,
    [pendingRevealName, libraryMode, groups],
  );
  const hasSoundGrid =
    active && libraryMode === "all" && !voteMode && isAudioListView && groups.length > 0;
  const cachedRootPxRef = useRef(0);
  useLayoutEffect(() => {
    const el = gridHostRef.current;
    if (!el || !hasSoundGrid || typeof ResizeObserver === "undefined") return;
    const scrollEl = (el.firstElementChild as HTMLElement | null) ?? el;
    const syncCols = () => {
      const w = scrollEl.clientWidth;
      if (w <= 0) return;
      if (!cachedRootPxRef.current) {
        cachedRootPxRef.current =
          parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      }
      const pad = side ? 24 : 0;
      const minCardPx = SOUND_GRID_MIN_CARD_REM * cachedRootPxRef.current;
      const avail = Math.max(0, w - pad);
      const next = Math.max(
        1,
        Math.min(6, Math.floor((avail + SOUND_GRID_GAP_PX) / (minCardPx + SOUND_GRID_GAP_PX))),
      );
      setGridCols((prev) => (prev === next ? prev : next));
    };
    syncCols();
    const ro = new ResizeObserver(syncCols);
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [hasSoundGrid, side]);
  const groupRows = useMemo(() => chunkRows(groups, gridCols), [groups, gridCols]);

  const revealInAllLibrary = useCallback(
    (names: string[]) => {
      const plan = resolveLibraryRevealPlan({
        names,
        narrationName,
        hasVoiceTakes: voiceTakes.length > 0,
        itemOf,
        kindOf,
      });
      if (!plan) return;
      setKitExpanded(false);
      setVoteMode(false);
      try {
        sessionStorage.setItem("studio-audio-vote-mode", "0");
      } catch {}
      switchLibraryMode("all");
      setExpandedKey(null);
      resetSearchBox();
      setOrigin(ALL);
      setEdition(ALL);
      setSrc(ALL);
      if (plan.mode === "voiceover") {
        setShowRawNarrationOnTimeline(false);
        setNav({ group: "yours", leaf: "voice" });
        setOpen((prev) => ({ ...prev, yours: true }));
        setRevealUi({ kind: "voiceover" });
        if (revealTimerRef.current !== null) clearTimeout(revealTimerRef.current);
        revealTimerRef.current = setTimeout(() => {
          setRevealUi((prev) => (prev.kind === "voiceover" ? { kind: "idle" } : prev));
          revealTimerRef.current = null;
        }, 2200);
        return;
      }
      if (plan.mode === "multi") {
        setShowRawNarrationOnTimeline(false);
        setNav({ group: "yours", leaf: "timeline" });
        setOpen((prev) => ({ ...prev, yours: true }));
        setRevealUi({
          kind: "pending",
          name: plan.pendingName,
          filterNames: plan.filterNames,
        });
        return;
      }
      setShowRawNarrationOnTimeline(
        Boolean(
          narrationName &&
          plan.nav.group === "yours" &&
          plan.nav.leaf === "timeline" &&
          plan.pendingName === narrationName,
        ),
      );
      setNav(plan.nav);
      setOpen((prev) => ({ ...prev, [plan.openGroup]: true }));
      setRevealUi({ kind: "pending", name: plan.pendingName, filterNames: null });
    },
    [narrationName, voiceTakes.length, switchLibraryMode, resetSearchBox],
  );

  useEffect(() => {
    if (!active || !soundReveal || soundReveal.seq === lastRevealSeqRef.current) return;
    const knownVoice = soundReveal.target === "voice" && itemOf(soundReveal.names[0]);
    const ready = knownVoice ? Promise.resolve() : ensureSoundLibrary();
    let cancelled = false;
    void ready.then(() => {
      if (
        cancelled ||
        soundReveal.seq === lastRevealSeqRef.current ||
        get().soundReveal?.seq !== soundReveal.seq
      )
        return;
      if (soundReveal.target === "voice") {
        const source = knownVoice || itemOf(soundReveal.names[0]);
        lastRevealSeqRef.current = soundReveal.seq;
        clearSoundReveal(soundReveal.seq);
        if (!source) {
          say("The original voice file is unavailable");
          return;
        }
        setKitExpanded(false);
        switchLibraryMode("all");
        resetSearchBox();
        setNav({ group: "yours", leaf: "voice" });
        setOpen((prev) => ({ ...prev, yours: true }));
        setRevealUi({ kind: "voiceFile", item: source, seq: soundReveal.seq });
        return;
      }
      if (soundReveal.target === "kit") {
        if (soundReveal.category || soundReveal.names.some((n) => n !== narrationName)) {
          lastRevealSeqRef.current = soundReveal.seq;
          if (libraryMode !== "kit") switchLibraryMode("kit");
          return;
        }
        lastRevealSeqRef.current = soundReveal.seq;
        clearSoundReveal(soundReveal.seq);
        say("Voiceover clips live in All Library");
        revealInAllLibrary(soundReveal.names);
        return;
      }
      if (soundReveal.target === "auto" && libraryMode === "kit") {
        if (soundReveal.names.some((n) => n !== narrationName)) {
          lastRevealSeqRef.current = soundReveal.seq;
          return;
        }
        lastRevealSeqRef.current = soundReveal.seq;
        clearSoundReveal(soundReveal.seq);
        say("Voiceover clips live in All Library");
        revealInAllLibrary(soundReveal.names);
        return;
      }
      lastRevealSeqRef.current = soundReveal.seq;
      clearSoundReveal(soundReveal.seq);
      revealInAllLibrary(soundReveal.names);
    });
    return () => {
      cancelled = true;
    };
  }, [active, soundReveal, libraryMode, narrationName, revealInAllLibrary, switchLibraryMode, resetSearchBox]);

  useEffect(() => {
    if (!active || libraryMode !== "all" || !isAudioListView || !groups.length) return;
    const limit = Math.min(groups.length, 16);
    for (let i = 0; i < limit; i++) {
      const name = groups[i]!.variants[0]?.name;
      if (name && !unavailableSounds.has(name)) void loadPeaks(name);
    }
  }, [active, libraryMode, isAudioListView, groups, unavailableSounds]);

  useEffect(() => {
    if (!active || !pendingRevealName || libraryMode !== "all") return;
    if (pendingRevealIdx < 0) {
      if (!libraryItems.length) return;
      const frame = requestAnimationFrame(() =>
        setRevealUi((prev) =>
          prev.kind === "pending"
            ? prev.filterNames
              ? { kind: "filtered", filterNames: prev.filterNames }
              : { kind: "idle" }
            : prev,
        ),
      );
      return () => cancelAnimationFrame(frame);
    }
    const g = groups[pendingRevealIdx]!;
    const vIdx = g.variants.findIndex((v) => v.name === pendingRevealName);
    const rowIdx = Math.floor(pendingRevealIdx / gridCols);
    libraryScrollToRef.current?.(rowIdx, "center");
    const frame = requestAnimationFrame(() => {
      if (vIdx >= 0 && g.variants.length > 1) {
        setVariantCursor((prev) => (prev[g.key] === vIdx ? prev : { ...prev, [g.key]: vIdx }));
      }
      libraryScrollToRef.current?.(rowIdx, "center");
      setRevealUi((prev) => ({
        kind: "revealed",
        key: g.key,
        filterNames:
          prev.kind === "pending" || prev.kind === "revealed" || prev.kind === "filtered"
            ? prev.filterNames
            : null,
      }));
      if (revealTimerRef.current !== null) clearTimeout(revealTimerRef.current);
      revealTimerRef.current = setTimeout(() => {
        setRevealUi((prev) =>
          prev.kind === "revealed"
            ? prev.filterNames
              ? { kind: "filtered", filterNames: prev.filterNames }
              : { kind: "idle" }
            : prev,
        );
        revealTimerRef.current = null;
      }, 2200);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [
    active,
    pendingRevealIdx,
    pendingRevealName,
    libraryMode,
    q,
    groups,
    gridCols,
    libraryItems.length,
  ]);
  const heading = categoryHeading(activeNav);
  const showFilter =
    !isVoiceLeaf &&
    !isVoicesGroup &&
    (origins.length > 0 ||
      editions.length > 0 ||
      sources.length > 0 ||
      activeOrigin !== ALL ||
      activeEdition !== ALL ||
      activeSource !== ALL);
  const isFiltered =
    !isVoiceLeaf &&
    !isVoicesGroup &&
    (activeOrigin !== ALL || activeEdition !== ALL || activeSource !== ALL);
  const filterTitle = isFiltered
    ? `Filter: ${[
        activeOrigin !== ALL && originTitle(activeOrigin),
        activeEdition !== ALL && editionTitle(activeEdition),
        activeSource !== ALL && sourceTitle(activeSource),
      ]
        .filter(Boolean)
        .join(" · ")}`
    : "Filter audio";
  const activeCount = isVoicesGroup
    ? filteredVoices.length +
      (activeNav.leaf === "fav" ? extraCastingFavorites + favoriteEntries.length : 0)
    : isVoiceLeaf
      ? matchedVoiceTakes.length + voiceEntries.length
      : groups.length;
  const pgInlineOpen = pgSummary.inlineOpen;

  const changeOrigin = (next: OriginFilter) => {
    setOrigin(next);
    if (
      next !== ALL &&
      src !== ALL &&
      !library.some(
        (x) => x.name !== lanes?.narration && originOf(x) === next && sourceOf(x) === src,
      )
    ) {
      setSrc(ALL);
    }
  };

  const changeEdition = (next: EditionFilter) => {
    setEdition(next);
    if (
      next !== ALL &&
      src !== ALL &&
      !library.some(
        (x) =>
          x.name !== lanes?.narration &&
          kindOf(x) === "mc" &&
          editionOf(x) === next &&
          sourceOf(x) === src,
      )
    ) {
      setSrc(ALL);
    }
  };

  const resetSourceIfAbsentInGroup = (nextGroup: NavGroupId, nextLeaf: string) => {
    if (nextGroup === "yours" && nextLeaf === "timeline") return;
    if (nextGroup === "yours" && (nextLeaf === "film" || nextLeaf === "voice")) {
      setSrc(ALL);
      return;
    }
    if (nextGroup !== activeNav.group && src !== ALL) {
      setSrc(
        sourceForLibraryGroup(library, nextGroup, src, kindOf, favSet, narrationName, coreKitSet),
      );
    }
  };

  const clearRevealFilter = () =>
    setRevealUi((prev) =>
      prev.kind === "pending" || prev.kind === "revealed"
        ? { ...prev, filterNames: null }
        : prev.kind === "filtered" || prev.kind === "voiceFile"
          ? { kind: "idle" }
          : prev,
    );

  const selectNav = (next: NavPick) => {
    switchLibraryMode("all");
    resetSourceIfAbsentInGroup(next.group, next.leaf);
    if (next.group !== "yours" || next.leaf !== "timeline") setShowRawNarrationOnTimeline(false);
    if (next.group !== "voices") setVoiceFilterMenuOpen(false);
    clearRevealFilter();
    setNav(next);
    setExpandedKey(null);
  };
  const toggleHeader = (group: NavGroupId) => {
    if (libraryMode !== "all") {
      switchLibraryMode("all");
      if (activeNav.group === group) {
        setOpen((prev) => ({ ...prev, [group]: true }));
        return;
      }
    }
    const stepped = stepNavHeader(activeNav, open, group, tree);
    resetSourceIfAbsentInGroup(stepped.nav.group, stepped.nav.leaf);
    if (stepped.nav.group !== "yours" || stepped.nav.leaf !== "timeline") {
      setShowRawNarrationOnTimeline(false);
    }
    if (stepped.nav.group !== "voices") setVoiceFilterMenuOpen(false);
    clearRevealFilter();
    setNav(stepped.nav);
    setOpen(stepped.open);
    setExpandedKey(null);
  };

  const handlePreview = useCallback((groupKey: string, hasVariants: boolean, name: string) => {
    setExpandedKey((prev) => {
      const next = hasVariants ? groupKey : null;
      return prev === next ? prev : next;
    });
    listen(name);
  }, []);

  const handleAddToTrack = useCallback(
    (groupKey: string, name: string, curIdx: number, variantCount: number) => {
      addClip(name, S.t);
      if (variantCount > 1) {
        setVariantCursor((prev) => ({ ...prev, [groupKey]: (curIdx + 1) % variantCount }));
      }
    },
    [],
  );

  const handleNextVariant = useCallback((groupKey: string, nextIdx: number, nextName: string) => {
    setExpandedKey(groupKey);
    setVariantCursor((prev) => ({ ...prev, [groupKey]: nextIdx }));
    listen(nextName);
  }, []);

  const handleSelectUses = useCallback(
    (timelineClips: readonly ClipRef[] | undefined, allNames: readonly string[], title: string) => {
      if (timelineClips) setClips([...timelineClips]);
      else pickNamesUses([...allNames], title);
    },
    [],
  );

  // Dragged: a few pixels of movement turn the press into carrying the sound to a lane. The press must not also start a text
  // selection: Chrome then drags the selection natively, a ghost of half the panel, and cancels the carry (pointercancel).
  // A press let go where it began picks every clip of the sound (or variation family) instead
  const handleCardPointerDown = useCallback(
    (
      e: ReactPointerEvent,
      activeName: string,
      timelineClips: readonly ClipRef[] | undefined,
      allNames: readonly string[],
      title: string,
      groupKey: string,
      curIdx: number,
      variantCount: number,
    ) => {
      if (
        e.button !== 0 ||
        (e.target as HTMLElement).closest(
          "button, input, textarea, [role=radio], [data-slot=slider], [data-slot=popover-content]",
        )
      )
        return;
      e.preventDefault();
      getSelection()?.removeAllRanges();
      const x0 = e.clientX,
        y0 = e.clientY;
      let carried = false;
      const stop = (ev: PointerEvent) => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", stop);
        removeEventListener("pointercancel", stop);
        if (ev.type === "pointerup" && !carried) {
          if (timelineClips) setClips([...timelineClips]);
          else pickNamesUses([...allNames], title);
        }
      };
      const move = (ev: PointerEvent) => {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        carried = true;
        stop(ev);
        if (variantCount > 1) {
          setVariantCursor((prev) => ({ ...prev, [groupKey]: (curIdx + 1) % variantCount }));
        }
        startCarry(activeName, ev);
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", stop);
      addEventListener("pointercancel", stop);
    },
    [],
  );

  const handleToggleKit = useCallback(
    (
      item: LibraryItem,
      itemKind: SoundKind,
      title: string,
      tracked: KitItemEntry | undefined,
    ) => {
      const inferredCat = inferLibraryKitCategory(item, itemKind, tracked?.category);
      const nextStatus = tracked?.status === "core" ? "inbox" : "core";
      void saveKitItem({
        id: item.name,
        category: inferredCat,
        status: nextStatus,
        addedBy: "human",
      }).then((saved) => {
        if (!saved) return;
        say(
          nextStatus === "inbox"
            ? `Removed ${title} from Core Kit`
            : `Approved ${title} into Core Kit (${inferredCat})`,
        );
      });
    },
    [],
  );

  const handleRateKit = useCallback(
    (
      item: LibraryItem,
      itemKind: SoundKind,
      title: string,
      tracked: KitItemEntry,
      rating: number,
    ) => {
      const category = inferLibraryKitCategory(item, itemKind, tracked.category);
      void saveKitItem({
        id: item.name,
        category,
        rating,
        addedBy: "human",
      }).then((saved) => {
        if (!saved) return;
        say(
          rating > 0
            ? `Rated ${title} ${rating}/5★ · Ctrl+Z to undo`
            : `Cleared rating for ${title} · Ctrl+Z to undo`,
        );
      });
    },
    [],
  );

  const handleSaveKitMeta = useCallback(
    (
      item: LibraryItem,
      itemKind: SoundKind,
      title: string,
      tracked: KitItemEntry | undefined,
      patch: { displayName?: string; category?: KitCategoryId; tags?: string[]; note?: string },
    ) => {
      const category = patch.category ?? inferLibraryKitCategory(item, itemKind, tracked?.category);
      void saveKitItem({
        id: item.name,
        category,
        ...(tracked ? {} : { status: "inbox" as const }),
        ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        ...(patch.note !== undefined ? { note: patch.note } : {}),
        addedBy: "human",
      }).then((saved) => {
        if (!saved) return;
        if (patch.displayName !== undefined) {
          say(
            patch.displayName
              ? `Renamed to "${patch.displayName}" · Ctrl+Z to undo`
              : `Reset name to "${title}" · Ctrl+Z to undo`,
          );
        } else if (patch.category !== undefined) {
          say(`Moved "${title}" to ${patch.category} · Ctrl+Z to undo`);
        } else if (patch.note !== undefined) {
          say(patch.note ? `Saved note for ${title}` : `Cleared note for ${title}`);
        }
      });
    },
    [],
  );

  const handleSwitchSelected = useCallback((name: string, title: string) => {
    const editable = get().clips.filter((ref) => clipOf(ref) && !locked(ref));
    if (!editable.length) return;
    const switched = swapSounds(editable, name);
    if (switched > 0) {
      say(
        `Switched ${switched} ${switched === 1 ? "clip" : "clips"} to ${title} · Ctrl+Z to undo`,
      );
    }
  }, []);

  const showCategory = activeNav.group === "yours" || activeNav.leaf === ALL;
  const isFilmLeaf = activeNav.group === "yours" && activeNav.leaf === "film";
  const renderSoundRow = useCallback(
    (row: readonly LibraryGroup[]) => (
      <SoundGridRow
        row={row}
        selectedClipNames={selectedClipNames}
        revealedKey={revealedKey}
        variantCursor={variantCursor}
        favSet={favSet}
        isTimelineLeaf={isTimelineLeaf}
        timelineUses={timelineUses}
        unavailableSounds={unavailableSounds}
        showCategory={showCategory}
        activeSource={activeSource}
        isFilmLeaf={isFilmLeaf}
        kitItems={soundKit.state.items}
        availableTags={availableTags}
        selectedSwitchCount={editableSelectedCount}
        onPreview={handlePreview}
        onAddToTrack={handleAddToTrack}
        onNextVariant={handleNextVariant}
        onCardPointerDown={handleCardPointerDown}
        onSelectUses={handleSelectUses}
        onToggleKit={handleToggleKit}
        onRateKit={handleRateKit}
        onSaveKitMeta={handleSaveKitMeta}
        onSwitchSelected={handleSwitchSelected}
        onRequestTags={requestMetaLists}
      />
    ),
    [
      selectedClipNames,
      revealedKey,
      variantCursor,
      favSet,
      isTimelineLeaf,
      timelineUses,
      unavailableSounds,
      showCategory,
      activeSource,
      isFilmLeaf,
      soundKit.state.items,
      availableTags,
      editableSelectedCount,
      handlePreview,
      handleAddToTrack,
      handleNextVariant,
      handleCardPointerDown,
      handleSelectUses,
      handleToggleKit,
      handleRateKit,
      handleSaveKitMeta,
      handleSwitchSelected,
      requestMetaLists,
    ],
  );

  const buildCurrentLibraryJevRequest = useCallback(
    (queryOverride?: string) => {
      const groupTitle = activeSection.title;
      const leafTitle = activeSection.leaves.find((l) => l.id === activeNav.leaf)?.title ?? "All";
      const filterParts = [
        activeEdition !== ALL ? editionTitle(activeEdition) : null,
        activeOrigin !== ALL ? originTitle(activeOrigin) : null,
        activeSource !== ALL ? sourceTitle(activeSource) : null,
      ].filter(Boolean);
      const baseLabel = `${groupTitle} · ${leafTitle}`;
      const label = filterParts.length ? `${baseLabel} (${filterParts.join(" · ")})` : baseLabel;
      const scope: JevSearchScope = {
        mode: "library",
        group: activeNav.group,
        leaf: activeNav.leaf,
        origin: activeOrigin,
        edition: activeEdition,
        source: activeSource,
        label,
      };
      let candidateIds: string[];
      if (isTimelineLeaf) {
        candidateIds = timelineItems
          .filter((x) => x.name !== narrationName && !unavailableSounds.has(x.name))
          .map((x) => x.name);
      } else {
        const unscoredPrepared = prepareLibraryNavState({
          items: libraryItems,
          favs,
          coreKitIds,
          navGroup: effectiveSourceGroup,
          origin,
          edition,
          source: src,
          query: "",
          kindOf,
          narrationName,
          voiceCount: 0,
          voiceSection: EMPTY_VOICE_SECTION,
        });
        const unscoredView = selectLibraryView(unscoredPrepared, {
          nav: activeNav,
          origin: activeOrigin,
          edition: activeEdition,
          source: activeSource,
        });
        candidateIds = unscoredView.shown.map((x) => x.name);
      }
      return {
        initialQuery: queryOverride ?? q,
        scope,
        candidateIds,
      };
    },
    [
      activeSection,
      activeNav,
      activeEdition,
      activeOrigin,
      activeSource,
      isTimelineLeaf,
      timelineItems,
      narrationName,
      unavailableSounds,
      libraryItems,
      favs,
      coreKitIds,
      effectiveSourceGroup,
      origin,
      edition,
      src,
      q,
    ],
  );

  const handleOpenJevFromView = useCallback(
    (prefill?: { query: string; scope: JevSearchScope }) => {
      if (!prefill) {
        const req = buildCurrentLibraryJevRequest("");
        setJevModal({ open: true, ...req });
        return;
      }
      if (prefill.scope.mode === "kit") {
        const kitTab = (prefill.scope.kitTab as KitViewTab | undefined) ?? "core";
        const kitCat = (prefill.scope.kitCategory as KitCategoryFilter | undefined) ?? "all";
        const rows = buildKitRows({
          library: libraryItems,
          kitState: soundKit.state,
          tab: kitTab,
          category: kitCat,
          query: "",
          tag: "",
          poolScope: "curated",
          includeSynth: false,
          includeMc: false,
          narrationName,
          favoriteIds: favSet,
        });
        setJevModal({
          open: true,
          initialQuery: prefill.query,
          scope: prefill.scope,
          candidateIds: rows.filter((r) => !r.missingFromLibrary).map((r) => r.id),
        });
        return;
      }
      const grp = (prefill.scope.group as NavGroupId | undefined) ?? "sfx";
      const leaf = prefill.scope.leaf ?? ALL;
      const orig = (prefill.scope.origin as OriginFilter | undefined) ?? ALL;
      const ed = (prefill.scope.edition as EditionFilter | undefined) ?? ALL;
      const sourceVal = prefill.scope.source ?? ALL;
      const pick: NavPick =
        grp === "yours" ? { group: "yours", leaf: leaf as YoursLeaf } : { group: grp, leaf };
      if (grp === "yours" && leaf === "timeline") {
        setJevModal({
          open: true,
          initialQuery: prefill.query,
          scope: prefill.scope,
          candidateIds: timelineItems
            .filter((x) => x.name !== narrationName && !unavailableSounds.has(x.name))
            .map((x) => x.name),
        });
        return;
      }
      const unscoredPrepared = prepareLibraryNavState({
        items: libraryItems,
        favs,
        coreKitIds,
        navGroup: sourceVal !== ALL ? grp : ALL,
        origin: orig,
        edition: ed,
        source: sourceVal,
        query: "",
        kindOf,
        narrationName,
        voiceCount: 0,
        voiceSection: EMPTY_VOICE_SECTION,
      });
      const unscoredView = selectLibraryView(unscoredPrepared, {
        nav: pick,
        origin: orig,
        edition: ed,
        source: sourceVal,
      });
      setJevModal({
        open: true,
        initialQuery: prefill.query,
        scope: prefill.scope,
        candidateIds: unscoredView.shown.map((x) => x.name),
      });
    },
    [
      buildCurrentLibraryJevRequest,
      libraryItems,
      soundKit.state,
      narrationName,
      favSet,
      timelineItems,
      unavailableSounds,
      favs,
      coreKitIds,
    ],
  );

  const renderJevResultCard = useCallback(
    (result: JevSearchResultItem) => {
      const badge = (
        <JevScoreBadge
          rank={result.rank}
          score={result.score}
          fit={result.fit}
          vote={result.vote}
          tier={result.tier}
        />
      );
      const liveItem = itemOf(result.id);
      if (!liveItem) {
        const fallbackTitle = cleanAudioTitle(result.title || result.id, {
          mc: result.kind === "mc",
        });
        return (
          <div className="border-border/60 bg-card/50 flex h-full min-w-0 flex-col gap-1.5 rounded-lg border border-dashed px-2.5 py-2">
            <div className="flex items-center justify-between gap-1.5">
              {badge}
              <Badge variant="tag">Archived</Badge>
            </div>
            <span className="text-ui text-foreground/80 line-clamp-2 leading-snug font-medium wrap-anywhere">
              {fallbackTitle}
            </span>
            <span className="text-muted-foreground mt-auto flex items-center gap-1.5 text-xs tabular-nums">
              <span className="min-w-0 truncate">
                {[result.category, result.source ? sourceTitle(result.source) : null]
                  .filter(Boolean)
                  .join(" · ") || "Not in current film library"}
              </span>
              {result.seconds > 0 && (
                <span className="flex-none">{formatSoundDuration(result.seconds, result.kind)}</span>
              )}
            </span>
          </div>
        );
      }
      const fam = familyItemsOf(liveItem.name);
      const variants = fam.length ? [...fam] : [liveItem];
      const groupKey = liveItem.family || liveItem.name;
      const group: LibraryGroup = {
        key: groupKey,
        primary: variants[0]!,
        variants,
      };
      const defaultIdx = Math.max(
        0,
        variants.findIndex((v) => v.name === liveItem.name),
      );
      return (
        <AuditionSoundCard
          group={group}
          defaultVariantIdx={defaultIdx}
          selectedClipNames={selectedClipNames}
          revealedKey={null}
          variantCursor={variantCursor}
          favSet={favSet}
          isTimelineLeaf={false}
          timelineUses={timelineUses}
          unavailableSounds={EMPTY_UNAVAILABLE_SET}
          showCategory={true}
          activeSource={ALL}
          isFilmLeaf={false}
          kitItems={soundKit.state.items}
          availableTags={availableTags}
          selectedSwitchCount={editableSelectedCount}
          jevBadge={badge}
          onPreview={handlePreview}
          onAddToTrack={handleAddToTrack}
          onNextVariant={handleNextVariant}
          onCardPointerDown={handleCardPointerDown}
          onSelectUses={handleSelectUses}
          onToggleKit={handleToggleKit}
          onRateKit={handleRateKit}
          onSaveKitMeta={handleSaveKitMeta}
          onSwitchSelected={handleSwitchSelected}
          onRequestTags={requestMetaLists}
        />
      );
    },
    [
      selectedClipNames,
      variantCursor,
      favSet,
      timelineUses,
      soundKit.state.items,
      availableTags,
      editableSelectedCount,
      handlePreview,
      handleAddToTrack,
      handleNextVariant,
      handleCardPointerDown,
      handleSelectUses,
      handleToggleKit,
      handleRateKit,
      handleSaveKitMeta,
      handleSwitchSelected,
      requestMetaLists,
    ],
  );

  const compactNav = (
    <div className={cn("flex flex-col gap-1 @[441px]:gap-1.5", side && "@min-[441px]:hidden")}>
      <Segmented
        label="Audio section"
        value={libraryMode === "kit" ? "kit" : libraryMode === "jev" ? "jev" : activeNav.group}
        onChange={(g) => {
          if (g === "kit") {
            switchLibraryMode("kit");
          } else if (g === "jev") {
            switchLibraryMode("jev");
          } else {
            toggleHeader(g);
          }
        }}
        items={[
          ...(
            [
              { id: "yours", label: "Yours" },
              { id: "bgm", label: "Music" },
              { id: "sfx", label: "SFX" },
              { id: "mc", label: "MC" },
              { id: "voices", label: "Voices" },
            ] as const
          ).map(({ id, label }) => {
            const count = tree.find((t) => t.id === id)!.count;
            const selected = libraryMode === "all" && activeNav.group === id;
            return {
              id,
              title: (
                <>
                  <span
                    className={cn(
                      "truncate",
                      selected ? "text-primary-text font-medium" : "text-foreground/75",
                    )}
                  >
                    {label}
                  </span>
                  {(id !== "voices" || voiceCountKnown) && (
                    <span className="text-tag text-foreground/70 hidden tabular-nums @min-[380px]:inline">
                      {count.toLocaleString()}
                    </span>
                  )}
                </>
              ),
            };
          }),
          {
            id: "jev" as const,
            title: (
              <>
                <span
                  className={cn(
                    "truncate",
                    libraryMode === "jev" ? "text-primary-text font-medium" : "text-foreground/75",
                  )}
                >
                  JEV
                </span>
                {jevState.runs.length > 0 && (
                  <span className="text-tag text-foreground/70 hidden tabular-nums @min-[380px]:inline">
                    {jevState.runs.length}
                  </span>
                )}
              </>
            ),
          },
          {
            id: "kit" as const,
            title: (
              <>
                <span
                  className={cn(
                    "truncate",
                    libraryMode === "kit" ? "text-primary-text font-medium" : "text-foreground/75",
                  )}
                >
                  Kit
                </span>
                {kitStats.core > 0 && (
                  <span className="text-tag text-foreground/70 hidden tabular-nums @min-[380px]:inline">
                    {kitStats.core}
                  </span>
                )}
              </>
            ),
          },
        ]}
      />
      {libraryMode === "all" && activeSection.leaves.length > 1 && (
        <AudioCategoryChips
          label="Audio category"
          value={activeNav.leaf}
          items={activeSection.leaves}
          showCounts={activeNav.group !== "voices" || voiceLib.loaded}
          onChange={(leaf) =>
            selectNav(
              activeNav.group === "yours"
                ? { group: "yours", leaf: leaf as YoursLeaf }
                : { group: activeNav.group, leaf },
            )
          }
        />
      )}
    </div>
  );

  const expandedGroup: LibraryGroup | null = useMemo(() => {
    if (!expandedKey) return null;
    if (libraryMode === "all" && !isVoicesGroup && !isVoiceLeaf && !isTimelineLeaf) {
      return catalogGroups.find((g) => g.key === expandedKey) ?? null;
    }
    if (libraryMode === "jev") {
      const match = libraryItems.find((x) => x.family === expandedKey || x.name === expandedKey);
      if (!match) return null;
      const variants = familyItemsOf(match.name);
      if (variants.length <= 1) return null;
      return { key: expandedKey, primary: variants[0]!, variants: [...variants] };
    }
    return null;
  }, [
    libraryMode,
    expandedKey,
    catalogGroups,
    isVoiceLeaf,
    isVoicesGroup,
    isTimelineLeaf,
    libraryItems,
  ]);

  const expandedVariantsRef = useRef<readonly string[] | null>(null);
  useEffect(() => {
    expandedVariantsRef.current = expandedGroup ? expandedGroup.variants.map((v) => v.name) : null;
  }, [expandedGroup]);

  useEffect(
    () =>
      subscribeAudition(() => {
        const nextTarget = auditionTarget();
        const allowed = expandedVariantsRef.current;
        if (nextTarget && allowed && !allowed.includes(nextTarget)) {
          setExpandedKey(null);
        }
      }),
    [],
  );

  const compactHideRow4 = false;

  const auditionDock = (
    <AuditionDock
      libraryItems={libraryItems}
      voices={voiceLib.voices}
      voiceTakes={voiceTakes}
      expandedGroup={expandedGroup}
      variantCursor={variantCursor}
      copiedId={copiedVoiceId}
      sticky={!side}
      showSoundFavorite={libraryMode !== "kit"}
      onSelectVariant={(groupKey, idx) => {
        setExpandedKey(groupKey);
        setVariantCursor((prev) => ({ ...prev, [groupKey]: idx }));
      }}
      onAdvanceVariant={(groupKey, nextIdx) =>
        setVariantCursor((prev) => ({ ...prev, [groupKey]: nextIdx }))
      }
      onCopyVoiceId={handleCopyVoiceId}
      onClearExpanded={() => setExpandedKey(null)}
      onAfterStop={
        libraryMode === "kit"
          ? () => {
              requestAnimationFrame(() => {
                document
                  .querySelector<HTMLElement>("[data-sound-kit]")
                  ?.focus({ preventScroll: true });
              });
            }
          : undefined
      }
    />
  );

  const listPane = (
    <div className={cn("flex min-w-0 flex-1 flex-col", side ? "min-h-0" : "gap-2 px-3")}>
      <div
        className={cn(
          "flex flex-none flex-col gap-1.5 @[560px]:gap-2",
          side && "border-border/50 border-b px-3 pt-1.5 pb-1.5 @[560px]:pt-2.5 @[560px]:pb-2",
        )}
      >
        {compactNav}
        <div className="flex items-center gap-1.5">
          <AudioSearchBox
            name="sound-search"
            value={q}
            resetRev={searchResetRev}
            onChange={(v) => {
              clearRevealFilter();
              handleSearchInputChange(v);
            }}
            onClear={() => {
              pendingSearchCancelRef.current?.();
              pendingSearchCancelRef.current = null;
              startTransition(() => {
                setAsyncSearch(null);
                setQ("");
              });
            }}
            label={searchPlaceholder(activeNav)}
            placeholder={searchPlaceholder(activeNav)}
            className="min-w-0 flex-1"
          />
          {isAudioListView && (
            <Tip label="AI semantic JEV search across this category">
              <Button
                variant="tool"
                size="sm"
                aria-label="Open JEV AI search"
                onClick={() => setJevModal({ open: true, ...buildCurrentLibraryJevRequest() })}
                className="flex-none"
              >
                <Sparkles data-icon="inline-start" />
                JEV
              </Button>
            </Tip>
          )}
          {isAudioListView && (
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
                aria-label={shuffleSeed !== null ? "Shuffle sounds again" : "Shuffle sounds randomly"}
                disabled={rawGroups.length <= 1}
                onClick={handleShuffle}
                className="flex-none"
              >
                <Shuffle />
              </Button>
            </Tip>
          )}
          <AssetFolders
            label={isVoiceLeaf || isVoicesGroup ? "Open voice folders" : "Open audio folders"}
            ids={
              isVoiceLeaf || isVoicesGroup
                ? [
                    "voice-imports",
                    "voice-project",
                    "voice-tries",
                    "voice-playground-project",
                    "voice-playground-global",
                  ]
                : ["sfx-project", "sfx-global", "bgm-project", "bgm-global", "voice-imports"]
            }
          />
          {isVoicesGroup && (
            <Suspense fallback={<span className="size-7 flex-none" aria-hidden />}>
              <VoiceFilterMenu
                filters={voiceFilters}
                facets={voiceFacets}
                onChange={setVoiceFilters}
                onOpenChange={setVoiceFilterMenuOpen}
              />
            </Suspense>
          )}
          {showFilter && (
            <DropdownMenu open={filterMenuOpen} onOpenChange={setFilterMenuOpen}>
              <DropdownMenuTrigger
                render={
                  <FilterTriggerButton
                    active={isFiltered}
                    open={filterMenuOpen}
                    title={filterTitle}
                    aria-label={filterTitle}
                  />
                }
              />
              <DropdownMenuContent
                align="end"
                className="w-56 max-w-(--available-width) overflow-hidden"
              >
                <div className="bg-backdrop -m-1 max-h-[min(20rem,calc(var(--available-height)-0.5rem))] overflow-y-auto overscroll-contain rounded-lg p-1">
                  {editions.length > 0 && (
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>
                        <span className="text-foreground/70">Edition</span>
                      </DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={activeEdition}
                        onValueChange={(v) => changeEdition(v as EditionFilter)}
                      >
                        {editions.map((ed) => (
                          <DropdownMenuRadioItem
                            key={ed.id}
                            value={ed.id}
                            disabled={ed.count === 0 && activeEdition !== ed.id}
                          >
                            <span className="min-w-0 flex-1 truncate">{ed.title}</span>
                            <span className="text-foreground/70 text-xs tabular-nums">
                              {ed.count.toLocaleString()}
                            </span>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  )}
                  {origins.length > 0 && (
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>
                        <span className="text-foreground/70">Type</span>
                      </DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={activeOrigin}
                        onValueChange={(v) => changeOrigin(v as OriginFilter)}
                      >
                        {origins.map((o) => (
                          <DropdownMenuRadioItem
                            key={o.id}
                            value={o.id}
                            disabled={o.count === 0 && activeOrigin !== o.id}
                          >
                            <span className="min-w-0 flex-1 truncate">{o.title}</span>
                            <span className="text-foreground/70 text-xs tabular-nums">
                              {o.count.toLocaleString()}
                            </span>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  )}
                  {(origins.length > 0 || editions.length > 0) && sources.length > 0 && (
                    <DropdownMenuSeparator />
                  )}
                  {sources.length > 0 && (
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>
                        <span className="text-foreground/70">Source</span>
                      </DropdownMenuLabel>
                      <DropdownMenuRadioGroup
                        value={activeSource}
                        onValueChange={(v) => {
                          setSrc(v);
                        }}
                      >
                        {sources.map((s) => (
                          <DropdownMenuRadioItem
                            key={s.id}
                            value={s.id}
                            disabled={s.count === 0 && activeSource !== s.id}
                          >
                            <span className="min-w-0 flex-1 truncate">{s.title}</span>
                            <span className="text-foreground/70 text-xs tabular-nums">
                              {s.count.toLocaleString()}
                            </span>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  )}
                </div>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        {compactHideRow4 && (
          <div className="sr-only @min-[441px]:hidden">
            <h3>{heading}</h3>
            <span aria-live="polite">{activeCount.toLocaleString()}</span>
          </div>
        )}
        <div
          className={cn(
            "flex min-h-5 flex-wrap items-center gap-1.5",
            compactHideRow4 && "@max-[440px]:hidden",
          )}
        >
          <h3 className="text-foreground min-w-0 truncate text-xs font-medium">{heading}</h3>
          {isVoicesGroup && (
            <Suspense fallback={null}>
              <VoiceFilterChips filters={voiceFilters} onChange={setVoiceFilters} />
            </Suspense>
          )}
          {!isVoiceLeaf && !isVoicesGroup && activeEdition !== ALL && (
            <AudioFilterChip
              label={editionTitle(activeEdition)}
              onClear={() => changeEdition(ALL)}
            />
          )}
          {!isVoiceLeaf && !isVoicesGroup && activeOrigin !== ALL && (
            <AudioFilterChip label={originTitle(activeOrigin)} onClear={() => changeOrigin(ALL)} />
          )}
          {!isVoiceLeaf && !isVoicesGroup && activeSource !== ALL && (
            <AudioFilterChip
              label={sourceTitle(activeSource)}
              onClear={() => {
                setSrc(ALL);
              }}
            />
          )}
          {isAudioListView && shuffleSeed !== null && (
            <AudioFilterChip
              label="Random"
              onClear={() => {
                setShuffleSeed(null);
                libraryScrollToRef.current?.(0, "start");
              }}
            />
          )}
          <div className="ms-auto flex flex-none items-center gap-2">
            {isAudioListView && (
              <Tip
                label={
                  voteMode
                    ? "Exit Vote mode — return to normal grid"
                    : "Vote mode — Keep, Pass (sink to bottom), Ban & A/B"
                }
              >
                <Button
                  variant="tool"
                  size="sm"
                  aria-pressed={voteMode}
                  onClick={toggleVoteMode}
                  className="h-6 flex-none pointer-coarse:min-h-9"
                  aria-label={voteMode ? "Exit Vote mode" : "Enable Vote mode"}
                >
                  <ListChecks className="size-3" />
                  <span>Vote</span>
                </Button>
              </Tip>
            )}
            <span aria-live="polite" className="text-foreground/70 text-xs tabular-nums">
              {activeCount.toLocaleString()}
              {isVoicesGroup &&
                voiceFilters.v4Mode === "v4" &&
                voiceLib.totalEnglish > activeCount && (
                  <span className="@max-[420px]:hidden">
                    {" "}
                    v4 · {voiceLib.totalEnglish.toLocaleString()} synced
                  </span>
                )}
            </span>
            {(isVoicesGroup || isVoiceLeaf) && (
              <>
                <Tip label="Toggle inline GenVoice ElevenLabs v4 Voice Playground">
                  <Button
                    variant="tool"
                    size="sm"
                    aria-pressed={pgInlineOpen}
                    onClick={() => setVoicePlaygroundInlineOpen(!pgInlineOpen)}
                    className="h-6 flex-none pointer-coarse:min-h-9"
                    aria-label="Toggle Voice Playground"
                  >
                    <Sparkles className="size-3" />
                    <span>Playground</span>
                  </Button>
                </Tip>
                <Tip label="Open full GenVoice Workbench Dialog">
                  <Button
                    variant="tool"
                    size="icon-sm"
                    onClick={() => setVoicePlaygroundWorkbenchOpen(true)}
                    className="h-6 w-6 flex-none pointer-coarse:min-h-9"
                    aria-label="Open Voice Playground Workbench"
                  >
                    <Maximize2 className="size-3" />
                  </Button>
                </Tip>
              </>
            )}
            {isVoicesGroup && (
              <Tip
                label={
                  voiceLib.syncedAt
                    ? `Sync English voice catalog from ElevenLabs (${voiceLib.totalEnglish.toLocaleString()} cached)`
                    : "Sync English voice catalog from ElevenLabs"
                }
              >
                <Button
                  variant="tool"
                  size="sm"
                  className="h-6 flex-none pointer-coarse:min-h-9"
                  disabled={voiceLib.status === "syncing"}
                  onClick={() => void syncVoiceLibraryNow()}
                  aria-label="Sync voices"
                >
                  <RefreshCw
                    aria-hidden
                    className={cn(
                      "size-3",
                      voiceLib.status === "syncing" && "animate-spin motion-reduce:animate-none",
                    )}
                  />
                  <span>{voiceLib.status === "syncing" ? "Syncing" : "Sync"}</span>
                </Button>
              </Tip>
            )}
          </div>
        </div>
        {!isVoicesGroup && (
          <AudioLibraryImport
            key={isVoiceLeaf ? "voice" : activeNav.group === "bgm" ? "bgm" : "sfx"}
            kind={isVoiceLeaf ? "voice" : activeNav.group === "bgm" ? "bgm" : "sfx"}
          />
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        {(isVoicesGroup || isVoiceLeaf) && pgInlineOpen && (
          <Suspense fallback={null}>
            <VoicePlaygroundInline />
          </Suspense>
        )}
        {isVoicesGroup ? (
          <Suspense
            fallback={
              <div className="text-foreground/70 px-3 py-4 text-xs">Loading English voices…</div>
            }
          >
            <VoiceLibraryPane
              library={voiceLib}
              voices={filteredVoices}
              favoriteEntries={favoriteEntries}
              leaf={activeNav.leaf}
              query={deferredQ}
              filters={voiceFilters}
              onChangeFilters={setVoiceFilters}
              onClearQuery={clearQuery}
              filmVoiceIds={filmVoiceIds}
              hasVoiceFavs={voiceFavs.length > 0}
              copiedId={copiedVoiceId}
              onCopyId={handleCopyVoiceId}
              side={side}
            />
          </Suspense>
        ) : isVoiceLeaf ? (
          <div
            className={cn(
              "flex flex-col gap-3",
              side && "min-h-0 flex-1 overflow-y-auto px-3 py-2",
            )}
          >
            <Suspense fallback={null}>
              <VoiceAssets key={deferredQ} entries={voiceEntries} reveal={revealedVoiceFile} />
            </Suspense>
            {(matchedVoiceTakes.length > 0 || (!voiceEntries.length && !revealedVoiceFile)) && (
              <Suspense fallback={null}>
                <VoiceoverList
                  takes={matchedVoiceTakes}
                  totalTakes={voiceTakes.length}
                  query={deferredQ}
                  elsewhere={elsewhere}
                  isTimelineSelected={Boolean(narrationName && selectedClipNames.has(narrationName))}
                  revealed={voiceoverRevealed}
                  onToggleGroup={toggleHeader}
                  onClearQuery={clearQuery}
                />
              </Suspense>
            )}
          </div>
        ) : (
          <>
            {revealFilterNames && isTimelineLeaf && (
              <div className="border-primary/40 bg-tint/40 mx-3 mt-2 flex flex-none items-center justify-between gap-2 rounded-md border px-2 py-1 text-xs">
                <span className="text-primary-text truncate font-medium">
                  Showing {placedItems.length} selected sounds
                </span>
                <Button variant="ghost" size="xs" onClick={clearRevealFilter}>
                  Show all
                </Button>
              </div>
            )}
            {groups.length === 0 ? (
              <div
                className={cn(
                  "flex items-center justify-center px-3 py-6",
                  side && "min-h-0 flex-1 overflow-y-auto",
                )}
              >
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      {!library.length ||
                      (activeNav.group === "yours" && activeNav.leaf === "film") ? (
                        <Music />
                      ) : (
                        <SearchX />
                      )}
                    </EmptyMedia>
                    <EmptyTitle>
                      {!library.length && !isTimelineLeaf
                        ? "No audio in library"
                        : typed
                          ? `No matching ${activeSection.one}s`
                          : activeNav.group === "yours" && activeNav.leaf === "fav"
                            ? "No favorites yet"
                            : activeNav.group === "yours" && activeNav.leaf === "kit"
                              ? "No Core Kit sounds yet"
                              : isTimelineLeaf
                                ? "No audio on the timeline yet"
                                : activeNav.group === "yours" && activeNav.leaf === "film"
                                  ? "No film files yet"
                                  : `No ${activeSection.one}s found`}
                    </EmptyTitle>
                    <EmptyDescription>
                      <span className="text-foreground/75">
                        {!library.length && !isTimelineLeaf
                          ? "Add audio files to this film or set up its sound library."
                          : typed
                            ? `No results for "${deferredQ.trim()}". Try another keyword or switch categories.`
                            : activeEdition !== ALL && activeSource !== ALL
                              ? `No ${editionTitle(activeEdition)} ${activeSection.one}s from ${sourceTitle(activeSource)} here.`
                              : activeEdition !== ALL
                                ? `No ${editionTitle(activeEdition)} ${activeSection.one}s here.`
                                : activeOrigin !== ALL && activeSource !== ALL
                                  ? `No ${activeOrigin === "synth" ? "code-generated" : "real / studio"} ${activeSection.one}s from ${sourceTitle(activeSource)} here.`
                                  : activeOrigin !== ALL
                                    ? `No ${activeOrigin === "synth" ? "code-generated" : "real / studio"} ${activeSection.one}s here.`
                                    : activeSource !== ALL
                                      ? `No ${activeSection.one}s from ${sourceTitle(activeSource)} here.`
                                      : activeNav.group === "yours" && activeNav.leaf === "fav"
                                        ? "Star a sound to save it here."
                                        : activeNav.group === "yours" && activeNav.leaf === "kit"
                                          ? "Keep sounds in Vote mode or Core Kit to see them here."
                                          : isTimelineLeaf
                                          ? "Add music or a sound effect to the timeline to see it here."
                                          : activeNav.group === "yours" && activeNav.leaf === "film"
                                            ? "Add audio files to this film to find them here."
                                            : `No ${activeSection.one}s in this category.`}
                      </span>
                    </EmptyDescription>
                  </EmptyHeader>
                  {(typed ||
                    activeEdition !== ALL ||
                    activeOrigin !== ALL ||
                    activeSource !== ALL ||
                    elsewhere.length > 0) && (
                    <EmptyContent>
                      <div className="flex flex-wrap items-center justify-center gap-1.5">
                        {typed && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={resetSearchBox}
                          >
                            Clear search
                          </Button>
                        )}
                        {activeEdition !== ALL && (
                          <Button variant="secondary" size="sm" onClick={() => changeEdition(ALL)}>
                            Show all editions
                          </Button>
                        )}
                        {activeOrigin !== ALL && (
                          <Button variant="secondary" size="sm" onClick={() => changeOrigin(ALL)}>
                            Show all types
                          </Button>
                        )}
                        {activeSource !== ALL && (
                          <Button variant="secondary" size="sm" onClick={() => setSrc(ALL)}>
                            Show all sources
                          </Button>
                        )}
                        {elsewhere.map((sec) => (
                          <Button
                            key={sec.id}
                            variant="secondary"
                            size="sm"
                            onClick={() => toggleHeader(sec.id)}
                          >
                            {sec.count.toLocaleString()} in {sec.title}
                          </Button>
                        ))}
                      </div>
                    </EmptyContent>
                  )}
                </Empty>
              </div>
            ) : voteMode ? (
              <Suspense
                fallback={
                  <div className="flex flex-1 flex-col gap-2 p-3">
                    <Skeleton className="h-7 w-full" />
                    <Skeleton className="h-16 w-full" />
                    <Skeleton className="h-16 w-full" />
                  </div>
                }
              >
                <SoundVotePaneWithAudition
                  groups={groups}
                  kit={soundKit}
                  selectedClipNames={selectedClipNames}
                  revealedKey={revealedKey}
                  favoriteIds={favSet}
                  variantCursor={variantCursor}
                  side={side}
                  resetKey={`${activeNav.group}\0${activeNav.leaf}\0${activeOrigin}\0${activeEdition}\0${activeSource}\0${deferredQ}\0${shuffleSeed ?? ""}\0${revealFilterNames?.join(",") ?? ""}`}
                />
              </Suspense>
            ) : (
              <div
                ref={gridHostRef}
                style={
                  {
                    "--sound-grid-cols": gridCols,
                    "--sound-grid-gap": `${SOUND_GRID_GAP_PX}px`,
                  } as CSSProperties
                }
                className={cn(
                  "flex flex-col",
                  side ? "min-h-0 flex-1 overflow-hidden" : "h-[min(70vh,28rem)] min-h-64",
                )}
              >
                <SoundVirtualGrid
                  groupRows={groupRows}
                  gridCols={gridCols}
                  groups={groups}
                  revealedKey={revealedKey}
                  pendingRevealIdx={pendingRevealIdx}
                  side={side}
                  scrollToRef={libraryScrollToRef}
                  resetKey={`${activeNav.group}\0${activeNav.leaf}\0${activeOrigin}\0${activeEdition}\0${activeSource}\0${deferredQ}\0${shuffleSeed ?? ""}\0${revealFilterNames?.join(",") ?? ""}`}
                  renderItem={renderSoundRow}
                />
              </div>
            )}
          </>
        )}
      </div>
      {auditionDock}
    </div>
  );

  const jevPane = (
    <div className={cn("flex min-w-0 flex-1 flex-col overflow-hidden", side ? "min-h-0" : "gap-2")}>
      {side ? (
        <div className="border-border/50 flex-none border-b px-3 py-1.5 @min-[441px]:hidden">
          {compactNav}
        </div>
      ) : (
        <div className="px-3 pt-2">{compactNav}</div>
      )}
      <div className={cn("flex min-h-0 flex-1 flex-col overflow-hidden", !side && "h-[32rem]")}>
        <Suspense fallback={null}>
          <JevSearchView
            activeRunId={jevState.activeRunId}
            onSelectRun={selectJevRunLazy}
            onOpenNewSearch={handleOpenJevFromView}
            renderResultCard={renderJevResultCard}
          />
        </Suspense>
      </div>
      {auditionDock}
    </div>
  );

  const jevDialog = jevModal ? (
    <Suspense fallback={null}>
      <JevSearchModal
        open={jevModal.open}
        onOpenChange={(open) => {
          if (!open) setJevModal((prev) => (prev ? { ...prev, open: false } : null));
        }}
        initialQuery={jevModal.initialQuery}
        scope={jevModal.scope}
        candidateIds={jevModal.candidateIds}
        onCompleted={handleJevCompleted}
      />
    </Suspense>
  ) : null;

  const customViewDialog = customViewModal.open ? (
    <Suspense fallback={null}>
      <CustomViewModal
        open={customViewModal.open}
        onOpenChange={(open) => {
          if (!open) setCustomViewModal({ open: false, initial: null });
        }}
        initial={customViewModal.initial}
        availableTags={availableTags}
        availableSources={availableSources}
        onSave={handleSaveCustomView}
        onDelete={handleDeleteCustomView}
      />
    </Suspense>
  ) : null;

  const kitFallback = (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading Core Sound Kit"
      className="flex flex-1 flex-col gap-2 p-3"
    >
      <Skeleton className="h-7 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
      <Skeleton className="h-16 w-full" />
    </div>
  );

  const kitDialog = (
    <Dialog open={kitExpanded} onOpenChange={setKitExpanded}>
      <DialogContent
        variant="workbench"
        data-sound-kit-dialog
        className="flex h-[min(86vh,820px)] w-[min(92vw,1120px)] max-w-none flex-col overflow-hidden sm:max-w-[1120px]"
      >
        <div className="border-border/60 flex-none border-b px-4 py-2.5">
          <DialogHeader>
            <DialogTitle variant="workbench">
              <span className="inline-flex items-center gap-2">
                <Sparkles aria-hidden className="text-primary-text size-4" />
                Core Sound Kit Studio
              </span>
            </DialogTitle>
            <DialogDescription variant="compact">
              Curate your 8 popular sound categories with instant A/B audition in Studio or dock to
              watch live inside the video.
            </DialogDescription>
          </DialogHeader>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {kitExpanded && (
            <Suspense fallback={kitFallback}>
              <SoundKitWorkbench
                externalCategory={kitCategory}
                onCategoryChange={setKitCategory}
                onSummaryChange={setKitSummary}
                onDockToWatch={() => setKitExpanded(false)}
                dock={auditionDock}
                onFallbackToLibrary={revealInAllLibrary}
                onJevCompleted={handleJevCompleted}
                activeCustomViewId={activeCustomViewId}
                customViewsNav={customViewsNav}
                onSelectCustomView={handleSelectCustomView}
                onCreateCustomView={handleCreateCustomView}
                onEditCustomView={handleEditCustomView}
              />
            </Suspense>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );

  if (side) {
    return (
      <TooltipProvider delay={350} closeDelay={100}>
        <section
          aria-label="Sound library"
          className="@container flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <CategoryTree
              tree={tree}
              activeNav={activeNav}
              open={open}
              voiceCountKnown={voiceCountKnown}
              isKitMode={libraryMode === "kit"}
              isJevMode={libraryMode === "jev"}
              jevRunCount={jevState.runs.length}
              kitCategory={kitCategory}
              kitRailTab={kitRailTab}
              kitRailCounts={kitRailCounts}
              kitStats={kitStats}
              customViews={customViewsNav}
              activeCustomViewId={activeCustomViewId}
              onHeader={toggleHeader}
              onSelect={selectNav}
              onSelectJev={handleSelectJev}
              onSelectKitCategory={handleSelectKitCategory}
              onSelectCustomView={handleSelectCustomView}
              onCreateCustomView={handleCreateCustomView}
              onEditCustomView={handleEditCustomView}
              onExpandKit={handleExpandKit}
            />
            {libraryMode === "kit" ? (
              kitExpanded ? (
                <div className="text-muted-foreground flex flex-1 items-center justify-center px-4 text-xs">
                  Open in expanded Core Sound Kit Studio…
                </div>
              ) : (
                <Suspense fallback={kitFallback}>
                  <SoundKitWorkbench
                    hideRail
                    externalCategory={kitCategory}
                    onCategoryChange={setKitCategory}
                    onSummaryChange={setKitSummary}
                    onExpand={handleExpandKit}
                    dock={auditionDock}
                    onFallbackToLibrary={revealInAllLibrary}
                    onJevCompleted={handleJevCompleted}
                    activeCustomViewId={activeCustomViewId}
                    customViewsNav={customViewsNav}
                    onSelectCustomView={handleSelectCustomView}
                    onCreateCustomView={handleCreateCustomView}
                    onEditCustomView={handleEditCustomView}
                  />
                </Suspense>
              )
            ) : libraryMode === "jev" ? (
              jevPane
            ) : (
              listPane
            )}
          </div>
          {kitDialog}
          {jevDialog}
          {customViewDialog}
        </section>
      </TooltipProvider>
    );
  }
  return (
    <TooltipProvider delay={350} closeDelay={100}>
      <section aria-label="Sound library" className="@container flex flex-col">
        {libraryMode === "kit" ? (
          kitExpanded ? null : (
            <div className="flex flex-col gap-2">
              <div className="px-3 pt-2">{compactNav}</div>
              <Suspense fallback={kitFallback}>
                <div className="flex h-[32rem] min-h-0 flex-col">
                  <SoundKitWorkbench
                    externalCategory={kitCategory}
                    onCategoryChange={setKitCategory}
                    onSummaryChange={setKitSummary}
                    onExpand={handleExpandKit}
                    dock={auditionDock}
                    onFallbackToLibrary={revealInAllLibrary}
                    onJevCompleted={handleJevCompleted}
                    activeCustomViewId={activeCustomViewId}
                    customViewsNav={customViewsNav}
                    onSelectCustomView={handleSelectCustomView}
                    onCreateCustomView={handleCreateCustomView}
                    onEditCustomView={handleEditCustomView}
                  />
                </div>
              </Suspense>
            </div>
          )
        ) : libraryMode === "jev" ? (
          jevPane
        ) : (
          listPane
        )}
        {kitDialog}
        {jevDialog}
        {customViewDialog}
      </section>
    </TooltipProvider>
  );
});

export function SoundPanel({
  part = "all",
  tab = "basic",
  active = true,
}: {
  part?: "all" | "clip" | "library";
  tab?: "basic" | "voice" | "speed";
  active?: boolean;
}) {
  if (part === "library") {
    return (
      <SoundLibraryActiveContext value={active}>
        <div data-arrow-scroll className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Library side />
        </div>
      </SoundLibraryActiveContext>
    );
  }
  return <ClipDetails showLibrary={part === "all"} tab={tab} />;
}

const selectClipDetailsFlags = (s: StudioState) => {
  void s.soundRev;
  const multi = !s.clip && s.clips.length > 1;
  return (
    (canUndo() ? 1 : 0) |
    (canRedo() ? 2 : 0) |
    (multi && allClipsMuted(s.clips) ? 4 : 0) |
    (multi && s.clips.every(locked) ? 8 : 0)
  );
};

function ClipDetails({
  showLibrary,
  tab,
}: {
  showLibrary: boolean;
  tab: "basic" | "voice" | "speed";
}) {
  const clip = useStudio((s) => s.clip),
    clips = useStudio((s) => s.clips),
    saved = useStudio((s) => s.soundSaved),
    detailsFlags = useStudio(selectClipDetailsFlags);
  useStudio((s) => s.soundRev);
  const undoEnabled = (detailsFlags & 1) !== 0;
  const redoEnabled = (detailsFlags & 2) !== 0;
  const multiMuted = (detailsFlags & 4) !== 0;
  const multiLocked = (detailsFlags & 8) !== 0;
  const editableClips = !clip && clips.length > 1 ? clips.filter((c) => clipOf(c) && !locked(c)) : [];
  let sharedFamilyTakes: readonly LibraryItem[] = [];
  const selectedTakeNames = new Set<string>();
  if (editableClips.length > 1) {
    let family: string | null = null;
    let allSame = true;
    for (const ref of editableClips) {
      const row = clipOf(ref);
      const it = row ? itemOf(row.name) : undefined;
      if (!row || !it?.family) {
        allSame = false;
        break;
      }
      selectedTakeNames.add(row.name);
      if (family === null) family = it.family;
      else if (family !== it.family) {
        allSame = false;
        break;
      }
    }
    if (allSame && family) {
      const firstRow = clipOf(editableClips[0]!);
      const takes = firstRow ? familyItemsOf(firstRow.name) : [];
      if (takes.length >= 2) sharedFamilyTakes = takes;
    }
  }
  return (
    <div data-arrow-scroll className="flex min-h-0 flex-1 flex-col gap-3 pt-1 pb-3 *:shrink-0">
      <div className="flex items-center gap-1 px-3">
        <SaveStatus state={saved} className="min-w-0 flex-1 px-0.5" />
        <Tip label="Select the clip playing at the playhead; click again for the next one there">
          <Button variant="quiet" size="md" onClick={() => pickAt(S.t)}>
            At playhead
          </Button>
        </Tip>
        <Tip label="Undo (Ctrl+Z)">
          <Button
            variant="quiet"
            size="icon-lg"
            className="pointer-coarse:size-10"
            aria-label="Undo"
            disabled={!undoEnabled}
            onClick={undo}
          >
            <Undo2 />
          </Button>
        </Tip>
        <Tip label="Redo (Ctrl+Y)">
          <Button
            variant="quiet"
            size="icon-lg"
            className="pointer-coarse:size-10"
            aria-label="Redo"
            disabled={!redoEnabled}
            onClick={redo}
          >
            <Redo2 />
          </Button>
        </Tip>
      </div>
      {clip ? (
        <Inspector clip={clip} tab={tab} />
      ) : clips.length > 1 ? (
        <div className="mx-3 flex flex-col gap-2">
          <section
            aria-label="Selected clips"
            className="bg-card flex items-center gap-2 rounded-xl p-3"
          >
            <p className="text-ui min-w-0 flex-1">
              {clips.length} clips selected
              <span className="text-muted-foreground block text-xs">Drag one to move them all</span>
            </p>
            <Tip label="Reveal selected sounds in Audio tab">
              <Button
                variant="secondary"
                size="xs"
                aria-label={`Reveal ${clips.length} selected clips in Audio library`}
                onClick={() => revealSoundInAudio(clips, "auto")}
              >
                <LocateFixed data-icon="inline-start" />
                Reveal
              </Button>
            </Tip>
            <Tip label={multiMuted ? "Enable selected clips (D)" : "Disable selected clips (D)"}>
              <Button
                variant="tool"
                size="icon-lg"
                disabled={multiLocked}
                className="pointer-coarse:size-10"
                aria-pressed={multiMuted}
                aria-label={
                  multiMuted
                    ? `Enable ${clips.length} selected clips`
                    : `Disable ${clips.length} selected clips`
                }
                onClick={() => toggleMuteClips(clips)}
              >
                {multiMuted ? <VolumeX /> : <Volume2 />}
              </Button>
            </Tip>
            <Button variant="ghost" size="sm" className="h-8" onClick={() => setClips([])}>
              Deselect
            </Button>
            <Tip label="Delete selected clips (Delete)">
              <Button
                variant="remove"
                size="icon-lg"
                className="-me-1 pointer-coarse:size-10"
                aria-label={`Delete ${clips.length} selected clips`}
                onClick={() => removeClips(clips)}
              >
                <Trash2 />
              </Button>
            </Tip>
          </section>
          {tab === "speed" && (
            <Suspense fallback={null}>
              <AudioSpeed clips={clips} />
            </Suspense>
          )}
          {sharedFamilyTakes.length >= 2 && (
            <div
              data-clip-takes
              className="border-border/60 bg-raised-2/60 flex flex-col gap-1.5 rounded-lg border p-2"
            >
              <div className="flex items-center gap-1">
                <span className="text-tag text-foreground min-w-0 truncate font-semibold">
                  Takes · {sharedFamilyTakes.length} ({editableClips.length} clips)
                </span>
                <Tip label="Assign different takes across all selected clips in order (Ctrl+Z to undo)">
                  <Button
                    variant="tool"
                    size="xs"
                    className="ms-auto"
                    onClick={() => {
                      stopVideoPreview(true);
                      const n = varyFamilyTakes(
                        editableClips,
                        sharedFamilyTakes.map((v) => v.name),
                      );
                      if (n > 0) {
                        say(`Varied takes across ${n} clips · Ctrl+Z to undo`, 1800);
                      }
                    }}
                  >
                    <Shuffle data-icon="inline-start" />
                    Vary takes
                  </Button>
                </Tip>
              </div>
              <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto overscroll-contain">
                {sharedFamilyTakes.map((take, idx) => {
                  const num = take.variant ?? idx + 1;
                  const isUsed = selectedTakeNames.has(take.name);
                  const allOnThis = isUsed && selectedTakeNames.size === 1;
                  return (
                    <Tip
                      key={take.name}
                      label={`Switch all ${editableClips.length} selected clips to take #${num}`}
                    >
                      <Button
                        variant={allOnThis ? "default" : "secondary"}
                        size="xs"
                        aria-pressed={allOnThis}
                        aria-label={`Switch ${editableClips.length} clips to take #${num}`}
                        onClick={() => {
                          stopVideoPreview(true);
                          const n = swapSounds(editableClips, take.name);
                          playKitSound(take.name, { forcePlay: true });
                          if (n > 0) {
                            say(`Switched ${n} clips to take #${num} · Ctrl+Z to undo`, 1800);
                          }
                        }}
                      >
                        #{num}
                      </Button>
                    </Tip>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <EmptyCard title="No clip selected" className="mx-3">
          Click a clip on an audio track to change its volume, fades and duration.
        </EmptyCard>
      )}
      {showLibrary && <Library side={false} />}
    </div>
  );
}
