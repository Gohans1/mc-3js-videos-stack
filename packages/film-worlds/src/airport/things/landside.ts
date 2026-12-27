import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Stage } from "../area";
import type { Kit, Mat } from "../kit";
import type { FieldLight } from "./airfield";
import { side } from "./ramp";
import type { Spot } from "./woods";

type Place = readonly [number, number, number, number];

const ROAD = "asphalt^1#58585a";
const LINE = "paint^3#d9d9d3";
const PANE = "gloss#2c363c";
const PAINTS = ["#d8dadb", "#8a8d90", "#24262a", "#5d6266", "#7d1a18", "#233f63", "#b9b2a2"] as const;
const LOTS = [
  { x0: 424, x1: 536, z0: -838, z1: -640, fill: 0.86 },
  { x0: 424, x1: 536, z0: -620, z1: -420, fill: 0.62 },
  { x0: 424, x1: 500, z0: -60, z1: 90, fill: 0.7 },
] as const;
const MOTORWAY = 652;
const STREETS = { x0: 1050, x1: 2250, z0: -2300, z1: 700, every: 76 } as const;

function farCar(k: Kit, paint: string) {
  side(k, `gloss${paint}`, [[-2.2, 0.32], [2.2, 0.32], [2.25, 0.62], [2.1, 0.82], [1.1, 0.96], [-1.75, 1], [-2.22, 0.92]], 1.76, 0, 0.05);
  side(k, "gloss#101316", [[1.05, 0.94], [0.35, 1.4], [-1.15, 1.42], [-1.9, 0.98]], 1.52, 0, 0.04);
  k.box(`gloss${paint}`, 1.36, 0.04, 1.3, 0, 1.4, -0.4, { bevel: 0.015 });
  for (const s of [-1, 1]) for (const z of [-1.35, 1.4]) k.cyl("rubber#1b1c1d", 0.32, 0.2, s * 0.8, 0.32, z, { axis: "x", sides: 10, bevel: 0 });
}

function farHouse(k: Kit, wall: Mat, roof: Mat, wide: number) {
  const [w, d, h] = [wide, 8.5, wide > 12 ? 3 : 5.4];
  k.box(wall, w, h, d, 0, 0, 0, { bevel: 0 });
  const gable = new THREE.Shape([[-d / 2 - 0.4, 0], [d / 2 + 0.4, 0], [0, 2.7]].map(([x, y]) => new THREE.Vector2(x, y)));
  k.extrude(roof, gable, w + 0.7, { bevel: 0, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0, h, 0) });
  for (const s of [-1, 1]) for (let y = 0.9; y < h - 1; y += 2.6) for (let x = -w / 2 + 1.6; x < w / 2 - 1; x += 2.7) k.box("gloss#20252a", 1.1, 1.35, 0.06, x, y, s * (d / 2 + 0.01), { bevel: 0 });
  k.box("concrete#a9a59b", 3, 0.05, 9, w / 2 - 1.6, 0, d / 2 + 4.4, { bevel: 0 });
}

function block(k: Kit, wall: Mat, w: number, h: number, d: number, storey = 3.4) {
  k.box(wall, w, h, d, 0, 0, 0, { bevel: 0.05 });
  for (let y = 1.1; y < h - 1.6; y += storey) {
    for (const s of [-1, 1]) {
      k.box(PANE, w - 1.2, 1.7, 0.1, 0, y, s * (d / 2 + 0.01), { bevel: 0 });
      k.box(PANE, 0.1, 1.7, d - 1.2, s * (w / 2 + 0.01), y, 0, { bevel: 0 });
    }
    for (let x = -w / 2 + 3; x < w / 2 - 1; x += 3.6) for (const s of [-1, 1]) k.box(wall, 0.35, 1.7, 0.2, x, y, s * (d / 2 + 0.03), { bevel: 0 });
  }
  k.box("paint#9da2a4", w * 0.4, 2.4, d * 0.4, w * 0.1, h, 0, { bevel: 0.05 });
}

