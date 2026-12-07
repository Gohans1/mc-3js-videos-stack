import { r3 } from "../core/time";

export const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
export const FREEZE_PRESETS = [0.25, 0.5, 1, 2] as const;
export const EASE_PRESETS = [
  { id: "linear", label: "Linear" },
  { id: "smooth", label: "Smooth" },
  { id: "in", label: "Ease In" },
  { id: "out", label: "Ease Out" },
] as const;

export type BatchSpeedMode = "set" | "scale";

export interface ScaledSpan {
  from: number;
  to: number;
  duration: number;
  clamped: boolean;
}

const clampRate = (v: number) => Math.max(0.1, Math.min(10, v));

export function scaleSpanBySpeed(
  from: number,
  to: number,
  speedFactor: number,
  maxEnd: number,
  minLen = 1 / 30,
): ScaledSpan {
  const rate = clampRate(Number.isFinite(speedFactor) ? speedFactor : 1);
  const baseDuration = Math.max(minLen, to - from);
  const rawDuration = baseDuration / rate;
  const maxDuration = Math.max(minLen, maxEnd - from);
  const duration = Math.max(minLen, Math.min(maxDuration, rawDuration));
  const exactReset = Math.abs(rate - 1) < 1e-6 && to <= maxEnd + 1e-6 && to - from >= minLen - 1e-6;
  const nextFrom = r3(from);
  const nextTo = exactReset ? r3(to) : r3(from + duration);
  const actualDuration = r3(Math.max(minLen, nextTo - nextFrom));
  const clamped = rawDuration > maxDuration + 1e-6 || rawDuration < minLen - 1e-6;
  return { from: nextFrom, to: nextTo, duration: actualDuration, clamped };
}

export function scaleGroupSpansBySpeed(
  items: readonly { from: number; to: number }[],
  speedFactor: number,
  timelineEnd: number,
  minLen = 1 / 30,
): { from: number; to: number; duration: number }[] {
  if (!items.length) return [];
  const rate = clampRate(Number.isFinite(speedFactor) ? speedFactor : 1);
  if (Math.abs(rate - 1) < 1e-6) {
    return items.map((it) => ({
      from: r3(it.from),
      to: r3(it.to),
      duration: r3(Math.max(minLen, it.to - it.from)),
    }));
  }
  const t0 = Math.min(...items.map((it) => it.from));
  const maxTo = Math.max(...items.map((it) => it.to));
  const groupSpan = Math.max(minLen, maxTo - t0);
  const maxScale = Math.max(0.1, Math.max(minLen, timelineEnd - t0) / groupSpan);
  const scale = Math.min(1 / rate, maxScale);
  return items.map((it) => {
    const nextFrom = r3(Math.max(0, t0 + (it.from - t0) * scale));
    const nextDur = Math.max(minLen, (it.to - it.from) * scale);
    const nextTo = r3(Math.min(timelineEnd, nextFrom + nextDur));
    return {
      from: nextFrom,
      to: nextTo,
      duration: r3(Math.max(minLen, nextTo - nextFrom)),
    };
  });
}

export function scaleKeyTimesBySpeed(
  baseTimes: readonly number[],
  speedFactor: number,
  maxEnd: number,
): number[] {
  if (baseTimes.length <= 1) return baseTimes.map(r3);
  const rate = clampRate(Number.isFinite(speedFactor) ? speedFactor : 1);
  if (Math.abs(rate - 1) < 1e-6) return baseTimes.map(r3);
  const t0 = Math.min(...baseTimes);
  const tMax = Math.max(...baseTimes);
  const span = tMax - t0;
  if (span <= 1e-6) return baseTimes.map(r3);
  const maxScale = Math.max(0, (maxEnd - t0) / span);
  const scale = Math.min(1 / rate, maxScale);
  return baseTimes.map((t) => r3(Math.max(0, t0 + (t - t0) * scale)));
}

