import { roundNum } from "./materials.ts";
import { matchesEventFilter } from "./play.ts";
import type { BodyTrackData, EventFilter, PhysicsTrack } from "./types.ts";

export interface RestScoreOptions {
  maxRestAt?: number;
  targetY?: number;
  restWeight?: number;
  yWeight?: number;
}

export interface SweepEntry<T, S> {
  candidate: T;
  result: S;
  score: number;
  index: number;
}

export interface SweepResult<T, S> {
  best: SweepEntry<T, S>;
  results: SweepEntry<T, S>[];
}

export function shiftTrack(track: PhysicsTrack, deltaS: number): PhysicsTrack {
  const bodies: Record<string, BodyTrackData> = {};
  for (const [name, body] of Object.entries(track.bodies)) {
    bodies[name] = {
      ...body,
      poses: [...body.poses],
      restAt: body.restAt === null ? null : roundNum(body.restAt + deltaS, 4),
    };
  }
  const events = track.events.map((ev) => ({
    ...ev,
    t: roundNum(ev.t + deltaS, 4),
    pos: [...ev.pos] as [number, number, number],
  }));
  return {
    ...track,
    duration: Math.max(0, roundNum(track.duration + deltaS, 5)),
    timeOffset: roundNum((track.timeOffset ?? 0) + deltaS, 5),
    bodies,
    events,
  };
}

export function landOn(
  track: PhysicsTrack,
  targetTime: number,
  filter?: EventFilter,
): PhysicsTrack {
  const sorted = [...track.events].sort((a, b) => a.t - b.t);
  const match = sorted.find((ev) => matchesEventFilter(ev, filter));
  if (!match) {
    throw new Error("landOn: no physics event matched filter");
  }
  const delta = targetTime - match.t;
  return shiftTrack(track, delta);
}

export function scoreRestTarget(
  body: BodyTrackData | undefined,
  targetXZ: readonly [number, number],
  opts?: RestScoreOptions,
): number {
  if (!body || body.poses.length < 7) return Infinity;
  const last = body.poses.length - 7;
  const x = body.poses[last]!;
  const y = body.poses[last + 1]!;
  const z = body.poses[last + 2]!;
  let err = Math.hypot(x - targetXZ[0], z - targetXZ[1]);
  if (opts?.targetY !== undefined) {
    err += Math.abs(y - opts.targetY) * (opts.yWeight ?? 1);
  }
  if (opts?.maxRestAt !== undefined) {
    const restWeight = opts.restWeight ?? 10;
    if (body.restAt === null) {
      err += 100 * restWeight;
    } else if (body.restAt > opts.maxRestAt) {
      err += (body.restAt - opts.maxRestAt) * restWeight;
    }
  }
  return err;
}

export async function sweep<T, S>(
  candidates: readonly T[],
  run: (candidate: T, index: number) => Promise<S> | S,
  score: (result: S, candidate: T, index: number) => number,
): Promise<SweepResult<T, S>> {
  if (candidates.length === 0) {
    throw new Error("sweep: candidates array must not be empty");
  }
  const results: SweepEntry<T, S>[] = [];
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index]!;
    const result = await run(candidate, index);
    const val = score(result, candidate, index);
    results.push({ candidate, result, score: val, index });
  }
  results.sort((a, b) => a.score - b.score || a.index - b.index);
  return {
    best: results[0]!,
    results,
  };
}
