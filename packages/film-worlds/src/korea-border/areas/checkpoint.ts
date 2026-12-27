import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { ATMOSPHERE } from "../lighting";
import { car } from "../models";
import type { Extra } from "../people";
import {
  boomGate,
  bush,
  CK,
  canopy,
  clutter,
  cornPlant,
  flagArea,
  guardBooth,
  patrolKit,
  perimeter,
  poplar,
  registerPrints,
  road,
  sandbagPost,
  signs,
  terrain,
  utilityLine,
} from "../things/checkpoint";
import { reeds } from "../things/shared";

export const CHECKPOINT_SPEC: AreaSpec = {
  name: "checkpoint",
  room: { min: [-90, 0, -90], max: [90, 32, 90] },
  eye: [0, 1.7, 22],
  spacing: 14,
  near: 0.08,
  far: 5000,
  exposure: ATMOSPHERE.checkpoint.exposure,
  live: { centre: [0, 0, 0], radius: 90 },
  outside: ATMOSPHERE.checkpoint.outside,
};

export async function checkpoint(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  registerPrints();
  const stage = new Stage();
  const k = stage.kit;

  terrain(k);
  road(k);
  signs(k);
  utilityLine(k);
  perimeter(k);
  flagArea(k, CK.flag.x, CK.flag.z, CK.flag.h);
  guardBooth(k, CK.booth.x, CK.booth.z);
  canopy(k, CK.canopy.x, CK.canopy.z);
  sandbagPost(k, CK.sandbag.x, CK.sandbag.z);
  clutter(k);

  // boom gates: outbound lane at the gate, inbound lane a few metres back, and the border road closed behind
  boomGate(k, 4.75, CK.gateZ, Math.PI, 3.9, { catchAt: 4.03 });
  boomGate(k, -4.75, CK.inboundZ, 0, 3.9, { catchAt: 4.03 });

  // tilled soil under the corn fields
  for (const f of [CK.cornL, CK.cornR]) k.floor("dirt#5a4a38", f.x0 - 0.5, f.z0 - 0.5, f.x1 + 0.5, f.z1 + 0.5, 0.014);
  cornField(stage, CK.cornL, 101);
  cornField(stage, CK.cornR, 202);

  // poplars along the field edges and on the low hills
  const trees: [number, number, number][] = [
    [-41.5, 6, 10.5], [-41.8, -3, 9.2], [-41.2, -12, 11.4], [-41.6, -22, 10.2], [-41.4, -32, 11.8], [-41.8, -42, 9.8],
    [41.5, 5, 10.8], [41.8, -5, 9.6], [41.2, -15, 11.2], [41.6, -25, 10.4], [41.4, -35, 11.6], [41.8, -43, 9.4],
    [-24, -52, 11.5], [-16, -60, 10.2], [-30, -66, 12.4], [22, -54, 11.2], [15, -63, 10.6], [31, -69, 12.8],
    [-12.2, -17.6, 8.6], [13.2, -17.8, 9.2], [-12.6, 24.5, 9.8], [13.4, 24.0, 9.4],
  ];
  for (const [i, [x, z, h]] of trees.entries()) poplar(k, x, z, h, 300 + i * 13);

  // bushes along the fences, ditch and field edges
  const rand = mulberry32(77);
  for (let z = -15; z <= 25; z += 2.3) {
    bush(k, CK.fenceL - 0.55 + (rand() - 0.5) * 0.4, 0, z + (rand() - 0.5) * 0.8, 0.32 + rand() * 0.26, Math.round(z * 10) + 1, "grass#46592f", 1);
    bush(k, CK.fenceR + 0.55 + (rand() - 0.5) * 0.4, 0, z + (rand() - 0.5) * 0.8, 0.3 + rand() * 0.26, Math.round(z * 10) + 2, "grass#4a5e32", 1);
  }
  for (let z = -15; z <= 24; z += 2.9) bush(k, -7.75 + (rand() - 0.5) * 0.3, 0, z + (rand() - 0.5) * 0.9, 0.2 + rand() * 0.18, Math.round(z * 10) + 3, "grass#4f6234", 0);
  for (let x = -13; x <= 14; x += 2.4) if (Math.abs(x) > 6) bush(k, x + (rand() - 0.5) * 0.7, 0, CK.fenceBack - 0.7, 0.3 + rand() * 0.24, Math.round(x * 10) + 4, "grass#46592f", 1);
  for (let z = -42; z <= 6; z += 3.1) {
    bush(k, CK.cornL.x1 + 0.5 + (rand() - 0.5) * 0.5, 0, z + (rand() - 0.5) * 1.2, 0.28 + rand() * 0.22, Math.round(z * 10) + 5, "grass#4a5e32", 0);
    bush(k, CK.cornR.x0 - 0.5 + (rand() - 0.5) * 0.5, 0, z + (rand() - 0.5) * 1.2, 0.28 + rand() * 0.22, Math.round(z * 10) + 6, "grass#4a5e32", 0);
  }
  // weeds along the right verge and the ditch
  for (const [x, z, w, d, n, seed] of [[-7.1, 12, 0.5, 2.2, 14, 5], [-7.1, 2.5, 0.5, 2.6, 16, 6], [-7.1, -7, 0.5, 2.4, 14, 7], [11.5, 14, 1.6, 2.2, 18, 8], [12.4, 6.2, 1.4, 1.8, 14, 9]] as const)
    reeds(k, x, z, 0, w, d, n, seed);

  // vehicles
  const suv = await car("suv", "#e9e9e2");
  stage.put(suv, [CK.suv.x, 0.03, CK.suv.z], CK.suv.ry, "Patrol SUV");
  stage.piece("Patrol light bar", (b) => patrolKit(b), [CK.suv.x, 0.03, CK.suv.z], CK.suv.ry);
  const pickup = await car("pickup", "#4d5a40");
  stage.put(pickup, [CK.pickup.x, 0.02, CK.pickup.z], CK.pickup.ry, "Patrol pickup");

  return stage.finish(renderer, CHECKPOINT_SPEC, { ...opts, baked: false });
}

function cornField(stage: Stage, field: { x0: number; x1: number; z0: number; z1: number }, seed: number) {
  const rand = mulberry32(seed);
  const spots: [number, number, number, number][][] = [[], [], []];
  const rowGap = 0.72;
  for (let x = field.x0 + 0.35; x < field.x1; x += rowGap) {
    for (let z = field.z0 + 0.3; z < field.z1; z += z < -14 ? 0.78 : 0.46) {
      const px = x + (rand() - 0.5) * 0.1;
      const pz = z + (rand() - 0.5) * 0.16;
      spots[Math.floor(rand() * 3)]!.push([px, 0, pz, rand() * Math.PI * 2]);
    }
  }
  const heights = [1.95, 2.2, 2.4];
  spots.forEach((places, i) => {
    if (places.length) stage.repeat(`Corn ${i + 1}`, (b) => cornPlant(b, heights[i]!, 11 + i * 7), places);
  });
}

export const CHECKPOINT_EXTRAS: readonly Extra[] = [
  { role: "plaSoldier", at: [1.9, 1.55], yaw: 0.12, act: "stand" },
  { role: "plaSoldierTwo", at: [-5.15, -2.3], yaw: 0.55, act: "stand" },
  { role: "checkpointOfficer", at: [5.25, 2.75], yaw: -0.75, act: "stand" },
  { role: "chineseDriver", at: [CK.suv.x + 0.38, 0.45, CK.suv.z - 0.25], yaw: 0, act: "drive" },
  { role: "chineseFarmer", at: [-15.2, 1.8], yaw: 1.35, act: "stand" },
];
