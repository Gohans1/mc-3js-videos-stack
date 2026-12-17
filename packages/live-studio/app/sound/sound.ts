import { MAX_FILM_SECONDS } from "../../src/contract-keys";
import { equalJson } from "../../src/merge-edits.mjs";
import { narrationLines, voiceDuckSpans } from "../../src/narration.ts";
import type { KitCategoryId } from "../../src/sound-kit-classify.d.mts";
import { mapVoice } from "../../src/timing-data.mjs";
import { clockForTimeline } from "../../src/timing-state.mjs";
import { lightEdit } from "../activity/activity";
import { changedRows, itemKey } from "../activity/timeline-activity";
import { bootData } from "../core/boot";
import { DURATION, SHOTS_OUT as SHOTS } from "../core/filmMeta";
import { getFile, postJson } from "../core/net";
import { transitionSelection } from "../core/selection";
import { S } from "../core/state";
import { get, say, set } from "../core/store";
import { AUDIO_TIME_DIGITS, AUDIO_TIME_STEP, FPS, r3, roundAudioTime, stamp } from "../core/time";
import { createTimedDoc } from "../core/timed-doc";
import { lanePick } from "../options/options";
import { filmFeatures } from "../picture/frame";
import { pauseForAudition } from "../playback/transport";
import {
  type BatchAudioClipInput,
  type BatchSpeedMode,
  planBatchAudioRetime,
} from "../timeline/speed-batch";
import { marks, refreshVoiceTimes, scheduleTimelineDraw } from "../timeline/timeline";
import { createAuditionController } from "./audition-controller";
import { type BeatMarkers, beatMarks, reverseBeats } from "./beat-marks";
import { type GainClip } from "./gain";
import type { Role } from "./hit";
import type { ReverbSpec, ShotSpace } from "./ir";
import { computeJCutStart, computeLCutEnd, DEFAULT_JL_CUT_SEC } from "./jlcut";
import { compareVariants } from "./library-view";
import { measureFinal } from "./meter";
import { forgetSounds, rememberFailedAudioRead, replan, setLive } from "./mixer";
import {
  type AudioProcessing,
  projectedRetimedLength,
  retime,
  retimedLength,
  sourceRoom,
  trimSource,
} from "./retime";
import { prepareSceneTargets, sceneCameraPoseAt, sceneTargetAt } from "./scene-spatial";
import { type ClipRef, type SoundRevealRequest } from "./slice";
import type { SpatialSpec } from "./spatial";
import {
  addRoleTrack,
  firstCustomTrackIndex,
  fits,
  freeTrack,
  inferClipTrackRole,
  inferTrackRole,
  missingSoundNames,
  moveTrack,
  normalize,
  organizeTracks,
  placeShift,
  refs,
  same,
  tidy,
  type Track,
  trackGapBefore,
  trackOf,
  type TrackRole,
} from "./tracks";

export interface Bed extends GainClip, AudioProcessing, BeatMarkers {
  id?: string;
  name: string;
  from: number;
  to: number;
  fadeIn?: number;
  fadeOut?: number;
  start?: number;
  duck?: number;
  muted?: boolean;
  pan?: number;
  track?: string;
  try?: string[];
  reverb?: ReverbSpec;
  spatial?: SpatialSpec;
  [k: string]: unknown;
}
export interface OneShot extends GainClip, AudioProcessing, BeatMarkers {
  id?: string;
  at: number;
  name: string;
  start?: number;
  length?: number;
  fadeIn?: number;
  fadeOut?: number;
  muted?: boolean;
  pan?: number;
  track?: string;
  try?: string[];
  reverb?: ReverbSpec;
  spatial?: SpatialSpec;
  [k: string]: unknown;
}
export const audioItemId = (list: ClipRef["list"], item: Bed | OneShot) =>
  typeof item.id === "string" ? `${list}:${item.id}` : undefined;

export interface Lanes {
  beds: Bed[];
  sfx: OneShot[];
  tracks: Track[];
  narration?: string;
  reverb?: ReverbSpec;
  spaces?: ShotSpace[];
  [k: string]: unknown;
}
export interface LibraryItem {
  name: string;
  seconds: number;
  title?: string;
  license?: string;
  url?: string;
  for?: string;
  kind?: "bgm" | "sfx" | "mc";
  role?: Role;
  origin?: "real" | "synth" | "unknown";
  category?: string;
  source?: string;
  audioAssetKind?: "voice" | "sfx" | "bgm";
  importedAt?: number;
  family?: string;
  variant?: number;
  contentId?: boolean;
}
export interface Peaks {
  step: number;
  peaks: number[];
}

export let lanes: Lanes | null = null;
export let library: LibraryItem[] = [];
let libraryByName = new Map<string, LibraryItem>();
let libraryByFamily: Map<string, LibraryItem[]> | null = null;
const sortedFamilies = new Set<string>();
let clipUseCounts = new Map<string, number>();
const libraryDurationsProxy: Record<string, number> = new Proxy(
  {},
  {
    get: (_target, prop) =>
      typeof prop === "string" ? libraryByName.get(prop)?.seconds : undefined,
    has: (_target, prop) => typeof prop === "string" && libraryByName.has(prop),
  },
);

type FullLibraryState =
  | { status: "partial" }
  | { status: "loading"; request: number; promise: Promise<void> }
  | { status: "ready"; request: number };

let fullLibraryState: FullLibraryState = { status: "partial" };
let soundReadSequence = 0;
let latestLaneRead = 0;
let latestUsedLibraryRead = 0;
const getFullLibraryState = (): FullLibraryState => fullLibraryState;

const rebuildLibraryIndex = () => {
  const byName = new Map<string, LibraryItem>();
  for (let i = 0; i < library.length; i++) {
    const x = library[i]!;
    byName.set(x.name, x);
  }
  libraryByName = byName;
  libraryByFamily = null;
  sortedFamilies.clear();
};

const ensureFamilyIndex = (): Map<string, LibraryItem[]> => {
  if (libraryByFamily) return libraryByFamily;
  const fam = new Map<string, LibraryItem[]>();
  for (let i = 0; i < library.length; i++) {
    const x = library[i]!;
    if (!x.family) continue;
    let list = fam.get(x.family);
    if (list) list.push(x);
    else {
      list = [x];
      fam.set(x.family, list);
    }
  }
  libraryByFamily = fam;
  return fam;
};

const rebuildClipUseCounts = () => {
  const counts = new Map<string, number>();
  if (lanes) {
    for (const b of lanes.beds) counts.set(b.name, (counts.get(b.name) ?? 0) + 1);
    for (const s of lanes.sfx) counts.set(s.name, (counts.get(s.name) ?? 0) + 1);
  }
  clipUseCounts = counts;
};

export const itemOf = (name: string): LibraryItem | undefined =>
  libraryByName.get(name) ?? library.find((x) => x.name === name);

export const registerAudioItems = (items: readonly LibraryItem[]) => {
  if (!items.length) return;
  const incoming = new Map<string, LibraryItem>();
  for (const item of items) incoming.set(item.name, item);
  let changed = false;
  const next = library.map((cur) => {
    const upd = incoming.get(cur.name);
    if (!upd) return cur;
    incoming.delete(cur.name);
    if (
      cur.source !== upd.source ||
      cur.title !== upd.title ||
      cur.category !== upd.category ||
      cur.audioAssetKind !== upd.audioAssetKind ||
      cur.seconds !== upd.seconds
    ) {
      changed = true;
      return upd;
    }
    return cur;
  });
  if (incoming.size) {
    changed = true;
    next.push(...incoming.values());
  }
  if (!changed) return;
  library = next;
  rebuildLibraryIndex();
  set({ soundRev: get().soundRev + 1 });
};

export const refreshAudioAssetLibrary = async () => {
  try {
    const r = await getFile("/api/audio-assets", "interactive");
    if (r.ok) registerAudioItems(((await r.json()) as { library: LibraryItem[] }).library);
  } catch (error) {
    console.warn("Couldn't refresh imported audio:", error);
  }
};

export const familyItemsOf = (name: string): readonly LibraryItem[] => {
  const it = itemOf(name);
  if (!it) return [];
  if (!it.family) return [it];
  const fam = ensureFamilyIndex();
  const list = fam.get(it.family);
  if (!list) return [it];
  if (list.length > 1 && !sortedFamilies.has(it.family)) {
    list.sort(compareVariants);
    sortedFamilies.add(it.family);
  }
  return list;
};

