import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { ATMOSPHERE } from "../lighting";
import { car } from "../models";
import type { Extra } from "../people";
import { barbedWireFence, chainLinkFence, flagpole, guardTower, jerseyBarrier, signPost, woodenWatchtower } from "../things/shared";
import {
  boomGate,
  borderMarker,
  chinaBooth,
  conifer,
  cornPlant,
  createTumenWater,
  cutFenceGap,
  gateLeaf,
  gravelBar,
  heightfield,
  mistCards,
  nkHouse,
  northY,
  onggi,
  pathRibbon,
  poleLine,
  PRINT_TUMEN_SLOGAN,
  reedPatch,
  riverY,
  sloganBoard,
  southY,
  woodStack,
  yardFence,
  type WaterLook,
} from "../things/tumen";

export const TUMEN_SPEC: AreaSpec = {
  name: "tumen",
  room: { min: [-170, 0, -180], max: [170, 60, 120] },
  eye: [0, 1.7, 30],
  spacing: 22,
  near: 0.1,
  far: 7000,
  exposure: ATMOSPHERE.tumen.exposure,
  live: { centre: [0, 0, -10], radius: 170 },
  outside: ATMOSPHERE.tumen.outside,
};

const CORN_H = [2.05, 2.3, 2.55] as const;

const WATER_LOOK: Record<"day" | "sunset" | "night", WaterLook & { mist: string }> = {
  day: { sunDir: [0, 1, 0], sunColour: [2.2, 1.75, 1.3], horizon: "#8f8676", zenith: "#5a6b80", shallow: "#5a5a48", deep: "#2e3a36", foam: "#e9e4d6", mist: "#f2e6d8" },
  sunset: { sunDir: [0, 1, 0], sunColour: [2.6, 1.5, 0.8], horizon: "#a8734e", zenith: "#4e5370", shallow: "#4a4234", deep: "#20282a", foam: "#e6d2bc", mist: "#f0c8a8" },
  night: { sunDir: [0, 1, 0], sunColour: [0, 0, 0], horizon: "#141b26", zenith: "#080c14", shallow: "#0e1418", deep: "#060a0c", foam: "#2a3238", mist: "#1a2028" },
};

function cornField(stage: Stage, x0: number, x1: number, z0: number, z1: number, rowGap: number, plantGap: number, seed: number) {
  const rnd = mulberry32(seed);
  const places: [number, number, number, number][][] = [[], [], []];
  let row = 0;
  for (let z = z0 + rowGap * 0.5; z < z1; z += rowGap, row++) {
    for (let x = x0 + plantGap * 0.5 + (row % 2) * plantGap * 0.18; x < x1; x += plantGap) {
      const v = Math.floor(rnd() * 3);
      places[v]!.push([x + (rnd() - 0.5) * 0.09, 0, z + (rnd() - 0.5) * 0.09, rnd() * Math.PI * 2]);
    }
  }
  for (let v = 0; v < 3; v++) stage.repeat(`Corn ${seed}-${v}`, (k) => cornPlant(k, CORN_H[v]!, seed * 7 + v), places[v]!);
}

function guardHut(k: Stage["kit"], x: number, y: number, z: number, ry: number) {
  k.at(x, y, z, ry, () => {
    k.box("concrete#8a857c", 3.6, 0.4, 3.0, 0, -0.3, 0, { bevel: 0.02 });
    k.box("block#8f8b82", 3.2, 2.5, 2.6, 0, 0.1, 0, { bevel: 0.03 });
    k.box("concrete#8f8a80", 3.7, 0.16, 3.1, 0, 2.6, 0, { bevel: 0.03 });
    k.box("roofTile#44464a", 3.9, 0.1, 3.3, 0, 2.76, 0, { bevel: 0.02 });
    k.box("timber#4a3a2c", 0.95, 1.95, 0.07, -0.6, 0.1, 1.32, { bevel: 0.012 });
    k.box("paint#cfc9b8", 1.0, 0.8, 0.07, 0.7, 1.35, 1.32, { bevel: 0.012 });
    k.box("glassDark#26303a", 0.84, 0.64, 0.05, 0.7, 1.43, 1.34, { bevel: 0.006 });
    k.cyl("rust#6a5a4a", 0.07, 1.3, 1.1, 2.7, -0.7, { sides: 8 });
  });
}

