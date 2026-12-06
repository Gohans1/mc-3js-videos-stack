import { mapTimeline } from "../../src/timing-data.mjs";
import { clockForTimeline } from "../../src/timing-state.mjs";
import type { TimingClock } from "../../src/timing.mjs";
import { createDoc, type Doc, type Hooks } from "./doc";

export interface TimedDoc<T> extends Omit<Doc<T>, "preview"> {
  readonly source: T | null;
  refresh: () => void;
  sourceSnapshot: () => string;
  restoreSource: (snap: string) => void;
  editSource: (change: (d: T) => void) => void;
  edit: (change: (d: T) => void, inputClock?: TimingClock) => void;
  preview: (change: (d: T) => void, inputClock?: TimingClock) => void;
  previewFrom: (snapshot: string, change: (d: T) => void) => void;
}
export type TimedProjection<T> = { data: T; clock: TimingClock };
type TimedHooks<T> = Omit<Hooks<T>, "changed"> & {
  changed: (previous?: TimedProjection<T>, preview?: boolean) => void;
};

const clonePlain = <V>(v: V): V => {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    for (let i = 0; i < v.length; i++) out.push(clonePlain(v[i]));
    return out as unknown as V;
  }
  const out: Record<string, unknown> = {};
  for (const k in v) out[k] = clonePlain((v as Record<string, unknown>)[k]);
  return out as V;
};

const copyInto = <T extends object>(target: T, next: T) => {
  if (Array.isArray(target) && Array.isArray(next)) {
    target.splice(0, target.length, ...next);
  } else {
    for (const k of Object.keys(target)) delete (target as Record<string, unknown>)[k];
    Object.assign(target, next);
  }
};

type SoundClock = TimingClock & {
  forClip?: (clip: unknown, list: string, data: unknown) => TimingClock;
};

const isIdentityClock = (clock: TimingClock): boolean =>
  clock.duration === clock.sourceDuration &&
  !clock.segments.some(
    (s) =>
      s.blank || s.kind !== "play" || s.rate0 !== 1 || s.rate1 !== 1 || s.from !== s.sourceFrom,
  );

const isIdentitySoundClock = (clock: SoundClock, data: unknown): boolean => {
  if (typeof clock.forClip !== "function") return isIdentityClock(clock);
  const narration =
    data && typeof data === "object" && "narration" in data
      ? (data as { narration?: unknown }).narration
      : undefined;
  const probe = { name: narration === "__probe__" ? "__probe_alt__" : "__probe__" };
  return (
    isIdentityClock(clock.forClip({ _narration: true }, "sfx", data)) &&
    isIdentityClock(clock.forClip(probe, "beds", data)) &&
    isIdentityClock(clock.forClip(probe, "sfx", data))
  );
};

const refreshers = new Set<(preview?: boolean) => void>();
export const refreshTimedDocs = (preview = false) => {
  for (const refresh of refreshers) refresh(preview);
};

export const createTimedDoc = <T extends object>(
  name: string,
  hooks: TimedHooks<T>,
  durations: () => Record<string, number> = () => ({}),
): TimedDoc<T> => {
  let view: T | null = null;
  let viewClock = clockForTimeline(name);
  let cachedSnap: { raw: string; parsed: T } | null = null;
  let pendingView: { data: T; clock: TimingClock } | null = null;
  const parseSnap = (snapshot: string): T => {
    if (cachedSnap?.raw !== snapshot)
      cachedSnap = { raw: snapshot, parsed: JSON.parse(snapshot) as T };
    return clonePlain(cachedSnap.parsed);
  };
  const changed = (refresh = false, preview = false) => {
    const previous = refresh && view !== null ? { data: view, clock: viewClock } : undefined;
    viewClock = clockForTimeline(name);
    if (!refresh && pendingView && pendingView.clock === viewClock) {
      view = pendingView.data;
      pendingView = null;
    } else {
      view = mapTimeline(name, source.data, viewClock, false, null, durations());
    }
    hooks.changed(previous, preview);
  };
  const source = createDoc<T>(name, {
    ...hooks,
    changed: (meta) => changed(false, Boolean(meta?.preview)),
  });
  const changeSource = (change: (d: T) => void, inputClock?: TimingClock) => (data: T) => {
    const clock = clockForTimeline(name);
    const basis = inputClock ?? clock;
    const next = mapTimeline(name, data, basis, false, null, durations());
    change(next);
    const raw = mapTimeline(name, next, clock, true, data, durations(), basis);
    copyInto(data, raw);
  };
  const refresh = (preview = false) => {
    cachedSnap = null;
    if (source.data !== null) changed(true, preview);
  };
  const sourceFromView = (snapshot: string, current: T | null): T =>
    mapTimeline(name, parseSnap(snapshot), clockForTimeline(name), true, current, durations());
  refreshers.add(refresh);
  return {
    get data() {
      return view;
    },
    get source() {
      return source.data;
    },
    load: (query, observe) => {
      cachedSnap = null;
      return source.load(query, observe);
    },
    refresh,
    sourceSnapshot: source.snapshot,
    restoreSource: (snap) => {
      cachedSnap = null;
      source.restore(snap);
    },
    editSource: (change) => {
      cachedSnap = null;
      source.edit(change);
    },
    edit: (change, inputClock) => {
      cachedSnap = null;
      source.edit(changeSource(change, inputClock));
    },
    preview: (change, inputClock) => source.preview(changeSource(change, inputClock)),
    previewFrom: (snapshot, change) => {
      if (source.data === null) return;
      const clock = clockForTimeline(name) as SoundClock;
      const dur = durations();
      const nextView = parseSnap(snapshot);
      change(nextView);
      const soundIdentity = name === "sound" && isIdentitySoundClock(clock, nextView);
      const raw = soundIdentity
        ? clonePlain(nextView)
        : mapTimeline(name, nextView, clock, true, source.data, dur, clock);
      if (soundIdentity) pendingView = { data: nextView, clock };
      try {
        source.preview(
          (data) => {
            if (data !== raw) copyInto(data, raw);
          },
          () => raw,
        );
      } finally {
        pendingView = null;
      }
    },
    snapshot: () => JSON.stringify(view),
    restore: (snap) => {
      const restored = sourceFromView(snap, source.data);
      cachedSnap = null;
      source.restore(JSON.stringify(restored));
    },
  };
};
