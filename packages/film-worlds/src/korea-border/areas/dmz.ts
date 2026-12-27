import { createDistantBirdFlock } from "film-stage/birds";
import { createGrassField } from "film-stage/grass";
import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, Stage } from "../area";
import { ATMOSPHERE } from "../lighting";
import type { Extra } from "../people";
import {
  antiTankBlock,
  boardSign,
  broadleaf,
  buildRidges,
  buildTerrain,
  DMZ,
  dmzHeight,
  drum,
  kpaPost,
  listeningPost,
  makeMist,
  mdlMarker,
  patrolTrack,
  razorFence,
  registerDmzPrints,
  ribbon,
  rokPost,
  shrub,
  stump,
  wires,
  woodenPole,
} from "../things/dmz";
import { jerseyBarrier, reeds, signPost } from "../things/shared";

export const DMZ_SPEC: AreaSpec = {
  name: "dmz",
  room: { min: [-140, 0, -180], max: [140, 40, 80] },
  eye: [0, 1.7, 26],
  spacing: 24,
  near: 0.1,
  far: 9000,
  exposure: ATMOSPHERE.dmz.exposure,
  live: { centre: [0, 0, -20], radius: 150 },
  outside: ATMOSPHERE.dmz.outside,
};

// Grass translucency and highlight follow the same sun disc and colour the area light uses for the hour the area is built for.
function sunFor(hour: "day" | "sunset" | "night") {
  if (hour === "night") return { dir: [0.3, 0.8, -0.5] as [number, number, number], colour: new THREE.Color().setRGB(0.35, 0.42, 0.55) };
  const sun = ATMOSPHERE.dmz.outside[hour]?.sun;
  const [x, y, z] = sun?.to ?? [0.62, 0.24, -0.74];
  const l = Math.hypot(x, y, z) || 1;
  return {
    dir: [x / l, y / l, z / l] as [number, number, number],
    colour: new THREE.Color().setRGB(...(sun?.colour ?? ([1, 0.86, 0.68] as [number, number, number]))),
  };
}

function meadow(stage: Stage, options: NonNullable<Parameters<typeof createGrassField>[0]>) {
  const { center = [0, 0], farRadius = 36, maskAt = () => 1 } = options;
  const fade = (x: number, z: number) => 1 - THREE.MathUtils.smoothstep(Math.hypot(x - center[0], z - center[1]), farRadius * 0.55, farRadius);
  const field = createGrassField({ ...options, maskAt: (x, z) => maskAt(x, z) * fade(x, z) });
  field.group.traverse((o) => {
    o.userData.noBake = true;
  });
  stage.add(field.group);
  stage.tick((t) => field.update(t));
  return field;
}

