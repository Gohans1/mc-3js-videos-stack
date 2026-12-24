import { createGrassField } from "film-stage/grass";
import type * as THREE from "three";

import { type Area, type AreaSpec, type Daylight, OUTSIDE, type SkyLight, Stage } from "../area";
import type { Kit } from "../kit";
import { model } from "../models";
import { plateKey } from "../prints";
import { house, HOUSE } from "../things/house";

/** Suburban street at the dishonest handler's house. The house faces -z; kerb at z = -9, road to z = -16, more houses round about. */
export const STREET = { kerb: -9.2, far: -16.4, lamp: [7.6, 6.4, -8.6], drive: [-4.95, -1.55] } as const;

const MOOD: Record<Daylight, [number, number, number]> = { day: [0.02, 0.02, 0.02], sunset: [0.55, 0.5, 0.45], night: [1, 0.95, 0.88] };
const LAMP = { at: STREET.lamp, to: [6.4, 0, -10.2], candela: 420, colour: [1, 0.78, 0.5], angle: 1.15 } as const;
const outside = Object.fromEntries(
  Object.entries(OUTSIDE).map(([d, sky]) => [d, { ...sky, mood: MOOD[d as Daylight], ...(d === "night" ? { spots: [{ ...LAMP, at: [...LAMP.at], to: [...LAMP.to], colour: [...LAMP.colour] }] } : {}) }]),
) as Record<Daylight, SkyLight>;

export const HOUSE_SPEC: AreaSpec = {
  name: "house",
  room: { min: [-14, 0, -18], max: [14, 9, 9] },
  eye: [2, 1.7, -7],
  spacing: 2.4,
  exposure: { day: 0.9, sunset: 1.3, night: 4.5 },
  live: { centre: [0, 2, -4], radius: 26 },
  outside,
};

export async function houseFront(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  ground(k);
  house(k, { lit: [1, 3, 4] });
  const others = [
    [17.5, 0.6, 0, "#a9b7bd", "#e3e1d8", "#7b2320", [2]],
    [-17.8, 0.2, 0, "#c4b28d", "#efede4", "#2f4f3f", [4, 5]],
    [33, 1.1, 0, "#8f9a8a", "#e3e1d8", "#33383c", [0]],
    [-35, 0.5, 0, "#b5b8ba", "#e3e1d8", "#7b2320", [3]],
    [5, -26, Math.PI, "#b7a894", "#e8e6dd", "#28506e", [0, 4]],
    [-14, -26.4, Math.PI, "#9fb0a8", "#e8e6dd", "#5c2f2a", [2, 3]],
    [24, -25.7, Math.PI, "#c9c4b8", "#d8d5ca", "#33383c", [5]],
    [-8, 27, 0, "#aab3b8", "#e3e1d8", "#7b2320", [1]],
    [12, 28, 0, "#bfb49a", "#e3e1d8", "#2f4f3f", []],
    [66, -12, -Math.PI / 2, "#a9b7bd", "#e3e1d8", "#7b2320", [1, 4]],
    [70, 6, -Math.PI / 2, "#c4b28d", "#efede4", "#2f4f3f", [2]],
    [-68, -14, Math.PI / 2, "#b7a894", "#e8e6dd", "#28506e", [0, 3]],
    [-66, 5, Math.PI / 2, "#9fb0a8", "#e8e6dd", "#5c2f2a", []],
    [43, -26, Math.PI, "#aab3b8", "#e3e1d8", "#28506e", [2, 4]],
    [-33, -26, Math.PI, "#c9c4b8", "#d8d5ca", "#7b2320", [1]],
  ] as const;
  for (const [x, z, ry, siding, trim, door, lit] of others) k.at(x, 0, z, ry, () => house(k, { siding, trim, door, lit }));
  fences(k);
  yard(k);
  lampPost(k);
  await planting(stage);
  return stage.finish(renderer, HOUSE_SPEC, opts);
}

