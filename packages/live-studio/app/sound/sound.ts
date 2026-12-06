import { narrationLines } from "../../src/narration.ts";
import type { KitCategoryId } from "../../src/sound-kit-classify.d.mts";
import { mapVoice } from "../../src/timing-data.mjs";
import { clockForTimeline } from "../../src/timing-state.mjs";
import { lightEdit } from "../activity/activity";
import { changedRows, itemKey } from "../activity/timeline-activity";
import { DURATION, SHOTS_OUT as SHOTS } from "../core/filmMeta";
import { getFile } from "../core/net";
import { scheduleIdleBatch } from "../core/search";
import { transitionSelection } from "../core/selection";
import { S } from "../core/state";
import { get, say, set } from "../core/store";
import { FPS, r3, stamp } from "../core/time";
import { createTimedDoc } from "../core/timed-doc";
import { lanePick } from "../options/options";
import { filmFeatures } from "../picture/frame";
import { marks, refreshVoiceTimes } from "../timeline/timeline";
import { createAuditionController } from "./audition-controller";
import { type BeatMarkers, beatMarks } from "./beat-marks";
import { type GainClip } from "./gain";
import type { Role } from "./hit";
import type { ReverbSpec, ShotSpace } from "./ir";
import { computeJCutStart, computeLCutEnd, DEFAULT_JL_CUT_SEC } from "./jlcut";
import { compareVariants, warmSearchTokens } from "./library-view";
import { measureFinal } from "./meter";
import { forgetSounds, rememberFailedAudioRead, replan, setLive } from "./mixer";
import { type AudioProcessing, retime, retimedLength, sourceRoom, trimSource } from "./retime";
import { prepareSceneTargets, sceneCameraPoseAt, sceneTargetAt } from "./scene-spatial";
import { type ClipRef } from "./slice";
import type { SpatialSpec } from "./spatial";
import {
  addRoleTrack,
  firstCustomTrackIndex,
  fits,
  freeTrack,
  inferClipTrackRole,
  inferTrackRole,
  missingSoundNames,
  normalize,
  organizeTracks,
  placeShift,
  refs,
  same,
  tidy,
  type Track,
  trackOf,
  type TrackRole,
} from "./tracks";

