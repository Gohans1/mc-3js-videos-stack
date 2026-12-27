import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, OUTSIDE, type SkyHour, type SkyLight, Stage } from "../area";
import { aerial } from "../things/aerial";

const HAZE: Record<SkyHour, { colour: string; density: number }> = {
  day: { colour: "#a4b6c6", density: 0.00006 },
  overcast: { colour: "#8e9194", density: 0.00012 },
  sunset: { colour: "#8f8290", density: 0.00004 },
  night: { colour: "#090d15", density: 0.00006 },
};

export const COAST_SPEC: AreaSpec = {
  name: "coast",
  room: { min: [-3000, 0, -3000], max: [3000, 1500, 3000] },
  eye: [-1415, 350, -1029],
  spacing: 3000,
  near: 2,
  far: 70000,
  exposure: { day: 0.66, overcast: 1.7, sunset: 1.1, night: 1.4 },
  live: { centre: [633, 0, -812], radius: 2200 },
  outside: Object.fromEntries(Object.entries(OUTSIDE).map(([d, sky]) => [d, { ...sky, haze: HAZE[d as SkyHour] }])) as Record<SkyHour, SkyLight>,
};

export async function coastline(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const town = await aerial(opts.daylight === "night" ? 1 : 0, opts.daylight === "sunset");
  town.group.userData.skyLit = true;
  stage.add(town.group);
  stage.tick(town.update);
  return stage.finish(renderer, COAST_SPEC, { ...opts, baked: false });
}