function ground(k: Kit) {
  const { kerb, far, drive } = STREET;
  k.floor("asphalt", -70, far, 70, kerb, -0.12);
  k.box("concrete#a19d93", 140, 0.13, 0.16, 0, -0.12, kerb + 0.08, { bevel: 0.012 });
  k.box("concrete#a19d93", 140, 0.13, 0.16, 0, -0.12, far - 0.08, { bevel: 0.012 });
  // Pavement slabs, a grass strip, the lawn, the drive with its joints.
  for (const [z0, z1] of [[kerb + 1.5, kerb + 3.0], [far - 3, far - 1.5]] as const)
    for (let x = -48; x < 48; x += 1.5) k.box(`concrete${["#a8a49a", "#a29e94", "#aba79d"][Math.abs(Math.round(x * 2)) % 3]}`, 1.488, 0.06, z1 - z0, x + 0.75, -0.055, (z0 + z1) / 2, { bevel: 0.004 });
  const lawn = "grass#4c5a2c";
  k.floor(lawn, -70, kerb + 3, 70, 60, -0.012);
  k.floor(lawn, -70, kerb + 0.16, 70, kerb + 1.5, -0.012);
  k.floor(lawn, -70, -60, 70, far - 3, -0.012);
  k.floor(lawn, -70, far - 1.5, 70, far - 0.16, -0.012);
  for (let z = kerb + 0.1; z < HOUSE.wing.z0 - 0.05; z += 1.84) for (const s of [0, 1]) {
    const w = (drive[1] - drive[0]) / 2;
    k.box("concrete#9c988d", w - 0.008, 0.09, 1.83, drive[0] + w * (s + 0.5), -0.07, z + 0.915, { bevel: 0.004 });
  }
  for (const x of [17.5, -17.8, 33, -35]) k.box("concrete#9c988d", 3.4, 0.09, 7.4, x - 3.25, -0.07, -5.4, { bevel: 0.004 });
  // Path from the pavement to the porch steps.
  for (let z = kerb + 3.05; z < -2.7; z += 0.8) k.box("concrete#a6a297", 1.1, 0.07, 0.78, 0.9 + Math.sin(z) * 0.02, -0.06, z + 0.39, { bevel: 0.006 });
  k.stain("stain_oil", 1.1, 1.3, -3.1, -5.2, 0.022);
  k.stain("stain_tyre", 0.4, 3.4, -2.4, -4.4, 0.022, 1.57);
  for (const [x, z] of [[4, -12.2], [-9, -14]] as const) {
    k.cyl("steel#5b5e5f", 0.33, 0.012, x, -0.122, z, { sides: 36 });
    for (let i = -3; i <= 3; i++) k.box("steel#4b4e50", 0.5 - Math.abs(i) * 0.05, 0.004, 0.02, x, -0.111, z + i * 0.07, { bevel: 0 });
  }
  k.box("steel#4b4e50", 0.75, 0.03, 0.3, 6.2, -0.13, kerb - 0.17, { bevel: 0.004 });
}

function fences(k: Kit) {
  // Board fences between the back gardens, set back from the front.
  const run = (x: number, z0: number, z1: number) => {
    for (let z = z0; z < z1; z += 0.155) k.box("timber#96866c", 0.018, 1.7 + Math.sin(z * 11) * 0.012, 0.145, x, 0, z, { bevel: 0.002 });
    for (let z = z0; z < z1; z += 2.4) k.box("timber#867760", 0.09, 1.82, 0.09, x + 0.06, 0, z, { bevel: 0.006 });
    for (const y of [0.4, 1.35]) k.box("timber#867760", 0.04, 0.09, z1 - z0, x + 0.03, y, (z0 + z1) / 2, { bevel: 0.004 });
  };
  run(8.6, 2.5, 14);
  run(-8.8, 2.5, 14);
  for (const [x0, x1] of [[5.6, 8.6], [-8.8, -5.6]] as const) for (let x = x0; x < x1; x += 0.155) k.box("timber#96866c", 0.145, 1.7 + Math.sin(x * 9) * 0.012, 0.018, x, 0, 2.5, { bevel: 0.002 });
}

function yard(k: Kit) {
  // Letter box, wheelie bins by the garage, a hose on its reel, a doormat's worth of clutter.
  k.at(-0.6, 0, STREET.kerb + 3.25, 0, () => {
    k.box("wood#7a6248", 0.09, 1.08, 0.09, 0, 0, 0, { bevel: 0.008 });
    k.box("wood#7a6248", 0.09, 0.07, 0.5, 0, 1.02, -0.04, { bevel: 0.006 });
    k.box("gloss#22262a", 0.17, 0.13, 0.47, 0, 1.09, -0.05, { bevel: 0.012 });
    k.cyl("gloss#22262a", 0.085, 0.47, 0, 1.215, -0.05, { axis: "z", sides: 28 });
    k.box("gloss#b3221c", 0.012, 0.16, 0.035, 0.092, 1.16, 0.06, { bevel: 0.002 });
    k.print(plateKey("48", 0.09, 0.07, "#22262a", "#e9e7dd"), 0.09, 0.07, 0.0865, 1.15, -0.1, { ry: Math.PI / 2 });
  });
  for (const [i, c] of ["#2f4a38", "#33383c"].entries()) k.at(-6.15, 0, -0.9 + i * 0.72, -Math.PI / 2, () => {
    k.box(`plastic${c}`, 0.52, 0.92, 0.6, 0, 0.08, 0, { bevel: 0.03 });
    k.box(`plastic${c}`, 0.58, 0.06, 0.7, 0, 1.0, 0.02, { bevel: 0.02, rx: 0.06 });
    k.cyl("rubber", 0.1, 0.05, 0.22, 0.1, -0.28, { axis: "x", sides: 24 });
    k.cyl("rubber", 0.1, 0.05, -0.22, 0.1, -0.28, { axis: "x", sides: 24 });
  });
  k.print(plateKey("48", 0.22, 0.16, "#e6e4db", "#22262a"), 0.22, 0.16, 1.78, 2.2, -0.068, { ry: Math.PI });
  for (let i = 0; i < 6; i++) k.cyl("brick#94523f", 0.13 - i * 0.0, 0.2, 2.3 + (i % 3) * 0.55, 0.4, -1.55, { r2: 0.15, sides: 24 });
}