let lastNarrationSig: string | null = null;
let previewDepth = 0;

const narrationSignature = (src: Lanes | null): string => {
  const nar = src?.narration;
  if (!nar || !src) return "";
  let sig = `${nar}|${seconds(nar)}|${S.timesRev}|${S.voiceBase.length}`;
  for (let i = 0; i < src.sfx.length; i++) {
    const c = src.sfx[i];
    if (c.name !== nar) continue;
    sig += `;${c.at},${c.start ?? ""},${c.length ?? ""},${c.rate ?? ""},${c.reverse ? 1 : 0},${c.track ?? ""},${c.muted ? 1 : 0}`;
  }
  return sig;
};

const changed = (_previous?: unknown, isPreview = false) => {
  const previous = lanes;
  lanes = doc.data;
  rebuildClipUseCounts();
  if (peaks.size > MAX_PEAKS_CACHE) evictPeaksCache();
  const selected = get().clips;
  const clips = selected.flatMap((ref) => {
    const list = lanes?.[ref.list];
    if (!list) return [];
    const id = previous?.[ref.list][ref.i]?.id;
    if (list[ref.i] && (!id || list[ref.i].id === id)) return [ref];
    const i = id ? list.findIndex((item) => item.id === id) : -1;
    return i < 0 ? [] : [{ ...ref, i }];
  });
  const clip = clips.length === 1 ? clips[0] : null;
  const ids = new Set(lanes?.tracks?.map((t) => t.id)),
    solo = get().solo.filter((t) => ids.has(t));
  set({
    soundRev: get().soundRev + 1,
    voiceClips: !!lanes?.narration,
    ...(clip !== get().clip ||
    clips.length !== selected.length ||
    clips.some((ref, i) => ref !== selected[i])
      ? { clips, clip }
      : {}),
    ...(solo.length !== get().solo.length && { solo }),
  });
  const nextNarrationSig = narrationSignature(doc.source);
  if (nextNarrationSig !== lastNarrationSig) {
    lastNarrationSig = nextNarrationSig;
    const previousVoice = S.voiceOut;
    refreshVoiceTimes(false);
    if (!equalJson(previousVoice, S.voiceOut)) {
      marks.voiceLoaded();
      S.overlayDirty = true;
      S.timelineDirty = true;
      scheduleTimelineDraw(["lanes", "detail"]);
    } else {
      S.voiceOut = previousVoice;
      scheduleTimelineDraw(["lanes"]);
    }
  } else {
    scheduleTimelineDraw(["lanes"]);
  }
  replan();
  if (!isPreview && previewDepth === 0) measureFinal();
};
const roleForEntry = (l: Lanes, ref: ClipRef): TrackRole => {
  const c = l[ref.list][ref.i];
  if (!c) return "custom";
  const dur =
    ref.list === "beds" ? Math.max(0, (c as Bed).to - (c as Bed).from) : clipLength(c as OneShot);
  return inferClipTrackRole(c, ref.list, itemOf(c.name), l.narration, dur);
};

export const clipTrackRole = (ref: ClipRef, l = lanes): TrackRole =>
  l ? roleForEntry(l, ref) : "custom";

export const trackRoleOf = (t: Track): TrackRole =>
  lanes ? inferTrackRole(lanes, t, (r) => roleForEntry(lanes!, r)) : (t.role ?? "custom");

export const customTrackSplitIndex = (): number =>
  lanes ? firstCustomTrackIndex(lanes, (r) => roleForEntry(lanes!, r)) : -1;

const projectId = bootData()?.projectId;
const doc = createTimedDoc<Lanes>(
  "sound",
  {
    label: "audio",
    recoveryKey: projectId ? `studio:audio-draft:${projectId}` : "studio.draft:sound",
    changed,
    tidy: (l) => {
      const roleOf = (r: ClipRef) => roleForEntry(l, r);
      normalize(l, (r) => spanIn(l, r), roleOf);
      tidy(l, true, roleOf);
    },
    received: (before, after) => {
      if (!get().aiActivity) return;
      const tracks = changedRows(before.tracks, after.tracks, (track) => track.id).map(
        (i) => `track:sound:${after.tracks[i].id}`,
      );
      const ranges: [number, number][] = [];
      for (const list of ["beds", "sfx"] as const) {
        for (const i of changedRows<Bed | OneShot>(
          before[list],
          after[list],
          (item) =>
            audioItemId(list, item) ??
            JSON.stringify([item.track, item.name, item.from ?? item.at]),
        ).slice(0, 20)) {
          const clip = clipOf({ list, i });
          if (!clip) continue;
          if (clip.track !== undefined) tracks.push(`track:sound:${clip.track}`);
          const id = audioItemId(list, clip);
          if (id) tracks.push(itemKey("sound", id));
          ranges.push(span({ list, i }));
        }
      }
      lightEdit("sound", tracks, ranges);
    },
    saved: (soundSaved) => set({ soundSaved }),
    replaced: (was) => {
      if (
        (get().clips.length || get().clip !== null) &&
        (!was ||
          !lanes ||
          was.beds.length !== lanes.beds.length ||
          was.sfx.length !== lanes.sfx.length)
      )
        setClips([]);
    },
  },
  () => libraryDurationsProxy,
);
export const clockOf = (c: { name: string; from?: number }) =>
  clockForTimeline(
    c.name === lanes?.narration ? "voice" : typeof c.from === "number" ? "audio" : "sfx",
  );
const audioSaveEnd = (c: { name: string; from?: number }) =>
  Math.floor(clockOf(c).outputAt(MAX_FILM_SECONDS, "before") * 1000) / 1000;
export const seconds = (name: string) => itemOf(name)?.seconds ?? 1;
const LONG = 10;
export const kindOf = (x: LibraryItem): "bgm" | "sfx" | "mc" =>
  x.name === lanes?.narration ? "sfx" : (x.kind ?? (x.seconds >= LONG ? "bgm" : "sfx"));

export const spanIn = (l: Lanes, c: ClipRef): [number, number] => {
  if (c.list === "beds") {
    const b = l.beds[c.i];
    return [b.from, b.to];
  }
  const s = l.sfx[c.i];
  return [s.at, s.at + clipLength(s)];
};
export const span = (c: ClipRef): [number, number] =>
  lanes?.[c.list][c.i] ? spanIn(lanes, c) : [0, 0];
export const clipMoveLimits = (l: Lanes, clips: readonly ClipRef[]): [number, number] => {
  let lo = -Infinity,
    hi = Infinity;
  for (const ref of clips) {
    const [from, to] = spanIn(l, ref);
    const last = audioSaveEnd(l[ref.list][ref.i]);
    lo = Math.max(lo, -from);
    hi = Math.min(hi, Math.max(0, last - (ref.list === "beds" ? to : from)));
  }
  return [lo, hi];
};
export const clipLength = (
  c:
    | Pick<Bed, "name" | "start" | "rate" | "from" | "to">
    | Pick<OneShot, "name" | "start" | "rate" | "length">,
): number =>
  "from" in c
    ? c.to - c.from
    : (c.length ?? Math.max(0.05, (seconds(c.name) - (c.start ?? 0)) / (c.rate ?? 1)));
let endRevision = -1;
let audioEnd = 0;
export const studioPlaybackEnd = () => {
  const revision = get().soundRev;
  if (revision !== endRevision) {
    endRevision = revision;
    audioEnd = 0;
    for (const bed of lanes?.beds ?? []) audioEnd = Math.max(audioEnd, bed.to);
    for (const clip of lanes?.sfx ?? []) audioEnd = Math.max(audioEnd, clip.at + clipLength(clip));
  }
  return Math.max(DURATION, audioEnd);
};
export const maxClipLength = (c: Bed | OneShot): number =>
  typeof c.from === "number"
    ? Infinity
    : sourceRoom(c, clipLength(c), seconds(c.name), (c as OneShot).at, clockOf(c))[1] -
      (c as OneShot).at;
export const clipOf = (c: ClipRef | null) =>
  c && lanes ? ((c.list === "beds" ? lanes.beds[c.i] : lanes.sfx[c.i]) ?? null) : null;
export const audioName = (name: string) => {
  const item = itemOf(name);
  return (item?.audioAssetKind && item.title) || name;
};
export const isVoiceAssetName = (name: string) =>
  name === lanes?.narration || itemOf(name)?.audioAssetKind === "voice";