function grass(stage: Stage, hour: "day" | "sunset" | "night") {
  const sun = sunFor(hour);
  const common = { heightAt: dmzHeight, sunDir: sun.dir, sunColor: sun.colour, windDirection: 0.35 } as const;
  // No-man's land and both fence bases: tall, wind-combed grass.
  meadow(stage, {
    ...common,
    center: [0, 5],
    nearRadius: 15,
    farRadius: 36,
    nearCount: 3800,
    farCount: 3800,
    nearSegments: 3,
    farSegments: 1,
    bladeWidth: 0.026,
    bladeHeight: 0.7,
    heightVariance: 0.55,
    baseColor: "#283416",
    tipColor: "#8c9a4e",
    translucencyColor: "#c8d46a",
    translucency: 0.55,
    windStrength: 0.42,
    windSpeed: 1.3,
    seed: 41,
    maskAt: (x, z) => {
      if (Math.abs(z - DMZ.fenceSouth) < 0.55 || Math.abs(z - DMZ.fenceInner) < 0.55 || Math.abs(z - DMZ.fenceNorth) < 0.55) return 0;
      if (z > 19.8 && z < 22.3) return 0;
      if (z > 22.3) return 0;
      if (z < -19.9 && z > -22.3) return 0;
      if (Math.abs(z) < 0.6) return 0.3;
      if (z > 14.8 && z < 17.6) return 0.5;
      if (z < -22.3) return 0.45;
      return 0.86 + 0.14 * Math.sin(x * 0.31 + z * 0.17);
    },
  });
  // South field in front of the camera: shorter, lush green.
  meadow(stage, {
    ...common,
    center: [0, 28],
    nearRadius: 10,
    farRadius: 26,
    nearCount: 2900,
    farCount: 2900,
    nearSegments: 3,
    farSegments: 1,
    bladeWidth: 0.022,
    bladeHeight: 0.42,
    heightVariance: 0.5,
    baseColor: "#2c4a1a",
    tipColor: "#7fae44",
    translucencyColor: "#a8c85a",
    translucency: 0.5,
    windStrength: 0.36,
    windSpeed: 1.4,
    seed: 53,
    maskAt: (x, z) => {
      if (z <= 22.3) return 0;
      if (Math.abs(x + 24) < 1.7 && Math.abs(z - 23.8) < 1.5) return 0;
      for (const px of [-92, -34, 30, 70]) if (Math.abs(x - px) < 2.2 && Math.abs(z - 25.4) < 2.2) return 0;
      for (const px of [-105, -75, -45, -15, 15, 45, 75, 105]) if (Math.abs(x - px) < 0.6 && Math.abs(z - 23.6) < 0.6) return 0;
      return 0.95;
    },
  });
  // North slope: sparse dry tufts on bare earth.
  meadow(stage, {
    ...common,
    center: [0, -27],
    nearRadius: 10,
    farRadius: 30,
    nearCount: 800,
    farCount: 1200,
    nearSegments: 3,
    farSegments: 1,
    bladeWidth: 0.024,
    bladeHeight: 0.36,
    heightVariance: 0.62,
    baseColor: "#4a3f26",
    tipColor: "#b09a5e",
    translucencyColor: "#d8b86a",
    translucency: 0.35,
    windStrength: 0.5,
    windSpeed: 1.5,
    seed: 67,
    maskAt: (x, z) => (z < -22.4 ? 0.3 + 0.2 * Math.sin(x * 0.23 + z * 0.31) : 0),
  });
}

function fences(k: Stage["kit"]) {
  // South boundary is a double razor-wire fence: outer row at z=18, inner row at z=14.2, mine belt between them.
  razorFence(k, -DMZ.half, DMZ.half, DMZ.fenceSouth, { height: 3.6, post: "steel#7c8486", wire: "steel#8f979a", seed: 11, baseCoil: true, armDir: -1 });
  razorFence(k, -DMZ.half, DMZ.half, DMZ.fenceInner, { height: 3.8, post: "steel#6f7678", wire: "steel#8f979a", seed: 13, armDir: -1 });
  razorFence(k, -DMZ.half, DMZ.half, DMZ.fenceNorth, { height: 3.3, post: "concrete#8f8b82", postR: 0.085, mesh: "mesh#7f878a", wire: "steel#7f8689", seed: 12, lean: 0.02, armDir: 1 });
}

function tracks(k: Stage["kit"]) {
  patrolTrack(
    k,
    [[-320, 21.0], [-118, 20.8], [-60, 21.3], [-20, 21.0], [0, 21.1], [30, 21.3], [70, 20.9], [118, 21.1], [320, 21.0]],
    2.5,
    "dirt#7c6c54",
    "mud#54463a",
  );
  patrolTrack(
    k,
    [[-320, -21.0], [-118, -21.2], [-50, -20.9], [0, -21.1], [50, -21.3], [118, -21.0], [320, -21.1]],
    2.4,
    "dirt#7a6a54",
    "mud#5a4a3a",
  );
  ribbon(k, [[-DMZ.half, 0], [-60, 0.15], [-20, -0.1], [0, 0], [30, 0.12], [70, -0.08], [DMZ.half, 0]], 0.9, "dirt#8a7a5e", 0.025, 2);
}

function markers(k: Stage["kit"]) {
  const nos = ["1012", "1014", "1016", "1018", "1020", "1022", "1024"];
  const xs = [-62, -34, -10, 14, 40, 68, 96];
  for (const [i, x] of xs.entries()) mdlMarker(k, x, 0, 0.08 * (i % 2 ? 1 : -1), nos[i % nos.length]!);
}

