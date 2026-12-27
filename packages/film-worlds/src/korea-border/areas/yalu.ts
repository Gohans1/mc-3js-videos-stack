import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { ATMOSPHERE } from "../lighting";
import { car, type CarKind, model } from "../models";
import type { Extra } from "../people";
import { boat } from "../things/shared";
import { YALU, brokenBridge, dandongSkyline, friendshipBridge, hills, promenade, riverMirror, road, sinuiju, tourBoat } from "../things/yalu";

// The shared sunset look is tuned for the whole world; Yalu's river mirror doubles the sky
// brightness, so its sunset is held a little lower to keep the sky from clipping.
const YALU_SUNSET = {
  ...ATMOSPHERE.yalu.outside.sunset,
  sky: { ...(ATMOSPHERE.yalu.outside.sunset.sky ?? { file: "sky/sunset.hdr", strength: 0.46 }), strength: 0.38 },
  haze: { colour: "#b07a60", density: 0.0016 },
};

export const YALU_SPEC: AreaSpec = {
  name: "yalu",
  room: { min: [-300, 0, -320], max: [300, 115, 150] },
  eye: [0, 2.0, 42],
  spacing: 40,
  near: 0.15,
  far: 6000,
  exposure: { ...ATMOSPHERE.yalu.exposure, sunset: 0.76 },
  live: { centre: [0, 0, -40], radius: 260 },
  outside: { ...ATMOSPHERE.yalu.outside, sunset: YALU_SUNSET },
};

const PARKED: readonly (readonly [CarKind, string, number, number, number])[] = [
  ["sedan", "#c9cbcd", -74, 61.7, Math.PI / 2],
  ["suv", "#e6e4de", -46, 61.7, Math.PI / 2],
  ["sedan", "#1e2124", -2, 61.7, Math.PI / 2],
  ["pickup", "#2f4f7a", 34, 61.7, Math.PI / 2],
  ["suv", "#4a4e52", 66, 61.7, Math.PI / 2],
  ["sedan", "#8a2a24", 98, 61.7, Math.PI / 2],
  ["suv", "#e6e4de", 132, 61.7, Math.PI / 2],
  ["sedan", "#b8b6b0", -110, 70.2, -Math.PI / 2],
  ["suv", "#2a2d30", -150, 70.2, -Math.PI / 2],
];

export async function yalu(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  promenade(k);
  road(k);
  friendshipBridge(k);
  brokenBridge(k);
  dandongSkyline(k);
  sinuiju(k);
  hills(k);

  // river: planar mirror with procedural current ripples, green-brown body and Fresnel sky/bridge reflections
  const river = riverMirror(680, 128);
  river.position.set(0, YALU.waterY, -20);
  stage.add(river);
  const riverTime = (river.material as THREE.ShaderMaterial).uniforms.uTime!;
  stage.tick((t) => {
    riverTime.value = t;
  });

  // small boats drifting on the river
  k.at(46, YALU.waterY, 20, 0.4, () => boat(k, 0, 0, 0, { length: 6, colour: "paint#3d5a6b" }));
  k.at(-84, YALU.waterY, -30, -0.3, () => boat(k, 0, 0, 0, { length: 7, colour: "paint#5a5a52" }));
  k.at(110, YALU.waterY, -52, 0.15, () => boat(k, 0, 0, 0, { length: 6.2, colour: "paint#4a5a5e" }));

  // cruising tour boat and a speedboat
  const cruise = stage.piece("Yalu tour boat", (b) => tourBoat(b, { length: 16, hull: "paint#e6e2d8", stripe: "paint#b3201c" }), [70, YALU.waterY, -14], 0);
  stage.tick((t) => {
    cruise.position.x = 70 + Math.sin(t * 0.018) * 34;
    cruise.position.y = YALU.waterY + Math.sin(t * 0.8) * 0.035;
    cruise.rotation.z = Math.sin(t * 0.6) * 0.008;
    cruise.rotation.y = Math.cos(t * 0.018) * 0.03;
  });
  const speed = stage.piece("Speedboat", (b) => boat(b, 0, 0, 0, { length: 5.6, colour: "paint#3d5a6b" }), [-70, YALU.waterY, -8], 0.2);
  stage.tick((t) => {
    speed.position.x = -70 + Math.sin(t * 0.035 + 1) * 25;
    speed.position.z = -8 + Math.sin(t * 0.05) * 4;
    speed.position.y = YALU.waterY + Math.sin(t * 1.3) * 0.05;
    speed.rotation.y = 0.2 + Math.cos(t * 0.035 + 1) * 0.25;
  });

  // parked cars and a bus along the riverside road
  for (const [kind, colour, x, z, ry] of PARKED) stage.put(await car(kind, colour), [x, -0.12, z], ry);
  stage.put(await model("bus", 3.2), [152, -0.12, 70.2], -Math.PI / 2);

  return stage.finish(renderer, YALU_SPEC, { ...opts, baked: false });
}

