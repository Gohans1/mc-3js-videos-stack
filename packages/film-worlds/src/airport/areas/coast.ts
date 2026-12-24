import type * as THREE from "three";

import { type Area, type AreaSpec, type Daylight, OUTSIDE, type SkyLight, Stage } from "../area";
import { city } from "../things/city";

/** The town, its bay and the airport from the air: for cameras from 250 m up. Nothing here is meant to be seen from the street. */
const HAZE: Record<Daylight, { colour: string; density: number }> = {
  day: { colour: "#a4b6c6", density: 0.00006 },
  sunset: { colour: "#8f8290", density: 0.00004 },
  night: { colour: "#090d15", density: 0.00006 },
};

export const COAST_SPEC: AreaSpec = {
  name: "coast",
  room: { min: [-3000, 0, -3000], max: [3000, 1500, 3000] },
  eye: [0, 700, -900],
  spacing: 3000,
  near: 2,
  far: 45000,
  exposure: { day: 0.85, sunset: 1.1, night: 3.2 },
  live: { centre: [0, 0, 900], radius: 2600 },
  outside: Object.fromEntries(Object.entries(OUTSIDE).map(([d, sky]) => [d, { ...sky, haze: HAZE[d as Daylight] }])) as Record<Daylight, SkyLight>,
};

/** Lit by sun and sky alone, so there is no light map to bake. */
export async function coastline(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}): Promise<Area> {
  const stage = new Stage();
  const town = city({ day: 0, sunset: 0.35, night: 1 }[opts.daylight ?? "day"]);
  stage.add(town.group);
  stage.tick(town.update);
  return stage.finish(renderer, COAST_SPEC, { ...opts, baked: false });
}