export const isVoiceClip = (ref: ClipRef) => {
  const clip = clipOf(ref);
  if (!lanes || !clip) return false;
  const track = trackOf(lanes, ref);
  return (
    !!clip.dialogue || isVoiceAssetName(clip.name) || (!!track && trackRoleOf(track) === "voice")
  );
};
export const clipTitle = (c: ClipRef) => {
  const x = clipOf(c)!;
  return `${audioName(x.name)} ${stamp(span(c)[0])}`;
};

const anyItemChanged = (prev: readonly LibraryItem[], next: readonly LibraryItem[]) => {
  if (!prev.length) return false;
  const byName = new Map(next.map((x) => [x.name, x]));
  return prev.some((a) => {
    const b = byName.get(a.name);
    return (
      !b ||
      a.seconds !== b.seconds ||
      a.title !== b.title ||
      a.kind !== b.kind ||
      a.source !== b.source ||
      a.origin !== b.origin ||
      a.category !== b.category ||
      a.audioAssetKind !== b.audioAssetKind ||
      a.family !== b.family ||
      a.variant !== b.variant ||
      a.contentId !== b.contentId
    );
  });
};

const acceptSoundLibrary = (items: LibraryItem[] | undefined, full: boolean, request: number) => {
  if (!Array.isArray(items)) return false;
  if (full) {
    if (fullLibraryState.status === "ready" && request < fullLibraryState.request) return false;
    fullLibraryState = { status: "ready", request };
  } else {
    if (fullLibraryState.status === "ready" || request < latestUsedLibraryRead) return false;
    latestUsedLibraryRead = request;
  }
  if (library.length && anyItemChanged(library, items)) forgetSounds();
  library = items;
  rebuildLibraryIndex();
  return true;
};

const collectUsedDurations = (): Map<string, number | undefined> => {
  const used = new Map<string, number | undefined>();
  const record = (name?: string) => {
    if (name && !used.has(name)) used.set(name, libraryByName.get(name)?.seconds);
  };
  for (const source of [lanes, doc.source]) {
    if (!source) continue;
    record(source.narration);
    for (const b of source.beds) record(b.name);
    for (const s of source.sfx) record(s.name);
  }
  return used;
};

export const ensureSoundLibrary = (): Promise<void> => {
  if (fullLibraryState.status === "ready") {
    return Promise.resolve();
  }
  if (fullLibraryState.status === "loading") {
    return fullLibraryState.promise;
  }
  const request = ++soundReadSequence;
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  fullLibraryState = { status: "loading", request, promise };
  void (async () => {
    try {
      const r = await getFile("/api/sound?library=1");
      if (!r.ok) return;
      const got: { library?: LibraryItem[] } = await r.json();
      const prevUsedDurations = collectUsedDurations();
      if (!acceptSoundLibrary(got.library, true, request)) return;
      let usedDurationChanged = false;
      for (const [name, oldSec] of prevUsedDurations) {
        if (libraryByName.get(name)?.seconds !== oldSec) {
          usedDurationChanged = true;
          break;
        }
      }
      if (usedDurationChanged && doc.source) doc.refresh();
      else set({ soundRev: get().soundRev + 1 });
    } catch (e: unknown) {
      say(e instanceof Error ? e.message : String(e));
    } finally {
      const current = getFullLibraryState();
      if (current.status === "loading" && current.request === request) {
        fullLibraryState = { status: "partial" };
      }
      resolve();
    }
  })();
  return promise;
};

export const loadSound = async (opts?: {
  lanesOnly?: boolean;
  usedOnly?: boolean;
  initial?: boolean;
}) => {
  marks.voice = (lines) =>
    mapVoice(
      narrationLines(lines, doc.source, seconds(lanes?.narration ?? "")),
      clockForTimeline("voice"),
    );
  if (opts?.initial && !filmFeatures().sound) {
    set({ sound: false });
    return;
  }
  const query =
    opts?.lanesOnly && library.length > 0
      ? "?lanes=1"
      : opts?.usedOnly && fullLibraryState.status !== "ready"
        ? "?used=1"
        : "";
  type SoundPayload = { data?: Lanes; library?: LibraryItem[]; live?: boolean };
  let got: { request: number; payload: SoundPayload | null } | undefined;
  let libraryChanged = false;
  const read = (query: string) =>
    doc.load(query, () => {
      const request = ++soundReadSequence;
      return (raw, freshness) => {
        if (freshness === "missing") {
          got = { request, payload: null };
          latestLaneRead = request;
          return;
        }
        const payload = raw as SoundPayload;
        if (freshness === "current") {
          got = { request, payload };
          latestLaneRead = request;
        }
        if (acceptSoundLibrary(payload.library, query === "", request)) libraryChanged = true;
      };
    });
  await read(query);
  const latestLanes = got?.payload?.data ?? lanes;
  if (
    got?.payload &&
    got.request === latestLaneRead &&
    query === "?lanes=1" &&
    fullLibraryState.status !== "ready" &&
    missingSoundNames(latestLanes, (name) => libraryByName.has(name)).length > 0
  ) {
    await read("?used=1");
  }
  if (got?.request !== latestLaneRead) {
    if (libraryChanged) doc.refresh();
    return;
  }
  if (!got.payload) {
    set({ sound: false });
    return;
  }
  const live = Boolean(got.payload.live);
  set({ sound: true, liveLanes: live });
  setLive(live, {
    lanes: () => lanes,
    library: () => library,
    durationOf: (name) => itemOf(name)?.seconds,
    span,
    voice: () =>
      mapVoice(
        voiceDuckSpans(S.voiceBase, doc.source, seconds, isVoiceAssetName),
        clockForTimeline("voice"),
      ),
    prepareTargets: prepareSceneTargets,
    camPose: sceneCameraPoseAt,
    targetPos: sceneTargetAt,
  });
  doc.refresh();
};

export const edit = doc.edit,
  editSource = doc.editSource,
  sourceLanes = () => doc.source,
  snapshot = doc.snapshot;

export const preview: typeof doc.preview = (change, inputClock) => {
  previewDepth++;
  try {
    doc.preview(change, inputClock);
  } finally {
    previewDepth--;
  }
};

export const previewFrom: typeof doc.previewFrom = (snap, change) => {
  previewDepth++;
  try {
    doc.previewFrom(snap, change);
  } finally {
    previewDepth--;
  }
};

export const restore: typeof doc.restore = (snap) => {
  previewDepth++;
  try {
    doc.restore(snap);
  } finally {
    previewDepth--;
  }
};

export const setClips = (cs: ClipRef[]) => {
  const prev = get();
  const clearedOther =
    cs.length > 0 &&
    (prev.camKey !== null ||
      prev.camPicks.length > 0 ||
      prev.shotPick !== null ||
      prev.shotPicks.length > 0 ||
      prev.freezePick !== null ||
      prev.layerPicks.length > 0 ||
      prev.keyPicks.length > 0 ||
      prev.textPicks.length > 0);
  const clearedText = cs.length > 0 && prev.textPicks.length > 0;
  set(transitionSelection({ kind: "clips", clips: cs }, prev.side));
  if (clearedText) S.overlayDirty = true;
  scheduleTimelineDraw(clearedOther ? "all" : ["lanes"]);
};
export const setClip = (c: ClipRef | null) => setClips(c ? [c] : []);
export const setSolo = (id: string, on: boolean) => {
  const solo = get().solo.filter((t) => t !== id);
  set({ solo: on ? [...solo, id] : solo });
  scheduleTimelineDraw(["lanes"]);
  replan();
};
export const picked = (c: ClipRef) => get().clips.some((p) => same(p, c));
export const locked = (c: ClipRef) => !!(lanes && trackOf(lanes, c)?.lock);
export const allClips = (l = lanes): ClipRef[] => (l ? refs(l) : []);
export const audibleName = (c: Bed | OneShot) => {
  const picked = c.try?.length ? lanePick(c.name)?.set : null;
  return picked === "off" ? null : picked && [c.name, ...c.try!].includes(picked) ? picked : c.name;
};
export const clipBeats = (ref: ClipRef) => {
  const c = clipOf(ref);
  return c && (c.beatSource ?? c.name) === audibleName(c) ? beatMarks(c, clipLength(c)) : [];
};
export const beatTimes = (skip: ClipRef[] = []) =>
  allClips().flatMap((r) =>
    skip.some((s) => same(s, r)) ? [] : clipBeats(r).map((t) => span(r)[0] + t),
  );