function posts(k: Stage["kit"]) {
  rokPost(k, -34, 25.4, 0.25, { height: 7.4 });
  rokPost(k, 30, 25.5, -0.2, { height: 7.0 });
  rokPost(k, 70, 25.4, 0.1, { height: 6.6 });
  rokPost(k, -92, 25.4, 0.15, { height: 6.4 });
  kpaPost(k, 14, -25.5, 0.12, { height: 7.6 });
  kpaPost(k, -30, -34, -0.15, { height: 7.0 });
  kpaPost(k, 54, -50, 0.2, { height: 6.6, flag: false });
  kpaPost(k, -78, -46, 0.1, { height: 6.4, flag: false });
  listeningPost(k, -24, 23.8, 0.04);
}

function signs(k: Stage["kit"]) {
  const south: [number, number, string, number, number][] = [
    [4.8, 17.1, "print_dmz_mines", 1.2, 0.8],
    [-5.4, 17.1, "print_dmz_warning", 1.0, 0.7],
    [15.5, 17.15, "print_drawn_dmz_mines_red", 1.0, 0.75],
    [-15.5, 17.15, "print_dmz_mines", 1.2, 0.8],
    [27, 17.1, "print_dmz_warning", 1.0, 0.7],
    [-28, 17.1, "print_drawn_dmz_mines_red", 1.0, 0.75],
    [44, 17.1, "print_dmz_mines", 1.2, 0.8],
    [-46, 17.1, "print_dmz_warning", 1.0, 0.7],
    [66, 17.1, "print_drawn_dmz_mines_red", 1.0, 0.75],
    [-68, 17.1, "print_dmz_mines", 1.2, 0.8],
    [92, 17.1, "print_dmz_warning", 1.0, 0.7],
    [-94, 17.1, "print_drawn_dmz_mines_red", 1.0, 0.75],
  ];
  for (const [i, [x, z, print, w, h]] of south.entries()) signPost(k, x, z, 0.05 * Math.sin(i * 2.1), print, w, h, { height: 1.9 + 0.06 * (i % 3) });
  boardSign(k, 8.0, 16.9, 0.05, "print_drawn_dmz_zone", 2.6, 0.9, 2.6);
  const north: [number, number][] = [[10.5, -17.1], [-14, -17.1], [24, -17.15], [-32, -17.1], [46, -17.1], [-52, -17.15], [70, -17.1], [-74, -17.1]];
  for (const [i, [x, z]] of north.entries()) signPost(k, x, z, 0.06 * Math.cos(i * 1.7), "print_drawn_dmz_north_warning", 1.1, 0.78, { height: 1.85 + 0.05 * (i % 2), post: "timber#5a4a3a" });
  boardSign(k, 25, -27.5, 0.1, "print_propaganda", 6, 0.9, 3.3, { post: "timber#5a4a3a", gap: 2.2, back: "paint#8a1a16" });
  boardSign(k, -44, -29, -0.08, "print_propaganda2", 5, 0.8, 3.0, { post: "timber#5a4a3a", gap: 1.9, back: "paint#8a1a16" });
}

function obstacles(k: Stage["kit"]) {
  const row: [number, number, number, number][] = [
    [3.6, 15.7, 0.2, 0.95], [5.2, 15.6, 0.5, 0.9], [6.9, 15.75, 0.1, 1.0], [8.6, 15.65, 0.7, 0.9], [10.3, 15.8, 0.3, 0.95],
    [-12.4, 15.4, 0.4, 0.9], [-10.7, 15.5, 0.9, 0.95], [-9.0, 15.35, 0.2, 0.9],
    [-4.2, -14.8, 0.3, 0.95], [-2.5, -14.9, 0.6, 1.0], [0.1, -14.75, 0.1, 0.9],
    [19.5, 15.5, 0.5, 0.95], [21.1, 15.6, 0.2, 1.0],
  ];
  for (const [x, z, ry, s] of row) antiTankBlock(k, x, z, ry, s);
  jerseyBarrier(k, -30.8, 22.6, 0.18);
  jerseyBarrier(k, -28.4, 22.6, 0.12);
  jerseyBarrier(k, 26.9, 22.6, -0.15);
  jerseyBarrier(k, 33.1, 22.6, -0.1);
}