export function scaleRowKeyTimesBySpeed(
  rowTimes: readonly number[],
  selectedIndices: readonly number[],
  speedFactor: number,
  timelineEnd: number,
  minGap = 1 / 30,
  originOverride?: number,
): Map<number, number> {
  const result = new Map<number, number>();
  const sortedIdx = [...new Set(selectedIndices)]
    .filter((i) => i >= 0 && i < rowTimes.length)
    .sort((a, b) => a - b);
  if (!sortedIdx.length) return result;
  const rate = clampRate(Number.isFinite(speedFactor) ? speedFactor : 1);
  if (Math.abs(rate - 1) < 1e-6) {
    for (const i of sortedIdx) result.set(i, r3(rowTimes[i]!));
    return result;
  }

  const runs: number[][] = [];
  for (const idx of sortedIdx) {
    const last = runs.at(-1);
    if (last && last.at(-1)! + 1 === idx) last.push(idx);
    else runs.push([idx]);
  }

  const origin = originOverride ?? rowTimes[sortedIdx[0]!]!;
  for (const run of runs) {
    const first = run[0]!;
    const last = run.at(-1)!;
    const prevUnselected = first > 0 ? rowTimes[first - 1]! : null;
    const nextUnselected = last + 1 < rowTimes.length ? rowTimes[last + 1]! : null;
    const prevBound = prevUnselected ?? 0;
    const nextBound = nextUnselected ?? timelineEnd;
    const available = nextBound - prevBound;
    if (available <= 1e-6) {
      for (const idx of run) result.set(idx, r3(rowTimes[idx]!));
      continue;
    }
    const effectiveGap = Math.min(minGap, available / (run.length + 1));
    const lo = prevUnselected !== null ? prevUnselected + effectiveGap : 0;
    const hi = nextUnselected !== null ? nextUnselected - effectiveGap : timelineEnd;

    const rawTargets = run.map((idx) => origin + (rowTimes[idx]! - origin) / rate);
    let minTarget = rawTargets[0]!;
    let maxTarget = rawTargets.at(-1)!;
    const baseFirst = rowTimes[first]!;
    const baseLast = rowTimes[last]!;

    let nextTimes: number[];
    if (minTarget >= lo - 1e-9 && maxTarget <= hi + 1e-9) {
      nextTimes = rawTargets;
    } else if (run.length === 1) {
      nextTimes = [Math.max(lo, Math.min(hi, rawTargets[0]!))];
    } else if (origin <= baseFirst + 1e-9 && baseFirst >= lo - 1e-9 && baseLast > origin + 1e-6) {
      const maxScale = Math.max(0, (hi - origin) / (baseLast - origin));
      const minScale = prevUnselected !== null && baseFirst > origin + 1e-6
        ? Math.max(0, (lo - origin) / (baseFirst - origin))
        : 0;
      const scale = Math.max(minScale, Math.min(1 / rate, maxScale));
      nextTimes = run.map((idx) => Math.max(lo, Math.min(hi, origin + (rowTimes[idx]! - origin) * scale)));
    } else {
      minTarget = Math.max(lo, Math.min(hi, minTarget));
      maxTarget = Math.max(minTarget, Math.min(hi, maxTarget));
      const span = Math.max(1e-6, baseLast - baseFirst);
      nextTimes = run.map((idx) => minTarget + ((rowTimes[idx]! - baseFirst) / span) * (maxTarget - minTarget));
    }

    for (let j = 0; j < run.length; j++) {
      let t = r3(Math.max(lo, Math.min(hi, nextTimes[j]!)));
      t = Math.max(prevBound, Math.min(nextBound, t));
      if (j > 0) {
        const prevT = result.get(run[j - 1]!)!;
        if (t < prevT) t = prevT;
      }
      result.set(run[j]!, t);
    }
  }
  return result;
}

export function scaleSpeedValue<
  T extends {
    rate?: number;
    curve?: [number, number][];
    handles?: [number, number][];
    cuts?: Record<string, [number, number]>;
  },
