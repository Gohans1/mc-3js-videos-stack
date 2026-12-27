import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { ATMOSPHERE } from "../lighting";
import type { Extra } from "../people";
import { flagpole } from "../things/shared";
import {
  bench,
  blueHut,
  bollard,
  cctv,
  cctvPole,
  freedomHouse,
  guardBooth,
  hedge,
  HUT,
  jsaTreeSpots,
  lampPost,
  lowWall,
  mdlMarker,
  panmungak,
  planter,
  plantTrees,
} from "../things/jsa";

export const JSA_SPEC: AreaSpec = {
  name: "jsa",
  room: { min: [-70, 0, -70], max: [70, 30, 70] },
  eye: [0, 1.7, 20],
  spacing: 12,
  near: 0.08,
  far: 3000,
  exposure: ATMOSPHERE.jsa.exposure,
  live: { centre: [0, 0, 0], radius: 70 },
  outside: ATMOSPHERE.jsa.outside,
};

/** Paving joints drawn as thin dark strips on top of a slab. */
function joints(k: Stage["kit"], x0: number, x1: number, z0: number, z1: number, y: number, stepX: number, stepZ: number) {
  for (let x = x0 + stepX; x < x1 - 0.01; x += stepX) k.box("mat#8a867c", 0.035, 0.008, z1 - z0, x, y, (z0 + z1) / 2, { bevel: 0.002 });
  for (let z = z0 + stepZ; z < z1 - 0.01; z += stepZ) k.box("mat#8a867c", x1 - x0, 0.008, 0.035, (x0 + x1) / 2, y, z, { bevel: 0.002 });
}