function poles(k: Stage["kit"]) {
  const southX = [-105, -75, -45, -15, 15, 45, 75, 105];
  const southZ = 23.6;
  const southH = 9.2;
  for (const x of southX) woodenPole(k, x, southZ, southH, 0.01, 0);
  for (let i = 0; i + 1 < southX.length; i++) {
    const [a, b] = [southX[i]!, southX[i + 1]!];
    for (const [dz, dy] of [[-0.85, -0.55], [0.85, -0.55], [0, -1.15]] as const) wires(k, [a, southH + dy, southZ + dz], [b, southH + dy, southZ + dz], 0.55);
  }
  const northX = [-86, -56, -26, 6, 38, 70];
  const northZ = -23.6;
  const northH = 7.6;
  const random = mulberry32(77);
  for (const x of northX) woodenPole(k, x, northZ, northH, (random() - 0.5) * 0.08, 0);
  for (let i = 0; i + 1 < northX.length; i++) {
    const [a, b] = [northX[i]!, northX[i + 1]!];
    for (const [dz, dy] of [[-0.8, -0.55], [0.8, -0.55], [0, -1.15]] as const) wires(k, [a, northH + dy, northZ + dz], [b, northH + dy, northZ + dz], 0.95, "steel#33373a", 0.011);
  }
}

function planting(k: Stage["kit"]) {
  const random = mulberry32(101);
  // Low shrubs in no-man's land, kept off the MDL strip and the tracks.
  let placed = 0;
  for (let i = 0; i < 120 && placed < 16; i++) {
    const x = (random() - 0.5) * 150;
    const z = (random() - 0.5) * 32;
    if (Math.abs(z) < 1.4 || Math.abs(Math.abs(z) - 18) < 1.2 || z > 13.2) continue;
    if (Math.abs(x) < 3.5 && z > 0) continue;
    shrub(k, x, z, 0.34 + random() * 0.36, 200 + i);
    placed++;
  }
  // Low weeds hugging the south fence base, kept small so they read as scrub, not boulders.
  for (let i = 0; i < 14; i++) {
    const x = -74 + i * 11 + (random() - 0.5) * 4;
    shrub(k, x, 18.7 + random() * 0.35, 0.16 + random() * 0.14, 400 + i);
  }
  // Reed clumps in the no-man's land.
  const clumps: [number, number, number][] = [
    [-9, 6.2, 28], [7.5, 3.4, 26], [-3.5, -5.2, 28], [12, -8.4, 26], [-14, -11, 28],
    [4.5, 11.2, 26], [18, 9, 26], [-20, 2.2, 28],
  ];
  for (const [i, [x, z, count]] of clumps.entries()) {
    k.at(x, dmzHeight(x, z), z, random() * 0.8, () => reeds(k, 0, 0, 0, 3.4, 2.4, count, 500 + i));
  }
  // Deforested north slope: stumps and bare snags.
  for (let i = 0; i < 42; i++) {
    const x = (random() - 0.5) * 250;
    const z = -28 - random() * 78;
    stump(k, x, z, 0.45 + random() * (random() < 0.15 ? 1.6 : 0.55), 600 + i);
  }
  // Lush south side: broadleaf trees behind the posts and at the valley edges.
  const trees: [number, number, number][] = [
    [-112, 40, 9.5], [-88, 52, 11], [-64, 38, 8.5], [-52, 62, 12], [-30, 48, 9], [-18, 70, 11.5], [4, 58, 10],
    [22, 42, 8.5], [38, 64, 12], [58, 44, 9.5], [76, 56, 11], [98, 40, 9], [116, 58, 12], [-104, 72, 12.5],
    [-124, 12, 8.5], [-124, -6, 9.5], [122, 8, 9], [126, -10, 8.5], [-132, 30, 10], [134, 34, 10.5],
  ];
  for (const [i, [x, z, h]] of trees.entries()) broadleaf(k, x, z, h, 800 + i);
}