export async function tumen(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;

  // ---------- terrain: river channel, north bank, bare hills, south farmland ----------
  k.geo("mud#6b5b48", heightfield(-170, 170, -15, -7, 68, 4, riverY));
  k.geo("gravel#8f887a", heightfield(-170, 170, -7, 7, 68, 7, riverY));
  k.geo("sand#9a8e78", heightfield(-170, 170, 7, 15, 68, 4, riverY));
  k.geo("field#566040", heightfield(-170, 170, -78, -15, 68, 22, northY));
  k.geo("turf#8a8270", heightfield(-170, 170, -180, -78, 68, 26, northY));
  k.geo("field#5d6648", heightfield(-170, 170, 15, 120, 68, 22, southY));

  // ---------- river: gravel bars, boulders, reeds ----------
  const bars: [number, number, number, number, number][] = [
    [-46, 1.2, 15, 3.6, -0.22],
    [-18, -2.2, 11, 2.8, -0.3],
    [14, 2.4, 13, 3.2, -0.2],
    [44, -1.4, 16, 3.8, -0.24],
    [78, 1.0, 12, 3.0, -0.28],
    [-82, -1.0, 14, 3.4, -0.25],
    [112, 0.5, 15, 3.4, -0.22],
    [-120, 1.5, 13, 3.2, -0.26],
    [150, -1.0, 12, 3.0, -0.25],
  ];
  for (const [i, [x, z, len, wid, top]] of bars.entries()) gravelBar(k, x, z, len, wid, top, 300 + i);

  const reedBeds: [number, number, number, number, number, number][] = [
    [-34, 10.8, 22, 2.2, 70, 1],
    [30, 10.9, 20, 2.0, 60, 2],
    [62, 10.6, 16, 2.4, 50, 3],
    [-70, 10.7, 18, 2.2, 55, 4],
    [-8, 11.0, 8, 1.6, 22, 5],
    [3.0, -11.8, 4.6, 2.4, 34, 6],
    [9.6, -11.8, 4.6, 2.4, 34, 61],
    [-14, -11.4, 14, 2.4, 60, 7],
    [26, -11.5, 16, 2.4, 60, 8],
    [-44, -11.2, 18, 2.2, 55, 9],
    [52, -11.4, 16, 2.4, 50, 10],
    [-76, -11.3, 18, 2.2, 50, 11],
    [86, -11.4, 16, 2.2, 45, 12],
  ];
  for (const [x, z, w, d, n, seed] of reedBeds) reedPatch(k, x, z, w, d, n, seed);

  // ---------- Chinese side: border road, markings, shoulder ----------
  k.floor("asphalt#4a4a48", -170, 21, 170, 27, 0.02);
  k.floor("gravel#8a8274", -170, 20.3, 170, 21, 0.015);
  k.floor("gravel#8a8274", -170, 27, 170, 27.8, 0.015);
  for (let x = -168; x < 168; x += 9) k.box("paint#d8d4c0", 3.2, 0.012, 0.14, x, 0.026, 24, { bevel: 0 });
  k.box("paint#d8d4c0", 340, 0.012, 0.12, 0, 0.026, 21.4, { bevel: 0 });
  k.box("paint#d8d4c0", 340, 0.012, 0.12, 0, 0.026, 26.6, { bevel: 0 });
  for (const [x, z, len, ry] of [[-58, 23.2, 7, 0.03], [-12, 25.4, 5, -0.04], [34, 22.6, 8, 0.02], [88, 25.2, 6, -0.03], [132, 23.4, 7, 0.04]] as const)
    k.box("asphalt#2e2e2c", len, 0.01, 0.07, x, 0.03, z, { bevel: 0, ry });
  for (const [x, z, w, d] of [[-72, 24.6, 5, 2.2], [6, 22.4, 4, 1.8], [58, 25.2, 6, 2.4], [104, 23.0, 4.5, 2.0]] as const) k.floor("asphalt#3c3c3a", x - w / 2, z - d / 2, x + w / 2, z + d / 2, 0.024);
  for (const x of [-96, -52, -8, 36, 82, 128]) k.stain("stain_tyre", 16, 3.0, x, 24, 0.034);
  for (const [x, z] of [[-30, 23.2], [22, 25.6], [70, 23.4], [-78, 25.2]]) k.stain("stain_oil", 2.6, 2.6, x, z, 0.035);

  // dirt track from the road through the gate and down the bank to the water
  k.floor("mud#6b5b47", -1.3, 15.4, 1.3, 21.2, 0.018);
  k.geo("mud#6b5b47", heightfield(-1.2, 1.2, 11.0, 15.4, 2, 6, (x, z) => riverY(x, z) + 0.035));

  // ---------- fences: Chinese chain-link + concertina, gate, North Korean barbed wire with a cut gap ----------
  chainLinkFence(k, -160, 15.5, -2.5, 15.5, { height: 3.0, seed: 11 });
  chainLinkFence(k, 2.5, 15.5, 160, 15.5, { height: 3.0, seed: 12 });
  for (const s of [-1, 1]) {
    k.cyl("steel#7d8588", 0.075, 3.35, s * 2.5, 0, 15.5, { sides: 10 });
    k.box("steel#7d8588", 0.2, 0.06, 0.2, s * 2.5, 3.33, 15.5, { bevel: 0.01 });
  }
  gateLeaf(k, -2.5, 15.5, -1.9, 2.35, 2.9);
  gateLeaf(k, 2.5, 15.5, -1.25, 2.35, 2.9);
  barbedWireFence(k, -160, -15.5, 4.3, -15.5, { height: 2.3, seed: 22 });
  barbedWireFence(k, 7.9, -15.5, 160, -15.5, { height: 2.3, seed: 23 });
  cutFenceGap(k, 4.3, 7.9, -15.5);

  // ---------- Chinese checkpoint: booth, boom gate, signs, flag, border marker, barriers ----------
  k.floor("concrete#8f8a80", -8.4, 17.0, -3.6, 20.9, 0.02);
  k.at(0, 0.02, 0, 0, () => chinaBooth(k, -6.0, 19.1, 0.05));
  boomGate(k, -2.9, 18.3, 0, 4.4);
  signPost(k, -1.6, 20.7, 0, "print_china_border", 2.2, 0.7, { height: 2.5 });
  signPost(k, 4.3, 20.5, 0, "print_road_sign", 1.6, 0.9, { height: 2.5 });
  for (const [x, ry] of [[-10.5, 0.02], [10.5, -0.02], [30, 0.03], [-32, -0.03], [60, 0.02], [-62, 0.02], [95, -0.02], [-95, 0.02]] as const)
    signPost(k, x, 15.85, ry, "print_china_warning", 1.8, 0.9, { height: 2.0 });
  flagpole(k, -9.8, 19.2, 8.5, "print_china_flag", 0);
  k.at(0, riverY(3.4, 14.3) - 0.04, 0, 0, () => borderMarker(k, 3.4, 14.3, 0.1));
  jerseyBarrier(k, -3.0, 19.0, 0.1);
  jerseyBarrier(k, -5.0, 17.2, -0.08);
  poleLine(k, [-157.2, -127.2, -97.2, -67.2, -37.2, -17.2, 17.2, 37.2, 67.2, 97.2, 127.2, 157.2], 20.3, 9);

  // parked border patrol pickup on the road
  const pickup = await car("pickup", "#e9e9e4");
  stage.put(pickup, [19.5, 0.02, 25.5], Math.PI / 2 + 0.02);

  // ---------- corn fields (Chinese side) ----------
  k.floor("mud#4a3f30", -56, 16.3, -13.5, 20.7, 0.012);
  k.floor("mud#4a3f30", 7.5, 16.3, 56, 20.7, 0.012);
  k.floor("mud#4a3f30", -40, 28.6, -13.5, 31.6, 0.012);
  k.floor("mud#4a3f30", 7.5, 28.6, 40, 31.6, 0.012);
  cornField(stage, -56, -13.5, 16.3, 20.7, 0.62, 0.34, 51);
  cornField(stage, 7.5, 56, 16.3, 20.7, 0.62, 0.34, 52);
  cornField(stage, -40, -13.5, 28.6, 31.6, 0.6, 0.34, 53);
  cornField(stage, 7.5, 40, 28.6, 31.6, 0.6, 0.34, 54);
  // farm track between the corn plots, kept clear for the village view from the road
  k.floor("mud#6b5b47", -12.8, 28.2, -8.2, 36.2, 0.014);
  k.floor("mud#6b5b47", -12.8, 15.9, -8.2, 20.9, 0.014);

  // ---------- North Korean side: paths, village, guard posts, propaganda ----------
  const bankY = (x: number, z: number) => (z > -15 ? riverY(x, z) : northY(x, z));
  pathRibbon(k, "mud#6b5b47", [[5.8, -11.0], [6.0, -13.5], [6.1, -15.5], [5.6, -19], [4.2, -24], [2.6, -30], [1.2, -36], [0.6, -41]], 1.7, bankY, 0.035);
  pathRibbon(k, "mud#6b5b47", [[-48, -41.5], [-36, -41], [-24, -41], [-12, -41.5], [0.6, -41], [10, -41.5], [22, -42], [34, -42.5]], 2.2, northY, 0.035);
  pathRibbon(k, "mud#6b5b47", [[-24, -41], [-27, -46], [-29, -50]], 1.4, northY, 0.035);
  pathRibbon(k, "mud#6b5b47", [[10, -41.5], [11.5, -44]], 1.4, northY, 0.035);

  const houses: [number, number, number, Parameters<typeof nkHouse>[5]][] = [
    [-44, -46, 0.12, { w: 9, d: 5.5, roof: "tile", wall: "whitewash", chimney: "brick", porch: true, seed: 11 }],
    [-30, -52, -0.08, { w: 8, d: 5, roof: "rust", wall: "plaster", chimney: "pipe", seed: 12 }],
    [-16, -45, 0.04, { w: 10, d: 5.5, roof: "tile", wall: "whitewash", chimney: "brick", slogan: "print_propaganda", seed: 13 }],
    [-2, -54, 0.18, { w: 8.5, d: 5.2, roof: "corrugated", wall: "block", chimney: "pipe", seed: 14 }],
    [12, -46, -0.12, { w: 9, d: 5.4, roof: "tile", wall: "whitewash", chimney: "brick", slogan: "print_propaganda2", porch: true, seed: 15 }],
    [26, -55, 0.1, { w: 8, d: 5, roof: "rust", wall: "plaster", chimney: "brick", seed: 16 }],
    [-38, -64, 0.26, { w: 8, d: 5, roof: "tile", wall: "plaster", chimney: "pipe", seed: 17 }],
    [-20, -68, -0.04, { w: 9, d: 5.2, roof: "corrugated", wall: "whitewash", chimney: "brick", seed: 18 }],
    [2, -66, 0.1, { w: 8.5, d: 5, roof: "tile", wall: "whitewash", chimney: "pipe", seed: 19 }],
    [20, -70, -0.18, { w: 8, d: 5, roof: "rust", wall: "block", chimney: "brick", seed: 20 }],
    [-52, -58, 0.36, { w: 7, d: 4.6, roof: "rust", wall: "plaster", chimney: "none", seed: 21 }],
    [36, -64, 0.22, { w: 7.5, d: 4.8, roof: "corrugated", wall: "whitewash", chimney: "pipe", seed: 22 }],
  ];
  for (const [x, z, ry, o] of houses) nkHouse(k, x, northY(x, z), z, ry, o);

  const yard = (x: number, z: number, ry: number, w: number, d: number, mat: string) => yardFence(k, x, northY(x, z), z, ry, w + 4.6, d + 4.6, mat, 0.92);
  yard(-44, -46, 0.12, 9, 5.5, "timber#5b4a3a");
  yard(-16, -45, 0.04, 10, 5.5, "block#8f8b82");
  yard(12, -46, -0.12, 9, 5.4, "timber#5b4a3a");
  yard(26, -55, 0.1, 8, 5, "mud#6a5a48");
  yard(-20, -68, -0.04, 9, 5.2, "timber#5b4a3a");
  yard(2, -66, 0.1, 8.5, 5, "block#8f8b82");
  yard(36, -64, 0.22, 7.5, 4.8, "timber#5b4a3a");

  const local = (hx: number, hz: number, ry: number, lx: number, lz: number): [number, number] => [hx + lx * Math.cos(ry) + lz * Math.sin(ry), hz - lx * Math.sin(ry) + lz * Math.cos(ry)];
  for (const [hx, hz, ry, lx, lz, s] of [[-16, -45, 0.04, -6.6, 0.4, 1], [-16, -45, 0.04, -6.0, 1.1, 0.85], [-16, -45, 0.04, -6.9, 1.3, 0.9], [12, -46, -0.12, 6.4, 0.6, 1], [12, -46, -0.12, 5.8, 1.3, 0.8], [2, -66, 0.1, -5.6, 0.8, 0.95], [-44, -46, 0.12, 6.2, 0.9, 0.9], [26, -55, 0.1, -5.4, 0.6, 0.85]] as const) {
    const [jx, jz] = local(hx, hz, ry, lx, lz);
    onggi(k, jx, northY(jx, jz), jz, s);
  }
  for (const [hx, hz, ry, lx, lz] of [[-30, -52, -0.08, 5.6, 0.4], [-2, -54, 0.18, -5.4, 0.6], [-38, -64, 0.26, 5.2, 0.8], [20, -70, -0.18, -5.2, 0.5]] as const) {
    const [wx, wz] = local(hx, hz, ry, lx, lz);
    woodStack(k, wx, northY(wx, wz), wz, ry + 0.2, 1.5, 4);
  }

  // propaganda boards along the village street, facing the river
  for (const [x, z, ry, print, w, h, postH] of [
    [7.5, -39.2, 0.05, PRINT_TUMEN_SLOGAN, 5.2, 1.0, 1.3],
    [-27, -39.3, -0.06, "print_propaganda2", 5.0, 0.8, 1.25],
    [23, -40.3, 0.08, "print_propaganda", 6.0, 0.9, 1.3],
  ] as const)
    sloganBoard(k, x, northY(x, z), z, ry, print, w, h, postH);

  // concrete guard tower with red star, wooden watchtower, guard hut, KPA flag
  const towerY = northY(-28, -25.75) - 0.05;
  k.at(0, towerY, 0, 0, () => guardTower(k, -28, -27, 0.08, { height: 7.5, star: true, light: false }));
  const woodY = northY(24, -28.75) - 0.05;
  k.at(0, woodY, 0, 0, () => woodenWatchtower(k, 24, -30, -0.1, { height: 5.5 }));
  guardHut(k, -21.5, northY(-21.5, -29.0) - 0.05, -30.5, 0.15);
  const flagY = northY(-24.5, -29.5) - 0.1;
  k.at(0, flagY, 0, 0, () => flagpole(k, -24.5, -29.5, 7, "print_kpa_flag", 0.1));
  // sandbags around the concrete tower base, on the ground at their own z
  const bagY = northY(-28, -25.2) - 0.02;
  for (let i = 0; i < 5; i++) k.box("sandbag#9b8c6d", 0.55, 0.2, 0.36, -28 - 1.4 + i * 0.56, bagY, -25.2, { bevel: 0.06 });
  for (let i = 0; i < 4; i++) k.box("sandbag#9b8c6d", 0.55, 0.2, 0.36, -28 - 1.1 + i * 0.56, bagY + 0.2, -25.2, { bevel: 0.06 });

  // ---------- trees on the bare hills and the far south rise ----------
  const rnd = mulberry32(404);
  for (const [cx, cz, n] of [[-112, -122, 20], [-34, -142, 20], [58, -128, 18], [128, -112, 16]] as const) {
    for (let i = 0; i < n; i++) {
      const x = cx + (rnd() - 0.5) * 44;
      const z = cz + (rnd() - 0.5) * 28;
      conifer(k, x, northY(x, z), z, 6 + rnd() * 7, 1000 + i + cx);
    }
  }
  for (const [cx, cz, n] of [[-90, 104, 12], [70, 106, 12]] as const) {
    for (let i = 0; i < n; i++) {
      const x = cx + (rnd() - 0.5) * 46;
      const z = cz + (rnd() - 0.5) * 22;
      conifer(k, x, southY(x, z), z, 6 + rnd() * 6, 2000 + i + cx);
    }
  }
  for (const [x, z, h] of [[-62, -72, 8], [-58, -76, 10], [44, -74, 9], [48, -70, 7], [-70, -52, 8], [56, -50, 8], [-88, -40, 9], [92, -38, 8]] as const) conifer(k, x, northY(x, z), z, h, 3000 + x);

  // ---------- water, mist: follow the hour the area is built for ----------
  const hour = opts.daylight && ATMOSPHERE.tumen.outside[opts.daylight] ? opts.daylight : "day";
  const sun = ATMOSPHERE.tumen.outside[hour]?.sun;
  const look = WATER_LOOK[hour];
  const water = createTumenWater({ ...look, sunDir: sun?.to ?? [0, 1, 0], sunColour: sun ? look.sunColour : [0, 0, 0] });
  stage.add(water.mesh);
  stage.tick(water.update);
  stage.add(mistCards(look.mist, hour === "night" ? 0.45 : 1));

  const area = await stage.finish(renderer, TUMEN_SPEC, { ...opts, baked: false });
  // light.ts zeroes IBL diffuse on every MeshStandardMaterial because it expects a baked lightmap; this area is built with baked:false, so put the IBL back after lightArea() has run.
  stage.tick(() => {
    area.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of [o.material].flat()) {
        const ibl = (m as THREE.MeshStandardMaterial).userData?.iblDiffuse as { value: number } | undefined;
        if (ibl && ibl.value !== 1) ibl.value = 1;
      }
    });
  });
  return area;
}

const villageY = (x: number, z: number) => northY(x, z);

export const TUMEN_EXTRAS: readonly Extra[] = [
  // PLA border guards at the Chinese checkpoint
  { role: "plaSoldier", at: [-2.6, 0.0, 20.2], yaw: 0.15, act: "stand" },
  { role: "plaSoldierTwo", at: [-2.0, 0.0, 19.8], yaw: Math.PI - 0.3, act: "stand" },
  // North Korean villagers on the village street
  { role: "northVillager", at: [-8.6, villageY(-8.6, -40.4), -40.4], yaw: 0.5, act: "stand" },
  { role: "northVillagerTwo", at: [-7.1, villageY(-7.1, -41.1), -41.1], yaw: -0.45, act: "talk" },
  // defectors crouching in the reeds on the north bank
  { role: "defector", at: [4.2, riverY(4.2, -12.2), -12.2], yaw: 0.25, act: "kneel" },
  { role: "defectorTwo", at: [8.4, riverY(8.4, -12.3), -12.3], yaw: -0.2, act: "kneel" },
  // farmer at the edge of the corn field
  { role: "chineseFarmer", at: [6.9, 0.012, 19.2], yaw: 1.5, act: "stand" },
];