>(
  speed: T | undefined,
  factor: number,
):
  | { rate: number }
  | (Omit<T, "curve" | "handles" | "cuts"> & {
      curve: [number, number][];
      handles?: [number, number][];
      cuts?: Record<string, [number, number]>;
    })
  | null {
  const f = clampRate(Number.isFinite(factor) ? factor : 1);
  if (!speed) {
    return Math.abs(f - 1) < 1e-4 ? null : { rate: r3(f) };
  }
  if (typeof speed.rate === "number") {
    const nextRate = r3(clampRate(speed.rate * f));
    return Math.abs(nextRate - 1) < 1e-4 ? null : { rate: nextRate };
  }
  if (Array.isArray(speed.curve)) {
    const cloned = structuredClone(speed);
    const nextCurve: [number, number][] = cloned.curve!.map(([x, y]) => [
      x,
      r3(clampRate(y * f)),
    ]);
    const nextHandles: [number, number][] | undefined = Array.isArray(cloned.handles)
      ? cloned.handles.map(([h0, h1]) => [r3(clampRate(h0 * f)), r3(clampRate(h1 * f))])
      : undefined;
    const nextCuts: Record<string, [number, number]> | undefined =
      cloned.cuts && typeof cloned.cuts === "object"
        ? Object.fromEntries(
            Object.entries(cloned.cuts).map(([k, [a, b]]) => [
              k,
              [r3(clampRate(a * f)), r3(clampRate(b * f))] as [number, number],
            ]),
          )
        : undefined;
    return {
      ...cloned,
      curve: nextCurve,
      ...(nextHandles ? { handles: nextHandles } : {}),
      ...(nextCuts ? { cuts: nextCuts } : {}),
    };
  }
  return Math.abs(f - 1) < 1e-4 ? null : { rate: r3(f) };
}

export interface BatchAudioClipInput {
  id: string;
  track: string;
  from: number;
  to: number;
  rate: number;
  selected: boolean;
  locked: boolean;
}

export interface BatchAudioClipChange {
  id: string;
  nextFrom: number;
  nextTo: number;
  nextRate: number;
  durationDelta: number;
}

export type BatchAudioRetimePlan =
  | {
      ok: true;
      changes: BatchAudioClipChange[];
      shiftedTrailing: { id: string; delta: number }[];
      skippedLocked: number;
    }
  | {
      ok: false;
      reason: string;
      blockedId: string;
      skippedLocked: number;
    };