function shed(k: Kit, tint: string) {
  k.box(`corrugated${tint}`, 62, 11, 110, 0, 0, 0, { bevel: 0.05 });
  k.box("paint#e2e3de", 63, 0.8, 111, 0, 10.6, 0, { bevel: 0.05 });
  for (let z = -50; z <= 50; z += 6.2) {
    k.box("paint#4b5257", 0.2, 3.6, 3.4, -31.05, 1.1, z, { bevel: 0 });
    for (const x of [-18, 0, 18]) if (Math.abs(z % 12.4) < 0.1) k.box(PANE, 9, 0.12, 1.6, x, 11.4, z, { bevel: 0 });
  }
  k.floor("concrete#8d8a82", -58, -58, -31, 58, 0.02);
}

function terminalBuilding(k: Kit) {
  k.at(366, 0, -836, Math.PI / 2, () => {
    const [w, d, h] = [300, 48, 13];
    k.box("paint#cfd1cd", w, h, d, 0, 0, 0, { bevel: 0.05 });
    k.box(PANE, w - 4, 7.4, 0.2, 0, 4.6, d / 2 + 0.06, { bevel: 0 });
    for (let x = -w / 2 + 6; x < w / 2; x += 6) k.box("paint#e2e3de", 0.4, 9, 0.7, x, 4, d / 2 + 0.3, { bevel: 0.02 });
    k.box("paint#e2e3de", w + 6, 0.9, d + 12, 0, h, 5, { bevel: 0.1 });
    k.box("paint#e2e3de", w - 20, 0.5, 13, 0, 4.2, d / 2 + 8, { bevel: 0.05 });
    for (let x = -w / 2 + 16; x < w / 2 - 10; x += 14) k.cyl("paint#b9bdbd", 0.28, 4.2, x, 0, d / 2 + 6, { sides: 16 });
    for (let x = -132; x < 140; x += 22) {
      k.box(PANE, 12, 1.3, 5, x, h + 0.7, -9, { bevel: 0.1 });
      k.box("paint#b9bdbd", 5, 2.1, 3.2, x + 8, h + 0.9, 9, { bevel: 0.03 });
      for (const s of [-1, 1]) k.cyl("paint#5c6266", 0.8, 0.3, x + 8 + s * 1.3, h + 3, 9, { sides: 20 });
    }
  });
}

function roads(k: Kit) {
  const line = (x: number, z0: number, z1: number, dashed = true) => {
    if (!dashed) k.floor(LINE, x - 0.08, z0, x + 0.08, z1, 0.03);
    else for (let z = z0; z < z1; z += 9) k.floor(LINE, x - 0.07, z, x + 0.07, z + 3, 0.03);
  };
  k.floor("concrete^1#9b978c", 390, -990, 398, -690, 0.02);
  k.floor(ROAD, 398, -1060, 412, 260, 0.01);
  for (const x of [401.6, 408.4]) line(x, -1060, 260);
  line(405, -1060, 260, false);
  for (const z of [-1060, 246]) k.floor(ROAD, 398, z, MOTORWAY, z + 14, 0.01);
  for (const s of [-1, 1]) {
    const c = MOTORWAY + s * 11;
    k.floor(ROAD, c - 7.5, -9000, c + 7.5, 9000, 0.012);
    for (const d of [-6.2, 6.2]) line(c + d, -3200, 2600, false);
    for (const d of [-2.1, 2.1]) line(c + d, -3200, 2600);
  }
  k.box("steel#9b9f9f", 0.1, 0.35, 5800, MOTORWAY, 0.5, -300, { bevel: 0 });
  for (const lot of LOTS) {
    k.floor("asphalt^1#4f5052", lot.x0, lot.z0, lot.x1, lot.z1, 0.011);
    k.floor(ROAD, 412, (lot.z0 + lot.z1) / 2 - 5, lot.x0, (lot.z0 + lot.z1) / 2 + 5, 0.01);
    for (let x = lot.x0 + 3; x < lot.x1 - 10; x += 16) for (const s of [0, 5.2]) for (let z = lot.z0 + 4; z < lot.z1 - 4; z += 2.6) k.floor(LINE, x + s, z - 0.05, x + s + 4.9, z + 0.05, 0.03);
    for (let x = lot.x0 + 8.2; x < lot.x1; x += 32) for (let z = lot.z0 + 20; z < lot.z1; z += 45) {
      k.cyl("steel#8d9190", 0.09, 9, x, 0, z, { r2: 0.05, sides: 10 });
      k.box("paint#5c6266", 2.4, 0.1, 0.3, x, 9, z, { bevel: 0.02 });
    }
  }
  const { x0, x1, z0, z1, every } = STREETS;
  for (let z = z0; z <= z1; z += every) k.floor(ROAD, x0, z - 3.6, x1, z + 3.6, 0.01);
  for (let x = x0; x <= x1; x += 400) k.floor(ROAD, x - 4.5, z0, x + 4.5, z1, 0.012);
  k.floor(ROAD, MOTORWAY, -905, x0, -893, 0.013);
}

