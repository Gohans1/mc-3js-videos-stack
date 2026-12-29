import { EASES } from "film-stage/camera";
import * as THREE from "three";

import type { StationName } from "./layout";
import type { BoardText } from "./sets/signs";
import data from "./staging.json";

interface Timed {
  t: number;
}
export interface Move extends Timed {
  at: [number, number];
  yaw: number;
  over?: number;
}
export interface Staging {
  stations: Partial<Record<StationName, Move[]>>;
  fill: Record<string, (Timed & { amount: number })[]>;
  plate: (Timed & { size: "plate" | "smallPlate" | "saucer" })[];
  boards: Record<string, (Timed & BoardText)[]>;
  props: Record<string, (Timed & { on: boolean; at?: [number, number, number]; yaw?: number })[]>;
  bowls: (Timed & { count: number })[];
  doors: (Timed & { amount: number })[];
}
export const STAGING = data as unknown as Staging;
export const stagedWith = (own: Partial<Staging> = {}): Staging => ({
  ...STAGING,
  ...own,
  stations: { ...STAGING.stations, ...own.stations },
  fill: { ...STAGING.fill, ...own.fill },
  boards: { ...STAGING.boards, ...own.boards },
  props: { ...STAGING.props, ...own.props },
});

export const held = <T extends Timed>(keys: T[] | undefined, t: number): T | undefined => {
  let now = keys?.[0];
  for (const k of keys ?? []) if (k.t <= t) now = k;
  return now;
};

export const ramp = (keys: (Timed & { amount: number })[] | undefined, t: number, rest = 1) => {
  if (!keys?.length) return rest;
  const i = keys.findLastIndex((k) => k.t <= t);
  if (i < 0) return keys[0]!.amount;
  const [a, b] = [keys[i]!, keys[i + 1]];
  return b ? THREE.MathUtils.lerp(a.amount, b.amount, (t - a.t) / Math.max(1e-6, b.t - a.t)) : a.amount;
};

export const slide = (keys: Move[], t: number) => {
  const i = Math.max(0, keys.findLastIndex((k) => k.t <= t));
  const [to, from] = [keys[i]!, keys[i - 1] ?? keys[i]!];
  const u = to.over ? EASES.smooth(THREE.MathUtils.clamp((t - to.t) / to.over, 0, 1)) : 1;
  return {
    x: THREE.MathUtils.lerp(from.at[0], to.at[0], u),
    z: THREE.MathUtils.lerp(from.at[1], to.at[1], u),
    yaw: THREE.MathUtils.lerp(from.yaw, to.yaw, u),
  };
};