export const YALU_EXTRAS: readonly Extra[] = [
  // Chinese promenade: guide and tourists looking across at Sinuiju
  { role: "touristGuide", at: [-2.6, 0, 43.6], yaw: Math.PI, act: "talk", cues: [{ t: 0, at: [-2.6, 0, 43.6], yaw: Math.PI, act: "talk" }, { t: 5, at: [-2.6, 0, 43.6], yaw: Math.PI * 0.92, act: "arms" }, { t: 10, at: [-2.6, 0, 43.6], yaw: Math.PI * 1.05, act: "talk" }] },
  { role: "chineseTourist", at: [1.2, 0, 42.2], yaw: Math.PI * 0.86, act: "phone" },
  { role: "chineseTouristTwo", at: [-4.4, 0, 42.3], yaw: Math.PI * 1.1, act: "stand", cues: [{ t: 0, at: [-4.4, 0, 42.3], yaw: Math.PI * 1.1, act: "stand" }, { t: 6, at: [-4.4, 0, 42.3], yaw: Math.PI * 1.1, act: "arms" }, { t: 12, at: [-4.4, 0, 42.3], yaw: Math.PI * 1.1, act: "stand" }] },
  { role: "chineseTouristThree", at: [3.8, 0, 41.7], yaw: Math.PI * 0.95, act: "phone" },
  { role: "chineseTouristFour", at: [-6.8, 0, 43.0], yaw: Math.PI * 1.22, act: "talk" },
  { role: "chineseTouristFive", at: [8.6, 0, 42.8], yaw: Math.PI * 0.8, act: "stand" },
  { role: "child", at: [2.5, 0, 43.2], yaw: Math.PI, act: "stand" },
  // seated on a bench
  { role: "chineseTouristTwo", at: [3.6, 0, 43.35], yaw: Math.PI, act: "sit" },
  { role: "chineseTourist", at: [4.5, 0, 43.35], yaw: Math.PI, act: "chat" },
  // ticket booth and bridge entrance
  { role: "chineseTouristFour", at: [25.6, 0, 45.7], yaw: Math.PI, act: "reach" },
  { role: "checkpointOfficer", at: [17.2, 0, 42.2], yaw: 0, act: "stand" },
  // boatman on the moored tour boat
  { role: "boatman", at: [-50, -1.3, 31.6], yaw: Math.PI / 2, act: "stand", cues: [{ t: 0, at: [-50, -1.3, 31.6], yaw: Math.PI / 2, act: "stand" }, { t: 7, at: [-50, -1.3, 31.6], yaw: Math.PI / 2, act: "reach" }, { t: 12, at: [-50, -1.3, 31.6], yaw: Math.PI / 2, act: "stand" }] },
  // KPA guards on the far bank
  { role: "kpaSoldier", at: [-12.5, 0, -91.0], yaw: 0, act: "stand" },
  { role: "kpaSoldierTwo", at: [-22.8, 0, -103.4], yaw: 0.3, act: "stand" },
  // a North Korean villager walking the riverside road
  { role: "northVillager", at: [30, 0, -86.5], yaw: Math.PI / 2, act: "walk", cues: [{ t: 0, at: [30, 0, -86.5], yaw: Math.PI / 2, act: "walk" }, { t: 24.5, at: [52, 0, -86.5], yaw: Math.PI / 2, act: "stand" }] },
];