type Plot = { x0: number; z0: number; x1: number; z1: number; kind: "crop" | "pasture" | "wood" | "yard"; tint: string };

/** Farmland beyond the fence, cut into plots of uneven size; the ground and the trees are both read from this list. */
const PLOTS = (() => {
  const random = mulberry32(44);
  const plots: Plot[] = [];
  const cut = (x0: number, z0: number, x1: number, z1: number, small: number) => {
    const [w, d] = [x1 - x0, z1 - z0];
    if (Math.max(w, d) > small) {
      const at = 0.32 + random() * 0.36;
      if (w > d) (cut(x0, z0, x0 + w * at, z1, small), cut(x0 + w * at, z0, x1, z1, small));
      else (cut(x0, z0, x1, z0 + d * at, small), cut(x0, z0 + d * at, x1, z1, small));
      return;
    }
    const r = random();
    const kind = r < 0.46 ? "crop" : r < 0.76 ? "pasture" : r < 0.96 ? "wood" : "yard";
    const tints = { crop: ["#7b7a45", "#9a8a55", "#75604a", "#5d6b37", "#a89a62", "#6a7a3c"], pasture: ["#5c6a3a", "#66703f", "#566337"], wood: ["#39432a"], yard: ["#8a8168"] }[kind];
    plots.push({ x0, z0, x1, z1, kind, tint: tints[Math.floor(random() * tints.length)]! });
  };
  cut(-1500, -3700, -246, 1700, 300);
  cut(-3600, -4400, -1500, 2600, 620);
  cut(2750, -4400, 5000, 2600, 620);
  return plots;
})();

function countryside(k: Kit) {
  k.floor("turf#5f6a3f", -9000, -9000, 9000, 9000, -0.4);
  for (const p of PLOTS) {
    const gap = p.kind === "wood" ? 0 : 3.5;
    k.floor(`${p.kind === "crop" ? "crop" : "turf"}^1${p.tint}`, p.x0 + gap, p.z0 + gap, p.x1 - gap, p.z1 - gap, -0.3);
    if (p.kind !== "yard") continue;
    const [x, z] = [(p.x0 + p.x1) / 2, (p.z0 + p.z1) / 2];
    k.at(x, -0.3, z, x % 3, () => {
      farHouse(k, "paint#d9d2c1", "roof#5b5651", 13);
      k.at(34, 0, 12, 1.4, () => { k.box("corrugated#7f3a30", 16, 7, 34, 0, 0, 0, { bevel: 0.05 }); k.box("corrugated#8f9596", 17, 0.5, 35, 0, 7, 0, { bevel: 0.05 }); });
      for (const s of [0, 7]) k.cyl("steel#a7abab", 3, 11, 30 + s, 0, -22, { sides: 24 });
    });
  }
}