export interface Bed extends GainClip, AudioProcessing, BeatMarkers {
  name: string;
  from: number;
  to: number;
  fadeIn: number;
  fadeOut: number;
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
let libraryByFamily = new Map<string, LibraryItem[]>();
let libraryDurations: Record<string, number> = {};
let clipUseCounts = new Map<string, number>();

type FullLibraryState =
  | { status: "partial"; seq: number }
  | { status: "loading"; seq: number; promise: Promise<void> }
  | { status: "ready"; seq: number };

let cancelTokenWarm: (() => void) | null = null;
let fullLibraryState: FullLibraryState = { status: "partial", seq: 0 };
const getFullLibraryState = (): FullLibraryState => fullLibraryState;
let wantTokenWarm = false;

const scheduleSearchTokenWarm = (items: readonly LibraryItem[]) => {
  cancelTokenWarm?.();
  cancelTokenWarm = scheduleIdleBatch(
    items.length,
    (idx, batch) => warmSearchTokens(items, idx, batch),
    () => library === items,
  );
};

const rebuildLibraryIndex = () => {
  libraryByName = new Map(library.map((x) => [x.name, x]));
  const durs: Record<string, number> = {};
  const fam = new Map<string, LibraryItem[]>();
  for (const x of library) {
    durs[x.name] = x.seconds;
    if (!x.family) continue;
    const list = fam.get(x.family);
    if (list) list.push(x);
    else fam.set(x.family, [x]);
  }
  for (const list of fam.values()) list.sort(compareVariants);
  libraryByFamily = fam;
  libraryDurations = durs;
  if (wantTokenWarm) scheduleSearchTokenWarm(library);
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

export const familyItemsOf = (name: string): readonly LibraryItem[] => {
  const it = itemOf(name);
  if (!it) return [];
  if (!it.family) return [it];
  return libraryByFamily.get(it.family) ?? [it];
};

const changed = () => {
  lanes = doc.data;
  rebuildClipUseCounts();
  const ids = new Set(lanes?.tracks?.map((t) => t.id)),
    solo = get().solo.filter((t) => ids.has(t));
  set({
    soundRev: get().soundRev + 1,
    voiceClips: !!lanes?.narration,
    ...(solo.length !== get().solo.length && { solo }),
  });
  S.dirty = true;
  refreshVoiceTimes();
  replan();
  measureFinal();
  if (get().clips.some((c) => !clipOf(c))) setClips([]);
};
const roleForEntry = (l: Lanes, ref: ClipRef): TrackRole => {
  const c = l[ref.list][ref.i];
  if (!c) return "custom";
  const dur =
    ref.list === "beds" ? Math.max(0, (c as Bed).to - (c as Bed).from) : clipLength(c as OneShot);
  return inferClipTrackRole(c, ref.list, itemOf(c.name), l.narration, dur);
};

export const clipTrackRole = (ref: ClipRef): TrackRole =>
  lanes ? roleForEntry(lanes, ref) : "custom";

export const trackRoleOf = (t: Track): TrackRole =>
  lanes ? inferTrackRole(lanes, t, (r) => roleForEntry(lanes!, r)) : (t.role ?? "custom");

export const customTrackSplitIndex = (): number =>
  lanes ? firstCustomTrackIndex(lanes, (r) => roleForEntry(lanes!, r)) : -1;

const doc = createTimedDoc<Lanes>(
  "sound",
  {
    label: "audio",
    recoveryKey: "studio.draft:sound",
    changed,
    tidy: (l) => {
      lanes = l;
      normalize(l, span, (r) => roleForEntry(l, r));
      tidy(l);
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
  () => libraryDurations,
);
export const clockOf = (c: Bed | OneShot) =>
  clockForTimeline(
    c.name === lanes?.narration ? "voice" : typeof c.from === "number" ? "audio" : "sfx",
  );
export const seconds = (name: string) => itemOf(name)?.seconds ?? 1;
const LONG = 10;
export const kindOf = (x: LibraryItem): "bgm" | "sfx" | "mc" =>
  x.name === lanes?.narration ? "sfx" : (x.kind ?? (x.seconds >= LONG ? "bgm" : "sfx"));

export const span = (c: ClipRef): [number, number] => {
  if (!lanes) return [0, 0];
  if (c.list === "beds") {
    const b = lanes.beds[c.i];
    return [b.from, b.to];
  }
  const s = lanes.sfx[c.i];
  return [s.at, s.at + clipLength(s)];
};
export const clipLength = (
  c:
    | Pick<Bed, "name" | "start" | "rate" | "from" | "to">
    | Pick<OneShot, "name" | "start" | "rate" | "length">,
): number =>
  "from" in c
    ? c.to - c.from
    : (c.length ?? Math.max(0.05, (seconds(c.name) - (c.start ?? 0)) / (c.rate ?? 1)));
export const maxClipLength = (c: Bed | OneShot): number =>
  typeof c.from === "number"
    ? Infinity
    : sourceRoom(c, clipLength(c), seconds(c.name), (c as OneShot).at, clockOf(c))[1] -
      (c as OneShot).at;
export const clipOf = (c: ClipRef | null) =>
  c && lanes ? ((c.list === "beds" ? lanes.beds[c.i] : lanes.sfx[c.i]) ?? null) : null;
export const clipTitle = (c: ClipRef) => {
  const x = clipOf(c)!;
  return `${x.name} ${stamp(span(c)[0])}`;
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
      a.family !== b.family ||
      a.variant !== b.variant ||
      a.contentId !== b.contentId
    );
  });
};

export const ensureSoundLibrary = (): Promise<void> => {
  wantTokenWarm = true;
  if (fullLibraryState.status === "ready") {
    scheduleSearchTokenWarm(library);
    return Promise.resolve();
  }
  if (fullLibraryState.status === "loading") {
    return fullLibraryState.promise;
  }
  const seq = fullLibraryState.seq + 1;
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  fullLibraryState = { status: "loading", seq, promise };
  void (async () => {
    try {
      const r = await getFile("/api/sound?library=1");
      if (!r.ok) return;
      const got: { library?: LibraryItem[] } = await r.json();
      if (!Array.isArray(got.library)) return;
      if (getFullLibraryState().seq !== seq) return;
      if (library.length && anyItemChanged(library, got.library)) forgetSounds();
      library = got.library;
      fullLibraryState = { status: "ready", seq };
      rebuildLibraryIndex();
      doc.refresh();
      set({ soundRev: get().soundRev + 1 });
    } catch (e: unknown) {
      say(e instanceof Error ? e.message : String(e));
    } finally {
      const current = getFullLibraryState();
      if (current.status === "loading" && current.seq === seq) {
        fullLibraryState = { status: "partial", seq };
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
  let got: { data?: Lanes; library?: LibraryItem[]; live?: boolean } = {};
  const acceptLibrary = (
    raw: { data?: Lanes; library?: LibraryItem[]; live?: boolean },
    full: boolean,
  ) => {
    if (Array.isArray(raw.library) && (fullLibraryState.status !== "ready" || full)) {
      if (library.length && anyItemChanged(library, raw.library)) forgetSounds();
      library = raw.library;
      if (full) fullLibraryState = { status: "ready", seq: fullLibraryState.seq + 1 };
      rebuildLibraryIndex();
    }
  };
  const r = await doc.load(query, (raw) => {
    got = raw as { data?: Lanes; library?: LibraryItem[]; live?: boolean };
    acceptLibrary(got, query === "");
  });
  if (!r) {
    set({ sound: false });
    return;
  }
  const latestLanes = got.data ?? lanes;
  if (
    query === "?lanes=1" &&
    fullLibraryState.status !== "ready" &&
    missingSoundNames(latestLanes, (name) => libraryByName.has(name)).length > 0
  ) {
    await doc.load("?used=1", (raw) => {
      got = raw as { data?: Lanes; library?: LibraryItem[]; live?: boolean };
      acceptLibrary(got, false);
    });
  }
  set({ sound: true, liveLanes: !!got.live });
  setLive(!!got.live, {
    lanes: () => lanes,
    library: () => library,
    span,
    voice: () =>
      mapVoice(
        narrationLines(S.voiceBase, doc.source, seconds(lanes?.narration ?? ""), true),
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
  preview = doc.preview,
  snapshot = doc.snapshot,
  restore = doc.restore;

export const setClips = (cs: ClipRef[]) => {
  set(transitionSelection({ kind: "clips", clips: cs }, get().side));
  S.dirty = true;
};
export const setClip = (c: ClipRef | null) => setClips(c ? [c] : []);
export const setSolo = (id: string, on: boolean) => {
  const solo = get().solo.filter((t) => t !== id);
  set({ solo: on ? [...solo, id] : solo });
  S.dirty = true;
  replan();
};
export const picked = (c: ClipRef) => get().clips.some((p) => same(p, c));
export const locked = (c: ClipRef) => !!(lanes && trackOf(lanes, c)?.lock);
export const allClips = (): ClipRef[] => (lanes ? refs(lanes) : []);
export const audibleName = (c: Bed | OneShot) => {
  const picked = c.try?.length ? lanePick(c.name)?.set : null;
  return picked === "off" ? null : picked && [c.name, ...c.try!].includes(picked) ? picked : c.name;
};
export const clipBeats = (ref: ClipRef) => {
  const c = clipOf(ref),
    [from, to] = span(ref);
  return c && (c.beatSource ?? c.name) === audibleName(c) ? beatMarks(c, to - from) : [];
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
  S.dirty = true;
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
const onto = (
  l: Lanes,
  kind: "beds" | "sfx",
  s: number,
  e: number,
  role: TrackRole,
  want?: string,
) => {
  const roleOf = (r: ClipRef) => roleForEntry(l, r);
  if (want === "new") return addRoleTrack(l, role, l.tracks.length, roleOf).id;
  if (want && l.tracks.some((t) => t.id === want && !t.lock) && fits(l, want, [s, e], span))
    return want;
  if (!want) {
    const match = l.tracks.find(
      (t) => inferTrackRole(l, t, roleOf) === role && !t.lock && fits(l, t.id, [s, e], span),
    );
    if (match) return match.id;
    return addRoleTrack(l, role, undefined, roleOf).id;
  }
  const row = l.tracks.findIndex((t) => t.id === want);
  const targetRole = row >= 0 ? inferTrackRole(l, l.tracks[row], roleOf) : role;
  return addRoleTrack(l, targetRole, row < 0 ? undefined : row + 1, roleOf).id;
};
export const addClip = (name: string, at: number, list?: "beds" | "sfx", track?: string) => {
  const item = itemOf(name),
    len = seconds(name),
    kind = list ?? (item && kindOf(item) === "bgm" ? "beds" : "sfx");
  let ref: ClipRef = { list: kind, i: 0 };
  edit((l) => {
    const clipDur = kind === "beds" ? Math.min(len, 30) : len;
    const role = inferClipTrackRole({ name }, kind, item, l.narration, clipDur);
    if (kind === "beds") {
      l.beds.push({
        name,
        from: r3(at),
        to: r3(at + clipDur),
        gain: 0,
        fadeIn: 0.5,
        fadeOut: 0.5,
        track: onto(l, kind, at, at + clipDur, role, track),
      });
      ref = { list: "beds", i: l.beds.length - 1 };
    } else {
      const i = l.sfx.findIndex((s) => s.at > at);
      const at3 = r3(at);
      l.sfx.splice(i < 0 ? l.sfx.length : i, 0, {
        at: at3,
        name,
        gain: 0,
        track: onto(l, kind, at3, at3 + len, role, track),
      });
      ref = { list: "sfx", i: i < 0 ? l.sfx.length - 1 : i };
    }
  });
  setClip(ref);
  say(`${name} added at ${stamp(at)}`);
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
      o.track = onto(l, "sfx", at, at + len, role);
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
  const made: { list: ClipRef["list"]; x: Bed | OneShot }[] = [];
  edit((l) => {
    const roleOf = (r: ClipRef) => roleForEntry(l, r);
    for (const { list, x } of items) {
      const c = structuredClone(x);
      if (list === "beds") {
        const b = c as Bed,
          len = b.to - b.from;
        b.from = r3(Math.max(0, b.from + d));
        b.to = r3(b.from + len);
        const role = inferClipTrackRole(b, list, itemOf(b.name), l.narration, len);
        b.track = freeTrack(l, list, [b.from, b.to], span, b.track ?? "", role, roleOf);
        l.beds.push(b);
      } else {
        const o = c as OneShot,
          len = clipLength(o);
        o.at = r3(Math.max(0, o.at + d));
        const role = inferClipTrackRole(o, list, itemOf(o.name), l.narration, len);
        o.track = freeTrack(l, list, [o.at, o.at + len], span, o.track ?? "", role, roleOf);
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
        i: (list === "beds" ? lanes!.beds : lanes!.sfx).indexOf(x as never),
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
  target: "auto" | "all" | "kit" = "auto",
) => {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const c of cs) {
    const row = clipOf(c);
    const name = row ? (audibleName(row) ?? row.name) : undefined;
    if (!name || seen.has(name)) continue;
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
      id === "new"
        ? addRoleTrack(l, roleForEntry(l, c), l.tracks.length, (r) => roleForEntry(l, r)).id
        : id;
  });
};
export const setTrack = (id: string, change: Partial<Track>) =>
  edit((l) => {
    const t = l.tracks.find((t) => t.id === id);
    if (t) Object.assign(t, change);
  });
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
    shift = placeShift(lanes, [c], span, at - from, [-from, DURATION - 0.05 - from]);
  if (shift === null) return;
  edit((l) => {
    if (c.list === "beds") {
      const b = l.beds[c.i];
      b.from = r3(b.from + shift);
      b.to = r3(b.to + shift);
    } else l.sfx[c.i].at = r3(l.sfx[c.i].at + shift);
  });
};

const MIN = 0.05;
const crossing = (cs: ClipRef[], t: number, what: string) => {
  const hit = cs.filter((c) => {
    const [a, b] = span(c);
    return !locked(c) && a + MIN < t && t < b - MIN;
  });
  if (!hit.length)
    say(
      cs.length
        ? `The playhead isn't inside a picked clip on an unlocked track: move it over the clip to ${what}`
        : `Pick a sound clip first, then ${what} it at the playhead`,
    );
  return hit;
};
export const cutBefore = (x: Bed | OneShot, list: ClipRef["list"], t: number) => {
  const from = list === "beds" ? (x as Bed).from : (x as OneShot).at,
    length = clipLength(x),
    file = seconds(x.name);
  const left = Math.max(
    list === "beds" ? -Infinity : sourceRoom(x, length, file, from, clockOf(x))[0] - from,
    t - from,
  );
  trimSource(x, left, length, length, file, list === "beds");
  if (list === "beds") (x as Bed).from = r3(from + left);
  else {
    (x as OneShot).at = r3(from + left);
    (x as OneShot).length = r3(length - left);
  }
};
export const cutAfter = (x: Bed | OneShot, list: ClipRef["list"], t: number) => {
  const from = list === "beds" ? (x as Bed).from : (x as OneShot).at,
    length = clipLength(x),
    next = Math.min(maxClipLength(x), t - from);
  trimSource(x, 0, next, length, seconds(x.name), list === "beds");
  if (list === "beds") (x as Bed).to = r3(from + next);
  else (x as OneShot).length = r3(next);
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

export const splitClips = (cs: ClipRef[], t = S.t) => {
  const hit = crossing(cs, t, "split");
  if (!hit.length) return;
  const right: ClipRef[] = [];
  edit((l) => {
    for (const c of hit) {
      const list = c.list === "beds" ? l.beds : l.sfx,
        a = list[c.i],
        b = structuredClone(a);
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
    `${hit.length > 1 ? `${hit.length} clips` : clipOf(right[0])!.name} split at ${stamp(t)}. Ctrl+Z to undo`,
  );
};
export const trimClips = (cs: ClipRef[], side: "left" | "right", t = S.t) => {
  const hit = crossing(cs, t, side === "left" ? "delete left of" : "delete right of");
  if (!hit.length) return;
  edit((l) => {
    for (const c of hit) {
      const x = c.list === "beds" ? l.beds[c.i] : l.sfx[c.i];
      if (side === "left") cutBefore(x, c.list, t);
      else cutAfter(x, c.list, t);
    }
  });
  say(
    `${side === "left" ? "Start" : "End"} of ${hit.length > 1 ? `${hit.length} clips` : clipOf(hit[0])!.name} trimmed to ${stamp(t)}. Ctrl+Z to undo`,
  );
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
export const swapSound = (c: ClipRef, name: string) =>
  edit((l) => {
    const x = c.list === "beds" ? l.beds[c.i] : l.sfx[c.i];
    x.name = name;
    delete x.beats;
    delete x.beatMode;
    delete x.bpm;
    delete x.beatSource;
    if (c.list === "sfx") {
      delete (x as OneShot).start;
      if (name !== lanes?.narration) delete (x as OneShot).dialogue;
    }
  });

const peaks = new Map<string, { value: Peaks | null }>();
export const invalidateSoundCaches = () => {
  forgetSounds();
  peaks.clear();
  S.dirty = true;
  replan();
};
export const peaksOf = (name: string) => {
  if (!peaks.has(name)) {
    const entry = { value: null as Peaks | null };
    peaks.set(name, entry);
    getFile(`/api/sfx/${encodeURIComponent(name)}/peaks`, "interactive")
      .then((r) => (r.ok ? r.json() : null))
      .then((p) => {
        if (p && peaks.get(name) === entry) {
          entry.value = p;
          S.dirty = true;
        }
      })
      .catch((error: unknown) =>
        rememberFailedAudioRead(error, () => {
          if (peaks.get(name) === entry) peaks.delete(name);
        }),
      );
  }
  return peaks.get(name)?.value ?? null;
};

const auditionCtrl = createAuditionController({
  audio: new Audio(),
  onSoundBump: () => set({ soundRev: get().soundRev + 1 }),
  onPlayError: (msg) => say(msg),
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