function lampPost(k: Kit) {
  const [x, y, z] = STREET.lamp;
  k.cyl("steel#7d8285", 0.09, 0.8, x, 0, z + 0.7, { sides: 20 });
  k.pipe("steel#7d8285", [[x, 0.7, z + 0.7], [x, y + 0.12, z + 0.7], [x, y + 0.22, z - 0.2]], 0.045, { bend: 0.6, sides: 14 });
  k.box("paint#5b6063", 0.22, 0.09, 0.56, x, y + 0.13, z - 0.1, { bevel: 0.03 });
  k.box("mood60#ffc67a", 0.16, 0.01, 0.4, x, y + 0.122, z - 0.1, { bevel: 0 });
  // Overhead lines on timber poles across the road.
  for (const px of [-22, 14, 50]) {
    k.cyl("timber#7d705c", 0.15, 9.5, px, 0, STREET.far - 0.9, { r2: 0.11, sides: 16 });
    k.box("timber#7d705c", 2.2, 0.12, 0.1, px, 8.7, STREET.far - 0.9, { bevel: 0.006 });
  }
  for (const [dx, y0] of [[-1, 8.9], [0, 8.9], [1, 8.9], [0.1, 7.4]] as const)
    for (const a of [-58, -22, 14]) k.pipe("rubber#1a1b1d", Array.from({ length: 13 }, (_, i) => [a + i * 3 + dx, y0 - 0.9 * Math.sin((i / 12) * Math.PI), STREET.far - 0.9 + dx * 0.05] as const), 0.012, { sides: 5, bend: 0 });
}

async function planting(stage: Stage) {
  const trees = [[8.4, 9.5, -6.3, 0.4], [-9.5, 8, -5.6, 2.1], [-6, 12, 15, 3.3], [9, 13, 17, 5.2], [24, 10, -6.5, 1.2], [-27, 11, -5.8, 4.1], [-4, 11, -31, 2.7], [15, 10, -21.5, 0.9], [57, 13, -3, 3.9], [58, 12, -21, 0.2], [-58, 13, -5, 2.4], [-57, 12, -20, 5.6], [36, 14, 14, 1.7], [-22, 14, 18, 4.9]] as const;
  for (const [x, h, z, ry] of trees) {
    const tree = await model("tree", h);
    tree.position.set(x, 0, z);
    tree.rotation.y = ry;
    stage.add(tree);
  }
  for (let i = 0; i < 16; i++) {
    const bush = await model("shrub", 0.62 + (i % 3) * 0.12);
    bush.position.set(1.95 + (i % 8) * 0.48, 0, -2.5 - (i > 7 ? 0.34 : 0) - Math.sin(i * 3) * 0.08);
    bush.rotation.y = i * 1.9;
    stage.add(bush);
  }
  const { kerb, drive } = STREET;
  const grass = createGrassField({
    nearCount: 70000,
    farCount: 50000,
    nearRadius: 7,
    farRadius: 12,
    center: [1.5, -5],
    bladeWidth: 0.011,
    bladeHeight: 0.075,
    heightVariance: 0.5,
    baseColor: "#2f3b17",
    tipColor: "#7d8d45",
    windStrength: 0.05,
    maskAt: (x, z) => {
      const onDrive = x > drive[0] - 0.05 && x < drive[1] + 0.05;
      const onPath = Math.abs(x - 0.9) < 0.6 && z > kerb + 3;
      const lawn = z > kerb + 3.05 && z < (x > HOUSE.wing.x1 ? -2.15 : HOUSE.wing.z0 - 0.1);
      const strip = z > kerb + 0.2 && z < kerb + 1.45;
      return (lawn || strip) && !onDrive && !onPath ? 1 : 0;
    },
    castShadow: false,
    seed: 5,
  });
  stage.add(grass.group);
  stage.tick((t) => grass.update(t));
}