function clutter(k: Stage["kit"]) {
  drum(k, -30.6, 23.4, 0.4);
  drum(k, -29.9, 24.0, 1.1, "rust#6f5a48");
  drum(k, 16.6, -24.3, 0.2);
  drum(k, 17.3, -24.9, 0.8, "rust#6f5a48");
  drum(k, 26.8, 24.2, 0.5, "paint#3f5a45");
}

function sky(stage: Stage) {
  const mist = makeMist(5);
  stage.add(mist.group);
  stage.tick(mist.update);
  const flocks = [
    createDistantBirdFlock({ count: 9, seed: 14, origin: [-38, 13, -46], speed: [1.5, 0.05, 0.4], yaw: 1.3, color: "#2f3338" }),
    createDistantBirdFlock({ count: 6, seed: 31, origin: [22, 19, -72], speed: [-1.1, 0.02, 0.5], yaw: -1.1, color: "#34383d" }),
  ];
  for (const flock of flocks) {
    flock.group.traverse((o) => {
      o.userData.noBake = true;
    });
    stage.add(flock.group);
    stage.tick((t) => flock.update(t));
  }
}

export async function dmz(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  registerDmzPrints();
  const stage = new Stage();
  const k = stage.kit;
  buildTerrain(k);
  buildRidges(k);
  fences(k);
  tracks(k);
  markers(k);
  posts(k);
  signs(k);
  obstacles(k);
  poles(k);
  planting(k);
  clutter(k);
  grass(stage, opts.daylight && ATMOSPHERE.dmz.outside[opts.daylight] ? opts.daylight : "day");
  sky(stage);
  return stage.finish(renderer, DMZ_SPEC, { ...opts, baked: false });
}

export const DMZ_EXTRAS: readonly Extra[] = [
  // ROK patrol walking the south track, west to east, passing in front of the fence camera at the clip's own 0.95 m/s pace.
  {
    role: "rokSoldier",
    seed: 3,
    cues: [
      { t: 0, at: [-4.2, 20.9], yaw: Math.PI / 2, act: "walk" },
      { t: 8.4, at: [3.44, 20.9], yaw: Math.PI / 2, act: "walk" },
      { t: 9, at: [3.9, 20.9], yaw: Math.PI / 2, act: "stand" },
      { t: 12, at: [3.9, 20.9], yaw: 0.3, act: "talk" },
    ],
  },
  {
    role: "rokSoldierTwo",
    seed: 4,
    cues: [
      { t: 0, at: [-5.5, 21.6], yaw: Math.PI / 2, act: "walk" },
      { t: 8.4, at: [2.14, 21.6], yaw: Math.PI / 2, act: "walk" },
      { t: 9, at: [2.6, 21.6], yaw: Math.PI / 2, act: "stand" },
      { t: 12, at: [2.6, 21.6], yaw: 0.1, act: "stand" },
    ],
  },
  // KPA guards at the north post, facing south across no-man's land.
  { role: "kpaSoldier", at: [12.2, -20.6], yaw: 0.18, act: "stand", seed: 5 },
  { role: "kpaGuardPost", at: [13.6, -21.0], yaw: -0.22, act: "stand", seed: 6 },
  // Distant KPA patrol on the north track, walking at the clip's own pace and halting at the end.
  {
    role: "kpaSoldierTwo",
    seed: 7,
    cues: [
      { t: 0, at: [-48, -21.0], yaw: Math.PI / 2, act: "walk" },
      { t: 8.4, at: [-40.36, -21.0], yaw: Math.PI / 2, act: "walk" },
      { t: 9, at: [-39.8, -21.0], yaw: Math.PI / 2, act: "stand" },
      { t: 12, at: [-39.8, -21.0], yaw: 0.2, act: "stand" },
    ],
  },
  {
    role: "kpaSoldierThree",
    seed: 8,
    cues: [
      { t: 0, at: [-49.4, -21.7], yaw: Math.PI / 2, act: "walk" },
      { t: 8.4, at: [-41.76, -21.7], yaw: Math.PI / 2, act: "walk" },
      { t: 9, at: [-41.2, -21.7], yaw: Math.PI / 2, act: "stand" },
      { t: 12, at: [-41.2, -21.7], yaw: 0.1, act: "stand" },
    ],
  },
];