function multiStorey(k: Kit) {
  k.at(480, 0, -925, 0, () => {
    for (let i = 0; i < 5; i++) {
      k.box("concrete#a8a59c", 96, 0.4, 110, 0, 2.8 * (i + 1), 0, { bevel: 0.02 });
      for (const s of [-1, 1]) {
        k.box("concrete#bdbab0", 96, 1.1, 0.2, 0, 2.8 * (i + 1), s * 55, { bevel: 0.01 });
        k.box("concrete#bdbab0", 0.2, 1.1, 110, s * 48, 2.8 * (i + 1), 0, { bevel: 0.01 });
      }
    }
    for (let x = -44; x <= 44; x += 11) for (let z = -52; z <= 52; z += 13) k.box("concrete#99968d", 0.7, 14, 0.7, x, 0, z, { bevel: 0.02 });
    k.box("block#a7a49c", 7, 18, 7, -48, 0, -40, { bevel: 0.05 });
    k.floor("asphalt#4f5052", -50, -57, 50, 57, 0.014);
  });
}

export function landside(stage: Stage, [ox, oy, oz]: readonly [number, number, number]): THREE.Group {
  const random = mulberry32(82);
  const at = (places: readonly Place[]) => places.map(([x, y, z, ry]) => [x + ox, y + oy, z + oz, ry] as const);
  const cars: Place[][] = PAINTS.map(() => []);
  const park = (x: number, y: number, z: number, ry: number) => cars[Math.floor(random() * PAINTS.length)]!.push([x, y, z, ry]);
  for (const lot of LOTS)
    for (let x = lot.x0 + 3; x < lot.x1 - 10; x += 16) for (const s of [0, 5.2]) for (let z = lot.z0 + 5.3; z < lot.z1 - 5; z += 2.6)
      if (random() < lot.fill) park(x + s + 2.45, 0.02, z, (random() < 0.7 ? 1 : -1) * (s ? 1 : -1) * Math.PI / 2 + (random() - 0.5) * 0.05);
  for (let x = 436; x < 524; x += 16) for (let z = -974; z < -876; z += 2.7) if (random() < 0.35) park(x, 14.42, z, Math.PI / 2);
  for (let z = -2600; z < 1800; z += 26 + random() * 60) for (const [lane, ry] of [[-15.2, 0], [-11, 0], [-6.8, 0], [6.8, Math.PI], [11, Math.PI], [15.2, Math.PI]] as const) if (random() < 0.4) park(MOTORWAY + lane, 0.02, z + random() * 20, ry);
  for (let z = -985; z < -695; z += 7) if (random() < 0.55) park(399.5, 0.02, z, 0);
  for (const [i, paint] of PAINTS.entries()) stage.repeat("Cars on the landside", (k) => farCar(k, paint), at(cars[i]!));

  const homes: Place[][] = [[], [], [], []];
  const { x0, x1, z0, z1, every } = STREETS;
  for (let z = z0; z <= z1; z += every) for (let x = x0 + 16; x < x1 - 10; x += 21 + random() * 5) for (const s of [-1, 1])
    if (random() < 0.88 && Math.abs(((x - x0) % 400) - 200) < 186) homes[Math.floor(random() * 4)]!.push([x, 0, z + s * (16 + random() * 3), (s > 0 ? Math.PI : 0) + (random() - 0.5) * 0.06]);
  for (const [i, [wall, roof, wide]] of ([["paint#d9d2c1", "roof#5b5651", 11], ["brick#8d6656", "roof#4d4a47", 10], ["paint#b9c2c4", "roof#6d5a4c", 14], ["paint#e2ded2", "roof#7a4a3a", 13.5]] as const).entries())
    stage.repeat("Houses of the town", (k) => farHouse(k, wall, roof, wide), at(homes[i]!));
  stage.repeat("Warehouses", (k) => shed(k, "#aeb4b6"), at([-1500, -1360, -1220, 420, 560].map((z) => [800, 0, z, 0] as const)));

  return stage.piece("", (k) => {
    countryside(k);
    roads(k);
    terminalBuilding(k);
    multiStorey(k);
    k.at(586, 0, -770, 0, () => block(k, "paint#cbbfa8", 22, 31, 74));
    k.at(586, 0, -600, 0, () => block(k, "paint#d6d7d3", 26, 18, 60, 3.6));
    k.at(590, 0, -500, 0, () => block(k, "brick#8d6656", 30, 14, 52));
    for (const [x, z, h] of [[860, -760, 24], [900, -660, 32], [870, -540, 21], [930, -420, 28], [860, -240, 17]] as const) k.at(x, 0, z, 0.1, () => block(k, "paint#c2c0b8", 24, h, 34));
  });
}