export async function jsa(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;

  // -------------------------------------------------------------------------
  // Ground: gravel base, lawns, sand, plazas, the MDL slab
  // -------------------------------------------------------------------------
  k.floor("gravel#8a8272", -70, -70, 70, 70, 0);
  // mown lawns on the flanks and behind both buildings
  k.floor("mown#6d7848", -70, -42, -24, 42, 0.012);
  k.floor("mown#6d7848", 24, -42, 70, 42, 0.012);
  k.floor("mown#6d7848", -70, 42, 70, 70, 0.012);
  k.floor("mown#6d7848", -70, -70, 70, -42, 0.012);
  // sand apron around the huts
  k.floor("sand#b3a482", -24, -12, 24, 12, 0.02);
  // south plaza in front of Freedom House and the walkway to the huts
  k.box("concrete#b5b1a7", 44, 0.03, 9.3, 0, 0, 16.65, { bevel: 0.006 });
  joints(k, -22, 22, 12, 21.3, 0.03, 3.67, 2.32);
  k.box("concrete#c0bcb2", 6.4, 0.032, 9.2, 0, 0, 7.4, { bevel: 0.006 });
  joints(k, -3.2, 3.2, 2.8, 12, 0.032, 3.2, 2.3);
  // north plaza in front of Panmungak
  k.box("concrete#a9a69e", 40, 0.03, 12.5, 0, 0, -18.25, { bevel: 0.006 });
  joints(k, -20, 20, -24.5, -12, 0.03, 4, 2.5);

  // the MDL: a 50 cm wide, 5 cm high concrete slab running along x at z = 0
  k.box("concrete#c8c5bc", 124, 0.055, 0.5, 0, 0.02, 0, { bevel: 0.014 });
  for (let x = -60; x <= 60; x += 2.5) k.box("mat#6f6c64", 0.03, 0.006, 0.5, x, 0.074, 0, { bevel: 0.001 });

  // weathering on the paving
  for (const [x, z, w, d, ry] of [
    [-9, 15.5, 5, 3.4, 0.3],
    [8, 18.2, 4.2, 2.8, -0.5],
    [14, 13.8, 3.6, 2.4, 0.9],
    [-15, 19.0, 3.8, 2.6, -0.2],
    [-7, -16.5, 4.6, 3.0, 0.4],
    [9, -20.5, 4.0, 2.6, -0.6],
    [-13, -13.5, 3.4, 2.2, 0.2],
  ] as const) {
    k.stain("stain_grime", w, d, x, z, 0.034, ry);
  }
  for (const [x, z, w, d, ry] of [[-11, 6.5, 6, 4, 0.2], [12, -6.0, 6, 4, -0.3], [2, 8.5, 5, 3.5, 0.1], [-3, -8.5, 5, 3.5, 0.5]] as const) {
    k.stain("stain_slab", w, d, x, z, 0.024, ry);
  }
  for (const [x, z, w, d, ry] of [[-20, 14.5, 4, 5, 0.1], [20, 15.0, 4, 5, -0.1], [-17, -14.5, 4, 5, 0.2], [17, -14.5, 4, 5, -0.2]] as const) {
    k.stain("stain_tyre", w, d, x, z, 0.034, ry);
  }

  // -------------------------------------------------------------------------
  // The three blue conference huts straddling the MDL
  // -------------------------------------------------------------------------
  for (const [i, x] of HUT.xs.entries()) blueHut(k, x, i);

  // -------------------------------------------------------------------------
  // Freedom House (south) and Panmungak (north)
  // -------------------------------------------------------------------------
  freedomHouse(k);
  panmungak(k);

  // -------------------------------------------------------------------------
  // Flagpoles
  // -------------------------------------------------------------------------
  flagpole(k, -23.5, 19.2, 13, "print_un_flag");
  flagpole(k, -20.2, 19.2, 13, "print_drawn_jsa_rok_flag");
  flagpole(k, 20.2, 19.2, 13, "print_drawn_jsa_rok_flag");
  flagpole(k, 23.5, 19.2, 13, "print_un_flag");
  flagpole(k, -18.5, -22.0, 13, "print_kpa_flag");
  flagpole(k, 18.5, -22.0, 13, "print_kpa_flag");

  // -------------------------------------------------------------------------
  // Hedges, low walls, planters, benches, bollards, lamps, cameras, booths
  // -------------------------------------------------------------------------
  hedge(k, -21.0, 20.8, -8.8, 20.8, 0.75, 1.0);
  hedge(k, 8.8, 20.8, 21.0, 20.8, 0.75, 1.0);
  hedge(k, -4.7, 12.6, -4.7, 19.4, 0.62, 0.85);
  hedge(k, 4.7, 12.6, 4.7, 19.4, 0.62, 0.85);
  // side hedges stop either side of the MDL slab so it runs clear between them
  hedge(k, -23.2, -10.4, -23.2, -1.0, 0.95, 1.1);
  hedge(k, -23.2, 1.0, -23.2, 10.4, 0.95, 1.1);
  hedge(k, 23.2, -10.4, 23.2, -1.0, 0.95, 1.1);
  hedge(k, 23.2, 1.0, 23.2, 10.4, 0.95, 1.1);
  hedge(k, -19.6, -23.2, -9.8, -23.2, 0.75, 1.0);
  hedge(k, 9.8, -23.2, 19.6, -23.2, 0.75, 1.0);

  lowWall(k, -35, 22.4, -22.6, 22.4);
  lowWall(k, 22.6, 22.4, 35, 22.4);
  lowWall(k, -35, -24.4, -21.2, -24.4);
  lowWall(k, 21.2, -24.4, 35, -24.4);

  planter(k, -8.8, 19.4);
  planter(k, 8.8, 19.4);
  planter(k, -15.6, 13.6);
  planter(k, 15.6, 13.6);

  bench(k, -15.4, 17.4, Math.PI);
  bench(k, 15.4, 17.4, Math.PI);

  for (const sx of [-1, 1]) for (const z of [13.2, 15.2, 17.2, 19.2]) bollard(k, sx * 3.5, z);
  for (const x of [-18.5, -14.5, 14.5, 18.5]) bollard(k, x, 20.15, 0.75);
  for (const x of [-17.5, -13.5, 13.5, 17.5]) bollard(k, x, -23.85, 0.75);

  // waste bins beside the benches
  for (const sx of [-1, 1]) {
    k.cyl("plastic#2e3236", 0.27, 0.82, sx * 13.4, 0, 17.6, { sides: 14 });
    k.cyl("steel#8a9094", 0.3, 0.07, sx * 13.4, 0.82, 17.6, { sides: 14 });
  }

  lampPost(k, -12.6, 13.0, 0);
  lampPost(k, 12.6, 13.0, 0);
  lampPost(k, -12.6, -13.0, 0);
  lampPost(k, 12.6, -13.0, 0);
  lampPost(k, -21.6, 16.6, Math.PI / 2);
  lampPost(k, 21.6, 16.6, Math.PI / 2);
  lampPost(k, -17.6, -15.6, Math.PI / 2);
  lampPost(k, 17.6, -15.6, Math.PI / 2);

  cctvPole(k, -20.6, 8.2, 2.35);
  cctvPole(k, 20.6, 8.2, -2.35);
  cctvPole(k, -20.6, -8.2, 0.78);
  cctvPole(k, 20.6, -8.2, -0.78);
  cctv(k, -16.15, 16.9, 24.05, Math.PI - 0.35, 0.3);
  cctv(k, 16.15, 16.9, 24.05, Math.PI + 0.35, 0.3);
  cctv(k, -12.4, 12.5, -25.2, 0.3, 0.3);
  cctv(k, 12.4, 12.5, -25.2, -0.3, 0.3);

  guardBooth(k, -21.0, 9.8, Math.PI, "paint#e2e0d8", "paint#33465a");
  guardBooth(k, 21.0, 9.8, Math.PI, "paint#e2e0d8", "paint#33465a");
  guardBooth(k, -19.2, -9.8, 0, "paint#8f9480", "paint#3a4034");
  guardBooth(k, 19.2, -9.8, 0, "paint#8f9480", "paint#3a4034");

  mdlMarker(k, -31, 0, 0);
  mdlMarker(k, 31, 0, Math.PI);
  mdlMarker(k, -47, 0, 0);
  mdlMarker(k, 47, 0, Math.PI);

  // -------------------------------------------------------------------------
  // Trees around the enclave
  // -------------------------------------------------------------------------
  await plantTrees(stage, renderer, jsaTreeSpots());

  return stage.finish(renderer, JSA_SPEC, { ...opts, baked: false });
}