export function planBatchAudioRetime(
  clips: readonly BatchAudioClipInput[],
  opts: {
    mode: BatchSpeedMode;
    value: number;
    ripple: boolean;
    lengthOf?: (clip: BatchAudioClipInput, nextRate: number, nextFrom: number) => number;
    minRate?: number;
    maxRate?: number;
    touchEps?: number;
  },
): BatchAudioRetimePlan {
  const minRate = opts.minRate ?? 0.1;
  const maxRate = opts.maxRate ?? 10;
  const touchEps = opts.touchEps ?? 0.02;
  const skippedLocked = clips.filter((c) => c.selected && c.locked).length;
  const editableIds = new Set(clips.filter((c) => c.selected && !c.locked).map((c) => c.id));
  if (!editableIds.size) {
    return { ok: true, changes: [], shiftedTrailing: [], skippedLocked };
  }

  const byTrack = new Map<string, BatchAudioClipInput[]>();
  for (const clip of clips) {
    const list = byTrack.get(clip.track);
    if (list) list.push(clip);
    else byTrack.set(clip.track, [clip]);
  }

  const changes: BatchAudioClipChange[] = [];
  const shiftedTrailing: { id: string; delta: number }[] = [];

  for (const trackClips of byTrack.values()) {
    if (!trackClips.some((c) => editableIds.has(c.id))) continue;
    const sorted = [...trackClips].sort((a, b) => a.from - b.from || a.to - b.to);

    if (!opts.ripple) {
      const planned: { id: string; from: number; to: number; editable: boolean }[] = [];
      for (const c of sorted) {
        if (!editableIds.has(c.id)) {
          planned.push({ id: c.id, from: c.from, to: c.to, editable: false });
          continue;
        }
        const rawRate = opts.mode === "scale" ? c.rate * opts.value : opts.value;
        const nextRate = Math.max(minRate, Math.min(maxRate, Math.round(rawRate * 10000) / 10000));
        const baseLen = Math.max(1 / 30, c.to - c.from);
        const nextLen = Math.max(
          1 / 30,
          opts.lengthOf ? opts.lengthOf(c, nextRate, c.from) : (baseLen * c.rate) / nextRate,
        );
        const nextFrom = c.from;
        const nextTo = nextFrom + nextLen;
        planned.push({ id: c.id, from: nextFrom, to: nextTo, editable: true });
        changes.push({
          id: c.id,
          nextFrom,
          nextTo,
          nextRate,
          durationDelta: nextLen - baseLen,
        });
      }
      planned.sort((a, b) => a.from - b.from || a.to - b.to);
      for (let i = 1; i < planned.length; i++) {
        const left = planned[i - 1]!;
        const right = planned[i]!;
        if (!left.editable && !right.editable) continue;
        if (left.to > right.from + touchEps) {
          return {
            ok: false,
            reason: "Blocked by next clip — enable Ripple to shift",
            blockedId: left.editable ? left.id : right.id,
            skippedLocked,
          };
        }
      }
    } else {
      let accDelta = 0;
      let prevEnd = -Infinity;
      let prevEditableOrShifted = false;
      for (const c of sorted) {
        if (editableIds.has(c.id)) {
          const rawRate = opts.mode === "scale" ? c.rate * opts.value : opts.value;
          const nextRate = Math.max(minRate, Math.min(maxRate, Math.round(rawRate * 10000) / 10000));
          const nextFrom = Math.max(0, c.from + accDelta);
          const baseLen = Math.max(1 / 30, c.to - c.from);
          const nextLen = Math.max(
            1 / 30,
            opts.lengthOf ? opts.lengthOf(c, nextRate, nextFrom) : (baseLen * c.rate) / nextRate,
          );
          if (prevEditableOrShifted && prevEnd > nextFrom + touchEps) {
            return {
              ok: false,
              reason: "Blocked by previous clip on track",
              blockedId: c.id,
              skippedLocked,
            };
          }
          const nextTo = nextFrom + nextLen;
          accDelta = nextTo - c.to;
          prevEnd = nextTo;
          prevEditableOrShifted = true;
          changes.push({
            id: c.id,
            nextFrom,
            nextTo,
            nextRate,
            durationDelta: nextLen - baseLen,
          });
        } else if (Math.abs(accDelta) > 1e-6) {
          if (c.locked) {
            if (prevEditableOrShifted && prevEnd > c.from + touchEps) {
              return {
                ok: false,
                reason: "Blocked by locked clip on track",
                blockedId: c.id,
                skippedLocked,
              };
            }
            prevEnd = c.to;
            prevEditableOrShifted = false;
          } else {
            const nextFrom = Math.max(0, c.from + accDelta);
            const appliedDelta = nextFrom - c.from;
            if (prevEditableOrShifted && prevEnd > nextFrom + touchEps) {
              return {
                ok: false,
                reason: "Blocked by previous clip on track",
                blockedId: c.id,
                skippedLocked,
              };
            }
            prevEnd = nextFrom + (c.to - c.from);
            prevEditableOrShifted = true;
            if (Math.abs(appliedDelta) > 1e-6) {
              shiftedTrailing.push({ id: c.id, delta: appliedDelta });
            }
          }
        } else {
          prevEnd = c.to;
          prevEditableOrShifted = false;
        }
      }
    }
  }

  return { ok: true, changes, shiftedTrailing, skippedLocked };
}