export const useCountOfNames = (names: readonly string[]): number => {
  let n = 0;
  for (const name of names) n += clipUseCounts.get(name) ?? 0;
  return n;
};
export const usesOf = (name: string) => allClips().filter((c) => clipOf(c)?.name === name);
export const usesOfNames = (names: readonly string[]) => {
  if (names.length <= 1) return names.length === 1 ? usesOf(names[0]) : [];
  const set = new Set(names);
  return allClips().filter((c) => {
    const n = clipOf(c)?.name;
    return n !== undefined && set.has(n);
  });
};
export const lightSounds = (names: readonly string[] | null) => {
  const cur = get().soundLit;
  const next = names && names.length ? names : null;
  if (
    cur === next ||
    (cur && next && cur.length === next.length && cur.every((v, i) => v === next[i]))
  )
    return;
  set({ soundLit: next });
  scheduleTimelineDraw(["lanes"]);
};
export const lightSound = (name: string | null) => lightSounds(name ? [name] : null);
export const pickNamesUses = (names: readonly string[], label = names[0] ?? "") => {
  const cs = usesOfNames(names);
  if (!cs.length) {
    say(`${label} isn't on a track yet. Drag it onto one, or click +`);
    return;
  }
  setClips(cs);
  say(
    cs.length > 1 ? `All ${cs.length} clips of ${label} selected` : `The clip of ${label} selected`,
  );
};
export const pickUses = (name: string) => pickNamesUses([name], name);
export const pickAt = (t: number) => {
  if (!lanes) return;
  const all = (["beds", "sfx"] as const).flatMap((list) =>
    lanes![list].map((_, i) => ({ list, i })),
  );
  if (!all.length) return;
  const here = all.filter((c) => {
    const [a, b] = span(c);
    return a <= t && t <= b;
  });
  const now = get().clip,
    k = here.findIndex((c) => c.list === now?.list && c.i === now.i);
  const dist = (c: ClipRef) => {
    const [a, b] = span(c);
    return Math.min(Math.abs(a - t), Math.abs(b - t));
  };
  setClip(
    here.length ? here[(k + 1) % here.length] : all.reduce((p, q) => (dist(q) < dist(p) ? q : p)),
  );
};
const onto = (l: Lanes, s: number, e: number, role: TrackRole, want?: string) => {
  const roleOf = (r: ClipRef) => roleForEntry(l, r);
  const spanOf = (r: ClipRef) => spanIn(l, r);
  const target = l.tracks.find((t) => t.id === want);
  if (want === "new") return addDraftAudioTrack(l, role, l.tracks.length).id;
  if (target && !target.lock && fits(l, target.id, [s, e], spanOf)) return target.id;
  if (!target) {
    const match = l.tracks.find(
      (t) => inferTrackRole(l, t, roleOf) === role && !t.lock && fits(l, t.id, [s, e], spanOf),
    );
    if (match) return match.id;
    return addDraftAudioTrack(l, role).id;
  }
  const targetRole = role === "voice" ? role : inferTrackRole(l, target, roleOf);
  return addDraftAudioTrack(l, targetRole, l.tracks.indexOf(target) + 1).id;
};

export const newAudioClipId = () => crypto.getRandomValues(new Uint32Array(3)).join("-");
export const newAudioTrackId = () => `track-${newAudioClipId()}`;
export const addDraftAudioTrack = (
  l: Lanes,
  role: TrackRole,
  at?: number,
  id = newAudioTrackId(),
) => addRoleTrack(l, role, at, (r) => roleForEntry(l, r), id);

type AudioItemOptions = {
  kind?: NonNullable<LibraryItem["audioAssetKind"]>;
  track?: string;
};

const insertAudioItems = (
  items: readonly LibraryItem[],
  at: number,
  { kind, track }: AudioItemOptions,
  legacyList?: ClipRef["list"],
) => {
  if (!lanes || !items.length) return;
  const ids = new Set<string>();
  edit((l) => {
    let position = roundAudioTime(Math.max(0, at));
    let target = track;
    for (const item of items) {
      const { name, seconds: duration } = item;
      const category = item.audioAssetKind ?? kind;
      const list = legacyList ?? ((category ?? kindOf(item)) === "bgm" ? "beds" : "sfx");
      const length = r3(legacyList === "beds" ? Math.min(duration, 30) : duration);
      if (!Number.isFinite(length) || length <= 0) continue;
      const end = roundAudioTime(position + length);
      const last = audioSaveEnd(list === "beds" ? { name, from: position } : { name });
      if ((list === "beds" ? end : position) > last) continue;
      const role =
        category === "voice"
          ? "voice"
          : inferClipTrackRole({ name }, list, item, l.narration, length);
      const id = newAudioClipId();
      const preferred = l.tracks.find((row) => row.id === target);
      const onVoiceTrack =
        preferred && inferTrackRole(l, preferred, (r) => roleForEntry(l, r)) === "voice";
      const trackId = onto(
        l,
        position,
        end,
        role,
        role === "voice" && preferred && !onVoiceTrack ? undefined : target,
      );
      const entry = { id, name, gain: 0, track: trackId };
      if (list === "beds") {
        const fade = legacyList ? 0.5 : Math.min(0.5, length / 2);
        l.beds.push({ ...entry, from: position, to: end, fadeIn: fade, fadeOut: fade });
      } else {
        const i = l.sfx.findIndex((s) => s.at > position);
        l.sfx.splice(i < 0 ? l.sfx.length : i, 0, { ...entry, at: position });
      }
      ids.add(id);
      target = trackId;
      position = end;
    }
  });
  if (!lanes || !ids.size) return;
  setClips(refs(lanes).filter((ref) => ids.has(lanes![ref.list][ref.i].id ?? "")));
  say(`${ids.size > 1 ? `${ids.size} clips` : audioName(items[0].name)} added at ${stamp(at)}`);
};

export const addAudioItems = (
  items: readonly LibraryItem[],
  at: number,
  options: AudioItemOptions = {},
) => {
  registerAudioItems(items);
  insertAudioItems(items, at, options);
};