export function landsideLamps(): FieldLight[] {
  const list: FieldLight[] = [];
  const warm = "#ffc98a";
  for (let z = -1050; z < 250; z += 38) list.push({ at: [413, 9, z], colour: warm, power: 0.9 });
  for (let z = -3000; z < 2400; z += 48) list.push({ at: [MOTORWAY, 11, z], colour: warm, power: 1 });
  for (const lot of LOTS) for (let x = lot.x0 + 8.2; x < lot.x1; x += 32) for (let z = lot.z0 + 20; z < lot.z1; z += 45) list.push({ at: [x, 8.9, z], colour: "#fff1d6", power: 1 });
  const { x0, x1, z0, z1, every } = STREETS;
  for (let z = z0; z <= z1; z += every) for (let x = x0 + 30; x < x1; x += 62) list.push({ at: [x, 7, z + 4], colour: warm, power: 0.45 });
  return list;
}

export function landsideTrees(): Spot[] {
  const random = mulberry32(61);
  const list: Spot[] = [];
  const { x0, x1, z0, z1, every } = STREETS;
  for (let z = z0; z <= z1; z += every) for (let x = x0; x < x1; x += 26 + random() * 40) {
    const h = 4 + random() * 9;
    list.push([x, -0.05 * h, z + (random() < 0.5 ? -1 : 1) * (24 + random() * 14), h]);
  }
  for (const c of [418, 544, 628, 684]) for (let z = -1700; z < 700; z += 9 + random() * 26) {
    const h = 4 + random() * 7;
    if (c !== 418 || random() < 0.5) list.push([c + (random() - 0.5) * 6, -0.05 * h, z, h]);
  }
  const tree = (x: number, z: number, h: number) => list.push([x, -0.3 - 0.1 * h, z, h]);
  for (const p of PLOTS) {
    const near = p.x0 > -1500 && p.x0 < 0;
    if (p.kind === "wood") {
      const every = near ? 105 : 420;
      for (let i = ((p.x1 - p.x0) * (p.z1 - p.z0)) / every; i > 0; i--) tree(p.x0 + random() * (p.x1 - p.x0), p.z0 + random() * (p.z1 - p.z0), 9 + random() * (near ? 11 : 16));
      continue;
    }
    // A hedge along two sides of every plot: broken, with now and then a grown tree.
    const step = near ? 7 : 24;
    for (const [from, to, along] of [[p.x0, p.x1, true], [p.z0, p.z1, false]] as const) {
      const full = random();
      for (let u = from; u < to; u += step * (0.5 + random())) {
        if (random() > full * 1.3) continue;
        const [h, off] = [random() < 0.14 ? 8 + random() * 9 : 2 + random() * 3, random() * 2 - 1];
        if (along) tree(u, p.z0 + off, h);
        else tree(p.x0 + off, u, h);
      }
    }
    if (p.kind === "yard") for (let i = 0; i < 26; i++) tree((p.x0 + p.x1) / 2 + (random() - 0.5) * 130, (p.z0 + p.z1) / 2 + 45 + random() * 40, 5 + random() * 9);
  }
  return list;
}