export function scaleFxByFactor(baseLen: number, baseSpan: number, nextSpan: number): number {
  const ratio = nextSpan / Math.max(1e-6, baseSpan);
  if (Math.abs(ratio - 1) < 1e-6) return r3(baseLen);
  return r3(Math.max(0.05, Math.min(nextSpan, baseLen * ratio)));
}

export function neighborMaxEnd(
  from: number,
  currentEnd: number,
  others: readonly { from: number; to: number }[],
  timelineEnd: number,
): number {
  let limit = timelineEnd;
  for (const other of others) {
    if (other.from >= currentEnd - 0.02 && other.from > from + 1e-4 && other.from < limit) {
      limit = other.from;
    }
  }
  return limit;
}

export interface TextSpanBaseline {
  index: number;
  from: number;
  to: number;
  maxEnd: number;
  inLen?: number;
  outLen?: number;
}

export interface LayerSpanBaseline {
  id: string;
  from: number;
  to: number;
  maxEnd: number;
}

export function applyTextBatchSpeed<
  T extends { from: number; to: number; in?: { len?: number }; out?: { len?: number } },
>(
  items: T[],
  entries: readonly TextSpanBaseline[],
  factor: number,
  opts: { ripple: boolean; timelineEnd: number; minLen: number },
) {
  const clamped = clampRate(factor);
  if (opts.ripple && entries.length > 1) {
    const scaled = scaleGroupSpansBySpeed(entries, clamped, opts.timelineEnd, opts.minLen);
    entries.forEach((entry, idx) => {
      const it = items[entry.index];
      if (!it) return;
      const next = scaled[idx]!;
      const baseSpan = Math.max(opts.minLen, entry.to - entry.from);
      it.from = next.from;
      it.to = next.to;
      if (entry.inLen !== undefined && it.in) {
        it.in = { ...it.in, len: scaleFxByFactor(entry.inLen, baseSpan, next.duration) };
      }
      if (entry.outLen !== undefined && it.out) {
        it.out = { ...it.out, len: scaleFxByFactor(entry.outLen, baseSpan, next.duration) };
      }
    });
    return;
  }
  for (const entry of entries) {
    const it = items[entry.index];
    if (!it) continue;
    const scaled = scaleSpanBySpeed(entry.from, entry.to, clamped, entry.maxEnd, opts.minLen);
    const baseSpan = Math.max(opts.minLen, entry.to - entry.from);
    it.from = scaled.from;
    it.to = scaled.to;
    if (entry.inLen !== undefined && it.in) {
      it.in = { ...it.in, len: scaleFxByFactor(entry.inLen, baseSpan, scaled.duration) };
    }
    if (entry.outLen !== undefined && it.out) {
      it.out = { ...it.out, len: scaleFxByFactor(entry.outLen, baseSpan, scaled.duration) };
    }
  }
}

export function applyLayerBatchSpeed<T extends { id: string; from: number; to: number }>(
  items: T[],
  entries: readonly LayerSpanBaseline[],
  factor: number,
  opts: { ripple: boolean; timelineEnd: number; minLen: number },
) {
  const clamped = clampRate(factor);
  if (opts.ripple && entries.length > 1) {
    const scaled = scaleGroupSpansBySpeed(entries, clamped, opts.timelineEnd, opts.minLen);
    entries.forEach((entry, idx) => {
      const it = items.find((x) => x.id === entry.id);
      if (!it) return;
      it.from = scaled[idx]!.from;
      it.to = scaled[idx]!.to;
    });
    return;
  }
  for (const entry of entries) {
    const it = items.find((x) => x.id === entry.id);
    if (!it) continue;
    const scaled = scaleSpanBySpeed(entry.from, entry.to, clamped, entry.maxEnd, opts.minLen);
    it.from = scaled.from;
    it.to = scaled.to;
  }
}