// ---------------------------------------------------------------------------
// Cast: ROK guards on the south side of the huts, KPA guards on the north,
// a ROK officer and a tour group on the south plaza.
// ---------------------------------------------------------------------------

export const JSA_EXTRAS: readonly Extra[] = [
  // ROK JSA guards: dark uniforms, dark navy helmets with a white band, mirrored sunglasses, facing north
  { role: "rokSoldier", at: [-5.55, 1.55], yaw: Math.PI, act: "stand" },
  { role: "rokSoldierTwo", at: [-7.65, 1.55], yaw: Math.PI, act: "stand" },
  { role: "rokSoldier", at: [5.55, 1.55], yaw: Math.PI, act: "stand" },
  { role: "rokSoldierTwo", at: [7.65, 1.55], yaw: Math.PI, act: "stand" },
  { role: "rokSoldier", at: [-19.0, 1.55], yaw: Math.PI, act: "stand" },
  { role: "rokSoldierTwo", at: [19.0, 1.55], yaw: Math.PI, act: "stand" },
  { role: "rokOfficer", at: [3.4, 9.6], yaw: Math.PI, act: "stand" },

  // KPA guards: olive uniforms on the north side, facing south
  { role: "kpaSoldier", at: [-5.55, -1.55], yaw: 0, act: "stand" },
  { role: "kpaSoldierTwo", at: [-7.65, -1.55], yaw: 0, act: "stand" },
  { role: "kpaSoldierThree", at: [5.55, -1.55], yaw: 0, act: "stand" },
  { role: "kpaSoldier", at: [7.65, -1.55], yaw: 0, act: "stand" },
  { role: "kpaSoldierTwo", at: [-19.0, -1.55], yaw: 0, act: "stand" },
  { role: "kpaSoldierThree", at: [19.0, -1.55], yaw: 0, act: "stand" },
  { role: "kpaSoldier", at: [-3.4, -21.8], yaw: 0, act: "stand" },
  { role: "kpaSoldierTwo", at: [3.4, -21.8], yaw: 0, act: "stand" },

  // Tour group on the south plaza, looking at the huts
  { role: "touristGuide", at: [-2.6, 11.3], yaw: 0, act: "talk" },
  { role: "chineseTourist", at: [-4.4, 12.0], yaw: Math.PI - 0.3, act: "stand" },
  { role: "chineseTouristTwo", at: [-2.3, 12.7], yaw: Math.PI + 0.25, act: "phone" },
  { role: "chineseTouristThree", at: [3.3, 11.5], yaw: Math.PI - 0.2, act: "stand" },
  { role: "chineseTouristFour", at: [5.4, 12.9], yaw: Math.PI + 0.4, act: "talk" },
  { role: "chineseTouristFive", at: [2.4, 13.9], yaw: Math.PI - 0.15, act: "phone" },
  { role: "chineseTourist", at: [7.2, 17.6], yaw: Math.PI + 0.5, act: "stand" },
  { role: "chineseTouristThree", at: [-8.0, 17.8], yaw: Math.PI - 0.4, act: "stand" },
];