export const addClip = (name: string, at: number, list?: "beds" | "sfx", track?: string) => {
  const item = itemOf(name);
  const kind = list ?? (item && kindOf(item) === "bgm" ? "beds" : "sfx");
  insertAudioItems([item ?? { name, seconds: seconds(name) }], at, { track }, kind);
};
export interface NewShot {
  name: string;
  at: number;
  gain: number;
  start?: number;
  length?: number;
  fadeOut?: number;
}
export const addShots = (shots: NewShot[]) => {
  const made: OneShot[] = [];
  edit((l) => {
    for (const x of shots) {
      const at = r3(x.at),
        len = clipLength(x);
      const o: OneShot = {
        at,
        name: x.name,
        gain: x.gain,
        ...(x.start && { start: r3(x.start) }),
        ...(x.length && { length: r3(x.length) }),
        ...(x.fadeOut && { fadeOut: x.fadeOut }),
      };
      const role = inferClipTrackRole(o, "sfx", itemOf(x.name), l.narration, len);
      o.track = onto(l, at, at + len, role);
      const i = l.sfx.findIndex((s) => s.at > at);
      l.sfx.splice(i < 0 ? l.sfx.length : i, 0, o);
      made.push(o);
    }
  });
  setClips(
    made.map((x) => ({ list: "sfx" as const, i: lanes!.sfx.indexOf(x) })).filter((r) => r.i >= 0),
  );
};
export type CopiedClip = { list: ClipRef["list"]; x: Bed | OneShot };
export const pasteClips = (items: CopiedClip[], d: number) => {
  if (!lanes || !items.length) return;
  const outside = items.some(({ x, list }) => {
    if (list !== "beds")
      return roundAudioTime(Math.max(0, (x as OneShot).at + d)) > audioSaveEnd(x);
    const bed = x as Bed;
    const from = roundAudioTime(Math.max(0, bed.from + d));
    return from + (bed.to - bed.from) > audioSaveEnd(bed);
  });
  if (outside) {
    say("Move the playhead earlier to paste these clips within the audio timeline's save limit");
    return;
  }
  const made: { list: ClipRef["list"]; x: Bed | OneShot }[] = [];
  edit((l) => {
    const roleOf = (r: ClipRef) => roleForEntry(l, r);
    for (const { list, x } of items) {
      const c = structuredClone(x);
      c.id = newAudioClipId();
      if (list === "beds") {
        const b = c as Bed,
          len = b.to - b.from;
        b.from = roundAudioTime(Math.max(0, b.from + d));
        b.to = b.from + len;
        const role = inferClipTrackRole(b, list, itemOf(b.name), l.narration, len);
        b.track = freeTrack(
          l,
          list,
          [b.from, b.to],
          (r) => spanIn(l, r),
          b.track ?? "",
          role,
          roleOf,
          newAudioTrackId(),
        );
        l.beds.push(b);
      } else {
        const o = c as OneShot,
          len = clipLength(o);
        o.at = roundAudioTime(Math.max(0, o.at + d));
        const role = inferClipTrackRole(o, list, itemOf(o.name), l.narration, len);
        o.track = freeTrack(
          l,
          list,
          [o.at, o.at + len],
          (r) => spanIn(l, r),
          o.track ?? "",
          role,
          roleOf,
          newAudioTrackId(),
        );
        const i = l.sfx.findIndex((s) => s.at > o.at);
        l.sfx.splice(i < 0 ? l.sfx.length : i, 0, o);
      }
      made.push({ list, x: c });
    }
  });
  setClips(
    made
      .map(({ list, x }) => ({
        list,
        i: lanes![list].findIndex((clip) => clip.id === x.id),
      }))
      .filter((r) => r.i >= 0),
  );
  say(`${made.length > 1 ? `${made.length} clips` : made[0].x.name} pasted at ${stamp(S.t)}`);
};
export const removeClips = (cs: ClipRef[]) => {
  const gone = cs.filter((c) => clipOf(c) && !locked(c));
  if (!gone.length) {
    if (cs.length) say("This track is locked. Unlock it in the track header to delete");
    return;
  }
  const first = clipOf(gone[0])!.name;
  edit((l) => {
    for (const c of [...gone].sort((a, b) => b.i - a.i))
      (c.list === "beds" ? l.beds : l.sfx).splice(c.i, 1);
  });
  setClips([]);
  say(`${gone.length > 1 ? `${gone.length} clips` : first} deleted. Ctrl+Z to undo`);
};
export const removeClip = (c: ClipRef) => removeClips([c]);
export const isClipMuted = (c: ClipRef): boolean => Boolean(clipOf(c)?.muted);
export const allClipsMuted = (cs: readonly ClipRef[]): boolean => {
  const ok = cs.filter((c) => clipOf(c) && !locked(c));
  return ok.length > 0 && ok.every((c) => Boolean(clipOf(c)?.muted));
};
export const toggleMuteClips = (cs: readonly ClipRef[]) => {
  const ok = cs.filter((c) => clipOf(c) && !locked(c));
  if (!ok.length) {
    if (cs.length) say("This track is locked. Unlock it in the track header to edit");
    return;
  }
  const nextMuted = !ok.every((c) => Boolean(clipOf(c)?.muted));
  const first = clipOf(ok[0])!.name;
  edit((l) => {
    for (const c of ok) {
      const row = l[c.list][c.i];
      if (nextMuted) row.muted = true;
      else delete row.muted;
    }
  });
  say(
    `${nextMuted ? "Disabled" : "Enabled"} ${ok.length > 1 ? `${ok.length} clips` : first}. Ctrl+Z to undo`,
  );
};
let revealSeq = 0;
export const revealSoundInAudio = (
  cs: readonly ClipRef[],
  target: SoundRevealRequest["target"] = "auto",
) => {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const c of cs) {
    const row = clipOf(c);
    if (!row) continue;
    const name = target === "voice" ? row.name : (audibleName(row) ?? row.name);
    if (seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  if (!names.length) return;
  const seq = ++revealSeq;
  set((s) => ({
    lib: "sound",
    side:
      s.side === "sound" || s.side === "voiceChanger" || s.side === "audioSpeed" ? s.side : "sound",
    soundReveal: { names, target, seq },
  }));
};
export const browseKitCategory = (category: KitCategoryId) => {
  const seq = ++revealSeq;
  set((s) => ({
    lib: "sound",
    side:
      s.side === "sound" || s.side === "voiceChanger" || s.side === "audioSpeed" ? s.side : "sound",
    soundReveal: { names: [], target: "kit", category, seq },
  }));
};
export const clearSoundReveal = (seq: number) =>
  set((s) => (s.soundReveal?.seq === seq ? { soundReveal: null } : s));
export const moveToTrack = (c: ClipRef, id: string) => {
  if (locked(c) || lanes?.tracks.find((t) => t.id === id)?.lock) {
    say("This track is locked. Unlock it in the track header to edit");
    return;
  }
  if (id !== "new" && lanes && !fits(lanes, id, span(c), span, [c])) {
    say("This clip does not fit here. Choose a track with space or drag it to a gap");
    return;
  }
  edit((l) => {
    l[c.list][c.i].track =
      id === "new" ? addDraftAudioTrack(l, roleForEntry(l, c), l.tracks.length).id : id;
  });
};
export const setTrack = (id: string, change: Partial<Track>) =>
  edit((l) => {
    const t = l.tracks.find((t) => t.id === id);
    if (t) Object.assign(t, change);
  });
export const addVoiceTrack = () => edit((l) => addDraftAudioTrack(l, "voice"));
export const moveAudioTrack = (id: string, direction: -1 | 1) =>
  edit((l) => moveTrack(l, id, direction));
export const removableAudioTracks = (roles?: ReadonlyMap<string, TrackRole>) => {
  const tracks = lanes?.tracks ?? [];
  const occupied = new Set(lanes?.beds.map((clip) => clip.track));
  for (const clip of lanes?.sfx ?? []) occupied.add(clip.track);
  const voiceTracks = new Set(
    tracks.filter((t) => (roles?.get(t.id) ?? trackRoleOf(t)) === "voice").map((t) => t.id),
  );
  const removable = tracks.filter(
    (t) =>
      !t.lock &&
      !occupied.has(t.id) &&
      (voiceTracks.has(t.id) ? voiceTracks.size > 1 : t.keepEmpty === true),
  );
  return new Set(removable.map((t) => t.id));
};
export const removeAudioTrack = (id: string) => {
  if (removableAudioTracks().has(id)) edit((l) => (l.tracks = l.tracks.filter((t) => t.id !== id)));
};
export const organizeAudioTracks = () => {
  if (!lanes) return;
  let changedAny = false;
  edit((l) => {
    changedAny = organizeTracks(l, span, (r) => roleForEntry(l, r));
  });
  say(
    changedAny
      ? "Organized audio tracks by category. Ctrl+Z to undo"
      : "Audio tracks are already organized",
  );
};
export const moveTo = (c: ClipRef, at: number) => {
  if (!lanes || locked(c)) return;
  const [from] = span(c),
    shift = placeShift(lanes, [c], span, at - from, clipMoveLimits(lanes, [c]));
  if (shift === null) return;
  edit((l) => {
    if (c.list === "beds") {
      const b = l.beds[c.i];
      b.from += shift;
      b.to += shift;
    } else l.sfx[c.i].at += shift;
  });
};

export const audioClipCrosses = (c: ClipRef, t: number) => {
  const [from, to] = span(c);
  const min = AUDIO_TIME_STEP - 1e-9;
  return !locked(c) && t - from >= min && to - t >= min;
};
const crossing = (cs: ClipRef[], t: number, what: string) => {
  const hit = cs.filter((c) => audioClipCrosses(c, t));
  if (!hit.length)
    say(
      cs.length
        ? `The playhead isn't inside a picked clip on an unlocked track: move it over the clip to ${what}`
        : `Pick a sound clip first, then ${what} it at the playhead`,
    );
  return hit;
};
const checkAudioEditTime = (clips: ClipRef[], t: number) => {
  if (clips.every((c) => t <= audioSaveEnd(clipOf(c)!))) return true;
  say("Move the playhead earlier to edit within the audio timeline's save limit");
  return false;
};
export const cutBefore = (x: Bed | OneShot, list: ClipRef["list"], t: number) => {
  if (t > audioSaveEnd(x)) return;
  const from = list === "beds" ? (x as Bed).from : (x as OneShot).at,
    length = clipLength(x),
    file = seconds(x.name);
  const start = list === "beds" ? t : Math.max(t, sourceRoom(x, length, file, from, clockOf(x))[0]);
  trimSource(x, start - from, length, length, file, list === "beds");
  if (list === "beds") (x as Bed).from = start;
  else {
    (x as OneShot).at = start;
    (x as OneShot).length = from + length - start;
  }
};
export const cutAfter = (x: Bed | OneShot, list: ClipRef["list"], t: number) => {
  if (list === "beds" && t > audioSaveEnd(x)) return;
  const from = list === "beds" ? (x as Bed).from : (x as OneShot).at,
    length = clipLength(x),
    end = Math.min(from + maxClipLength(x), t);
  trimSource(x, 0, end - from, length, seconds(x.name), list === "beds");
  if (list === "beds") (x as Bed).to = end;
  else (x as OneShot).length = end - from;
};

export const setRate = (c: ClipRef, rate: number) => {
  const x = clipOf(c);
  if (!x || !lanes || locked(c)) return;
  const [from, to] = span(c),
    length = retimedLength(x, to - from, rate, from, clockOf(x));
  if (!fits(lanes, x.track ?? "", [from, from + length], span, [c])) {
    say("Move the neighbouring clip or choose a faster speed to make room");
    return;
  }
  edit((l) => {
    const entry = l[c.list][c.i],
      length = retime(entry, to - from, rate);
    if (c.list === "beds") (entry as Bed).to = from + length;
    else (entry as OneShot).length = length;
  });
};

export const setClipsRate = (
  cs: readonly ClipRef[],
  value: number,
  opts: { mode?: BatchSpeedMode; ripple?: boolean } = {},
): { changed: number; skippedLocked: number; blocked?: string } => {
  if (!lanes || !cs.length) return { changed: 0, skippedLocked: 0 };
  const mode = opts.mode ?? "set";
  const ripple = Boolean(opts.ripple);
  const keyOfRef = (r: ClipRef) => `${r.list}:${r.i}`;
  const selectedKeys = new Set(cs.map(keyOfRef));
  const refByKey = new Map<string, ClipRef>();
  const allRefs = refs(lanes);
  const inputs: BatchAudioClipInput[] = [];
  for (const r of allRefs) {
    const entry = clipOf(r);
    if (!entry) continue;
    const k = keyOfRef(r);
    const [from, to] = span(r);
    refByKey.set(k, r);
    inputs.push({
      id: k,
      track: entry.track ?? "",
      from,
      to,
      rate: entry.rate ?? 1,
      selected: selectedKeys.has(k),
      locked: locked(r),
    });
  }
  const plan = planBatchAudioRetime(inputs, {
    mode,
    value,
    ripple,
    lengthOf: (clip, nextRate, nextFrom) => {
      const ref = refByKey.get(clip.id);
      const entry = ref ? clipOf(ref) : null;
      if (!entry) return ((clip.to - clip.from) * clip.rate) / nextRate;
      return projectedRetimedLength(
        entry,
        clip.from,
        clip.to - clip.from,
        nextRate,
        nextFrom,
        clockOf(entry),
      );
    },
  });
  if (!plan.ok) {
    say(plan.reason);
    return { changed: 0, skippedLocked: plan.skippedLocked, blocked: plan.reason };
  }
  if (!plan.changes.length) {
    if (plan.skippedLocked > 0) {
      say("Selected audio tracks are locked. Unlock them in the track header to edit");
    }
    return { changed: 0, skippedLocked: plan.skippedLocked };
  }
  const changeByKey = new Map(plan.changes.map((ch) => [ch.id, ch]));
  const shiftByKey = new Map(plan.shiftedTrailing.map((sh) => [sh.id, sh.delta]));
  edit((l) => {
    for (const [k, ch] of changeByKey) {
      const ref = refByKey.get(k);
      if (!ref) continue;
      const entry = l[ref.list][ref.i];
      if (!entry) continue;
      const [oldFrom, oldTo] = spanIn(l, ref);
      const retimedScalar = retime(entry, oldTo - oldFrom, ch.nextRate);
      const nextFrom = roundAudioTime(ch.nextFrom);
      const nextLen = entry.__timing
        ? roundAudioTime(Math.max(1 / FPS, ch.nextTo - ch.nextFrom))
        : retimedScalar;
      if (ref.list === "beds") {
        const bed = entry as Bed;
        bed.from = nextFrom;
        bed.to = roundAudioTime(nextFrom + nextLen);
      } else {
        const sfx = entry as OneShot;
        sfx.at = nextFrom;
        sfx.length = nextLen;
      }
    }
    for (const [k, delta] of shiftByKey) {
      const ref = refByKey.get(k);
      if (!ref) continue;
      const entry = l[ref.list][ref.i];
      if (!entry) continue;
      if (ref.list === "beds") {
        const bed = entry as Bed;
        bed.from = roundAudioTime(Math.max(0, bed.from + delta));
        bed.to = roundAudioTime(Math.max(bed.from + 1 / FPS, bed.to + delta));
      } else {
        const sfx = entry as OneShot;
        sfx.at = roundAudioTime(Math.max(0, sfx.at + delta));
      }
    }
  });
  return { changed: plan.changes.length, skippedLocked: plan.skippedLocked };
};

export const setClipsAudioProcessing = (
  cs: readonly ClipRef[],
  patch: { changePitch?: boolean; pitch?: number; reverse?: boolean },
) => {
  const editable = cs.filter((c) => clipOf(c) && !locked(c));
  if (!editable.length) return;
  edit((l) => {
    for (const c of editable) {
      const entry = l[c.list][c.i];
      if (!entry) continue;
      if (patch.changePitch !== undefined) entry.changePitch = patch.changePitch;
      if (patch.pitch !== undefined) entry.pitch = patch.pitch;
      if (patch.reverse !== undefined && Boolean(entry.reverse) !== patch.reverse) {
        const [from, to] = spanIn(l, c);
        reverseBeats(entry, to - from);
        entry.reverse = patch.reverse;
      }
    }
  });
};

export const splitClips = (cs: ClipRef[], t = S.t) => {
  const hit = crossing(cs, t, "split");
  if (!hit.length || !checkAudioEditTime(hit, t)) return;
  const right: ClipRef[] = [];
  edit((l) => {
    for (const c of hit) {
      const list = c.list === "beds" ? l.beds : l.sfx,
        a = list[c.i],
        b = structuredClone(a);
      b.id = newAudioClipId();
      cutAfter(a, c.list, t);
      a.fadeOut = 0;
      cutBefore(b, c.list, t);
      if (c.list === "beds") (b as Bed).fadeIn = 0;
      else delete (b as OneShot).fadeIn;
      if (c.list === "sfx" && !(b as OneShot).fadeOut) delete (b as OneShot).fadeOut;
      (list as (Bed | OneShot)[]).push(b);
      right.push({ list: c.list, i: list.length - 1 });
    }
  });
  setClips(right);
  say(
    `${hit.length > 1 ? `${hit.length} clips` : clipOf(right[0])!.name} split at ${stamp(t, AUDIO_TIME_DIGITS)}. Ctrl+Z to undo`,
  );
};
export const trimClips = (cs: ClipRef[], side: "left" | "right", t = S.t) => {
  const hit = crossing(cs, t, side === "left" ? "delete left of" : "delete right of");
  if (
    !hit.length ||
    !checkAudioEditTime(side === "left" ? hit : hit.filter((c) => c.list === "beds"), t)
  )
    return;
  edit((l) => {
    for (const c of hit) {
      const x = c.list === "beds" ? l.beds[c.i] : l.sfx[c.i];
      if (side === "left") cutBefore(x, c.list, t);
      else cutAfter(x, c.list, t);
    }
  });
  say(
    `${side === "left" ? "Start" : "End"} of ${hit.length > 1 ? `${hit.length} clips` : clipOf(hit[0])!.name} trimmed to ${stamp(t, AUDIO_TIME_DIGITS)}. Ctrl+Z to undo`,
  );
};

export const gapBeforeClip = (c: ClipRef) => {
  const gap = lanes ? trackGapBefore(lanes, c, span) : 0;
  return gap < AUDIO_TIME_STEP / 2 ? 0 : gap;
};

export const closeGapBeforeClip = (c: ClipRef) => {
  const gap = gapBeforeClip(c);
  if (gap <= 0) return;
  edit((l) => {
    const [from] = spanIn(l, c);
    const track = l[c.list][c.i].track;
    for (const b of l.beds) {
      if (b.track !== track || b.from < from) continue;
      b.from -= gap;
      b.to -= gap;
    }
    for (const s of l.sfx) if (s.track === track && s.at >= from) s.at -= gap;
  });
  say(`Closed ${gap.toFixed(gap < 0.01 ? AUDIO_TIME_DIGITS : 2)} s gap. Ctrl+Z to undo`);
};

export const clipCutBounds = (c: ClipRef, deltaSec = DEFAULT_JL_CUT_SEC) => {
  const x = clipOf(c);
  if (!x || !lanes) return null;
  const [from, to] = span(c);
  const track = x.track ?? "";
  const neighbours = refs(lanes)
    .filter((r) => !same(r, c) && (clipOf(r)?.track ?? "") === track)
    .map(span);
  const prevEnd = Math.max(0, ...neighbours.filter(([, b]) => b <= from + 0.02).map(([, b]) => b));
  const nextStart = Math.min(
    Infinity,
    ...neighbours.filter(([a]) => a >= to - 0.02).map(([a]) => a),
  );
  const len = clipLength(x);
  const fileDur = seconds(x.name);
  const minFrom =
    c.list === "beds" ? 0 : Math.max(0, sourceRoom(x, len, fileDur, from, clockOf(x))[0]);
  const maxTo = from + maxClipLength(x);
  const cutTimes = SHOTS.map((s) => s.t).filter((t) => t > 0);
  const bounds = {
    from,
    to,
    prevEnd,
    nextStart,
    minFrom,
    maxTo,
    minLength: 1 / FPS,
    cutTimes,
    leadSec: deltaSec,
    trailSec: deltaSec,
  };
  const jCut = computeJCutStart(bounds);
  const lCut = computeLCutEnd(bounds);
  return {
    jCut: { ...jCut, delta: jCut.changed ? r3(from - jCut.target) : 0 },
    lCut: { ...lCut, delta: lCut.changed ? r3(lCut.target - to) : 0 },
  };
};

export const applyJCut = (c: ClipRef, leadSec = DEFAULT_JL_CUT_SEC) => {
  if (locked(c)) return;
  const res = clipCutBounds(c, leadSec)?.jCut;
  if (!res?.changed) {
    say(
      res?.blockedBy === "source"
        ? "Cannot lead in further: clip is already at audio start (trimIn = 0)"
        : res?.blockedBy === "neighbour"
          ? "Cannot lead in further: blocked by previous clip on this track"
          : "Align the clip start with a picture cut to lead in",
    );
    return;
  }
  const [from] = span(c);
  edit((l) => cutBefore(c.list === "beds" ? l.beds[c.i] : l.sfx[c.i], c.list, res.target));
  say(`J-Cut lead-in ${r3(from - res.target)}s. Ctrl+Z to undo`);
};

export const applyLCut = (c: ClipRef, trailSec = DEFAULT_JL_CUT_SEC) => {
  if (locked(c)) return;
  const res = clipCutBounds(c, trailSec)?.lCut;
  if (!res?.changed) {
    say(
      res?.blockedBy === "source"
        ? "Cannot trail out further: clip reached audio end (trimOut = duration)"
        : res?.blockedBy === "neighbour"
          ? "Cannot trail out further: blocked by next clip on this track"
          : "Align the clip end with a picture cut to trail out",
    );
    return;
  }
  const [, to] = span(c);
  edit((l) => cutAfter(c.list === "beds" ? l.beds[c.i] : l.sfx[c.i], c.list, res.target));
  say(`L-Cut trail-out +${r3(res.target - to)}s. Ctrl+Z to undo`);
};

export const setClipReverb = (c: ClipRef, rev: ReverbSpec | undefined) =>
  edit((l) => {
    const x = c.list === "beds" ? l.beds[c.i] : l.sfx[c.i];
    if (rev) x.reverb = structuredClone(rev);
    else delete x.reverb;
  });

export const setFilmReverb = (rev: ReverbSpec | undefined) =>
  edit((l) => {
    if (rev) l.reverb = structuredClone(rev);
    else delete l.reverb;
  });

export const setShotSpace = (from: number, to: number, rev: ReverbSpec | undefined) =>
  edit((l) => {
    const list = [...(l.spaces ?? [])].filter(
      (s) => Math.abs(s.from - from) > 0.02 || (s.to !== undefined && Math.abs(s.to - to) > 0.02),
    );
    if (rev) {
      list.push({ from: r3(from), to: r3(to), ...structuredClone(rev) });
      list.sort((a, b) => a.from - b.from);
    }
    if (list.length) l.spaces = list;
    else delete l.spaces;
  });

export const setClipSpatial = (c: ClipRef, spatial: SpatialSpec | undefined) =>
  edit((l) => {
    const x = c.list === "beds" ? l.beds[c.i] : l.sfx[c.i];
    if (spatial) x.spatial = structuredClone(spatial);
    else delete x.spatial;
  });
export const setField = (
  c: ClipRef,
  key: "gain" | "fadeIn" | "fadeOut" | "length" | "to" | "duck" | "pan",
  v: number,
) =>
  edit((l) => {
    if (key === "length" || key === "to") {
      const x = l[c.list][c.i];
      cutAfter(x, c.list, key === "to" ? v : (x as OneShot).at + v);
      return;
    }
    const x = (c.list === "beds" ? l.beds[c.i] : l.sfx[c.i]) as Record<string, unknown>;
    if (key === "pan" && Math.abs(v) < 0.005) delete x.pan;
    else x[key] = r3(v);
  });
export const resetBasic = (c: ClipRef) =>
  edit((l) => {
    const x = (c.list === "beds" ? l.beds[c.i] : l.sfx[c.i]) as Record<string, unknown>;
    x.gain = 0;
    delete x.gainKeys;
    delete x.pan;
    if (c.list === "beds") {
      x.fadeIn = 0;
      x.fadeOut = 0;
    } else {
      delete x.fadeIn;
      delete x.fadeOut;
    }
  });
export type ClipAttr = "volume" | "pan" | "fades" | "duck";
export const fadesFit = (from: Bed | OneShot, c: ClipRef) => {
  const [a, b] = span(c),
    fi = (from.fadeIn ?? 0) as number,
    fo = (from.fadeOut ?? 0) as number,
    k = fi + fo > b - a ? (b - a) / (fi + fo) : 1;
  return { fadeIn: r3(fi * k), fadeOut: r3(fo * k), short: k < 1 };
};
export const pasteClipAttrs = (from: Bed | OneShot, to: ClipRef[], what: ClipAttr[]) => {
  const ok = to.filter((c) => clipOf(c) && !locked(c));
  if (!ok.length) return 0;
  edit((l) => {
    for (const c of ok) {
      const x = (c.list === "beds" ? l.beds[c.i] : l.sfx[c.i]) as Record<string, unknown>;
      if (what.includes("volume")) {
        x.gain = from.gain;
        if (from.gainKeys?.length) x.gainKeys = structuredClone(from.gainKeys);
        else delete x.gainKeys;
      }
      if (what.includes("pan")) {
        if (from.pan) x.pan = from.pan;
        else delete x.pan;
      }
      if (what.includes("fades")) {
        const f = fadesFit(from, c);
        for (const k of ["fadeIn", "fadeOut"] as const) {
          if (c.list === "sfx" && !f[k]) delete x[k];
          else x[k] = f[k];
        }
      }
      if (what.includes("duck") && c.list === "beds") {
        if (from.duck) x.duck = from.duck;
        else delete x.duck;
      }
    }
  });
  return ok.length;
};
const applyClipNameSwap = (c: ClipRef, x: Bed | OneShot, name: string) => {
  const prevName = x.name;
  x.name = name;
  if (x.try?.length) {
    const nextTry = x.try.filter((id) => id !== name);
    if (x.try.includes(name) && prevName && prevName !== name && !nextTry.includes(prevName)) {
      nextTry.unshift(prevName);
    }
    if (nextTry.length) x.try = nextTry;
    else delete x.try;
  }
  delete x.beats;
  delete x.beatMode;
  delete x.bpm;
  delete x.beatSource;
  if (c.list === "sfx") {
    delete (x as OneShot).start;
    delete (x as OneShot).length;
    if (name !== lanes?.narration) delete (x as OneShot).dialogue;
  }
};

export const swapSounds = (cs: readonly ClipRef[], name: string): number => {
  const ok = cs.filter((c) => clipOf(c) && !locked(c));
  if (!ok.length) return 0;
  edit((l) => {
    for (const c of ok) {
      const x = c.list === "beds" ? l.beds[c.i] : l.sfx[c.i];
      if (!x) continue;
      applyClipNameSwap(c, x, name);
    }
  });
  return ok.length;
};

export const varyFamilyTakes = (cs: readonly ClipRef[], variants: readonly string[]): number => {
  if (variants.length < 2) return 0;
  const ok = cs.filter((c) => clipOf(c) && !locked(c)).sort((a, b) => span(a)[0] - span(b)[0]);
  if (!ok.length) return 0;
  const firstCurrent = clipOf(ok[0]!)?.name;
  const startOffset = firstCurrent === variants[0] ? 1 : 0;
  edit((l) => {
    ok.forEach((c, idx) => {
      const x = c.list === "beds" ? l.beds[c.i] : l.sfx[c.i];
      if (!x) return;
      const target = variants[(idx + startOffset) % variants.length]!;
      if (x.name !== target) applyClipNameSwap(c, x, target);
    });
  });
  return ok.length;
};

export const swapSound = (c: ClipRef, name: string) => {
  swapSounds([c], name);
};

export const switchClipAlternative = (c: ClipRef, nextName: string, keepAlts = true) =>
  edit((l) => {
    const x = c.list === "beds" ? l.beds[c.i] : l.sfx[c.i];
    if (!x) return;
    const pool = [...new Set([x.name, ...(x.try ?? [])].filter(Boolean))];
    x.name = nextName;
    if (keepAlts) {
      const remaining = pool.filter((id) => id !== nextName);
      if (remaining.length) x.try = remaining;
      else delete x.try;
    } else {
      delete x.try;
    }
    delete x.beats;
    delete x.beatMode;
    delete x.bpm;
    delete x.beatSource;
    delete x.start;
    if (c.list === "sfx") {
      delete (x as OneShot).length;
      if (nextName !== lanes?.narration) delete (x as OneShot).dialogue;
    }
  });

export const removeClipAlternative = (c: ClipRef, altName: string) =>
  edit((l) => {
    const x = c.list === "beds" ? l.beds[c.i] : l.sfx[c.i];
    if (!x?.try?.length) return;
    const nextTry = x.try.filter((id) => id !== altName);
    if (nextTry.length) x.try = nextTry;
    else delete x.try;
  });

export const clearClipAlternatives = (c: ClipRef) =>
  edit((l) => {
    const x = c.list === "beds" ? l.beds[c.i] : l.sfx[c.i];
    if (!x) return;
    delete x.try;
  });

type PeakCacheEntry = { value: Peaks | null; pending: Promise<Peaks | null> };
export const MAX_PEAKS_CACHE = 512;
const peaks = new Map<string, PeakCacheEntry>();
const pinnedPeakNames = (): Set<string> => {
  const pinned = new Set<string>();
  if (lanes) {
    for (const b of lanes.beds) pinned.add(b.name);
    for (const s of lanes.sfx) pinned.add(s.name);
    if (lanes.narration) pinned.add(lanes.narration);
  }
  return pinned;
};
const evictPeaksCache = (keepName?: string) => {
  if (peaks.size <= MAX_PEAKS_CACHE) return;
  const pinned = pinnedPeakNames();
  if (keepName) pinned.add(keepName);
  for (const key of peaks.keys()) {
    if (peaks.size <= MAX_PEAKS_CACHE) break;
    if (pinned.has(key)) continue;
    peaks.delete(key);
  }
};
const touchPeakEntry = (name: string, entry: PeakCacheEntry) => {
  peaks.delete(name);
  peaks.set(name, entry);
};
type PeakRequest = {
  name: string;
  pending: Promise<Peaks | null>;
  resolve: (value: Peaks | null) => void;
};
let peakQueue: PeakRequest[] = [];
let peakFlushQueued = false;

const fetchSinglePeak = (req: PeakRequest, draw: boolean): Promise<boolean> =>
  getFile(`/api/sfx/${encodeURIComponent(req.name)}/peaks`, "interactive")
    .then((r) => (r.ok ? r.json() : null))
    .then((p: Peaks | null) => {
      const current = peaks.get(req.name);
      if (p && current?.pending === req.pending) {
        current.value = p;
        if (draw) scheduleTimelineDraw(["lanes"]);
        req.resolve(p);
        return true;
      }
      req.resolve(p);
      return false;
    })
    .catch((error: unknown) => {
      rememberFailedAudioRead(error, () => {
        if (peaks.get(req.name)?.pending === req.pending) peaks.delete(req.name);
      });
      req.resolve(null);
      return false;
    });

const MAX_PEAKS_BATCH = 512;

const flushPeakChunk = (chunk: PeakRequest[]) => {
  void postJson("/api/sfx/peaks", { names: chunk.map((req) => req.name) })
    .then(async (r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const body = (await r.json()) as { peaks?: Record<string, Peaks | null> };
      if (!body || typeof body.peaks !== "object" || body.peaks === null) {
        throw new Error("Invalid batch peaks response");
      }
      const peakMap = body.peaks;
      let anyLoaded = false;
      for (const req of chunk) {
        const p = Object.hasOwn(peakMap, req.name) ? (peakMap[req.name] ?? null) : null;
        const current = peaks.get(req.name);
        if (p && current?.pending === req.pending) {
          current.value = p;
          anyLoaded = true;
        }
        req.resolve(p);
      }
      if (anyLoaded) scheduleTimelineDraw(["lanes"]);
    })
    .catch(() => {
      void Promise.all(chunk.map((req) => fetchSinglePeak(req, false))).then((loaded) => {
        if (loaded.some(Boolean)) scheduleTimelineDraw(["lanes"]);
      });
    });
};

const flushPeakQueue = () => {
  peakFlushQueued = false;
  const batch = peakQueue;
  peakQueue = [];
  const active: PeakRequest[] = [];
  for (const req of batch) {
    if (peaks.get(req.name)?.pending === req.pending) active.push(req);
    else req.resolve(null);
  }
  if (!active.length) return;
  for (let i = 0; i < active.length; i += MAX_PEAKS_BATCH) {
    flushPeakChunk(active.slice(i, i + MAX_PEAKS_BATCH));
  }
};

export const invalidateSoundCaches = () => {
  forgetSounds();
  peaks.clear();
  S.timelineDirty = true;
  S.tracksDirty = true;
  scheduleTimelineDraw(["lanes"]);
  replan();
};

const peakEntry = (name: string) => {
  const existing = peaks.get(name);
  if (existing) {
    touchPeakEntry(name, existing);
    return existing;
  }
  let resolve!: (value: Peaks | null) => void;
  const pending = new Promise<Peaks | null>((r) => {
    resolve = r;
  });
  const entry: PeakCacheEntry = { value: null, pending };
  peaks.set(name, entry);
  evictPeaksCache(name);
  peakQueue.push({ name, pending, resolve });
  if (!peakFlushQueued) {
    peakFlushQueued = true;
    queueMicrotask(flushPeakQueue);
  }
  return entry;
};
export const peaksOf = (name: string) => peakEntry(name).value;
export const loadPeaks = (name: string) => peakEntry(name).pending;

const auditionCtrl = createAuditionController({
  audio: new Audio(),
  onSoundBump: () => set({ soundRev: get().soundRev + 1 }),
  onPlayError: (msg) => say(msg),
  beforePlay: () => pauseForAudition(),
});
export const listenUrl = auditionCtrl.listenUrl;
export const listen = auditionCtrl.listen;
export const listening = auditionCtrl.listening;
export const auditionActive = auditionCtrl.auditionActive;
export const auditionTarget = auditionCtrl.auditionTarget;
export const attachExternalAudition = auditionCtrl.attachExternalAudition;
export const releaseExternalAudition = auditionCtrl.releaseExternalAudition;
export const stopAudition = auditionCtrl.stopAudition;
export const playNativeAudition = auditionCtrl.playNativeAudition;
export const releaseNativeAudition = auditionCtrl.releaseNativeAudition;
export const subscribeAudition = auditionCtrl.subscribeAudition;
export const auditionSnapshot = auditionCtrl.auditionSnapshot;
export const auditionProgress = auditionCtrl.auditionProgress;
export const seekAudition = (id: string, toSeconds: number, fallbackSeconds = seconds(id)) =>
  auditionCtrl.seekAudition(id, toSeconds, fallbackSeconds);
