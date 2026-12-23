import * as THREE from "three";

import { type Larder, type Mix, mound, stacks } from "../food";
import { dice, type Dice, fuse, lathe, mesh, place, prop, rod, sign, slab } from "../kit";
import type { V3 } from "../layout";
import type { Materials } from "../materials";
import { RECIPES } from "../recipes";
import { kitchenMat } from "./kitchen-dressing";
import type { Shop } from "./stations";

const TOP = 0.9;
const WALL_Z = -14;
const PIT_Z = -13.5;

const paint = (name: string, color: string, roughness: number) => {
  const m = new THREE.MeshStandardMaterial({ color, roughness });
  m.name = name;
  return m;
};
const pipe = (points: V3[], radius: number, material: THREE.Material, g: THREE.Object3D, steps = 40) =>
  mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), steps, radius, 10), material, [0, 0, 0], g);

export function pitBench(m: Materials, g: THREE.Object3D, [x, z]: [number, number], w: number, d = 0.75, back = false) {
  slab(w, 0.04, d, m.steel, [x, TOP - 0.04, z], g, 0.005);
  slab(w - 0.1, 0.03, d - 0.1, m.steel, [x, 0.25, z], g, 0.004);
  if (back) slab(w, 0.1, 0.02, m.steel, [x, TOP, z - d / 2 + 0.01], g, 0.004);
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const [lx, lz] = [x + sx * (w / 2 - 0.06), z + sz * (d / 2 - 0.06)];
      rod([lx, 0.05, lz], [lx, TOP - 0.04, lz], 0.02, m.steel, g);
      mesh(new THREE.CylinderGeometry(0.024, 0.028, 0.05, 14), m.blackMatte, [lx, 0.025, lz], g);
    }
}

export function dishMachine(m: Materials, rack: THREE.Object3D) {
  const g = new THREE.Group();
  for (const x of [-0.27, 0.27]) for (const z of [-0.27, 0.27]) mesh(new THREE.CylinderGeometry(0.02, 0.026, 0.12, 14), m.blackMatte, [x, 0.06, z], g);
  slab(0.66, 0.7, 0.68, m.applianceSteel, [0, 0.12, 0], g, 0.012);
  slab(0.6, 0.4, 0.012, m.applianceSteel, [0, 0.16, 0.342], g, 0.006);
  for (const [w, h, x, y] of [[0.6, 0.004, 0, 0.158], [0.6, 0.004, 0, 0.562], [0.004, 0.4, -0.302, 0.16], [0.004, 0.4, 0.302, 0.16]] as const) slab(w, h, 0.004, m.blackMatte, [x, y, 0.343], g, 0.001);
  slab(0.6, 0.15, 0.02, m.black, [0, 0.6, 0.342], g, 0.006);
  slab(0.12, 0.05, 0.004, m.panel, [-0.2, 0.655, 0.352], g, 0.002);
  for (const [i, colour] of [m.green, m.white, m.red].entries()) mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.012, 24).rotateX(Math.PI / 2), colour, [0.02 + i * 0.075, 0.68, 0.356], g);
  slab(0.7, 0.06, 0.72, m.applianceSteel, [0, 0.82, 0], g, 0.008);
  place(rack, g, [0, 0.885, 0], Math.PI / 2);
  for (const x of [-0.31, 0.31]) slab(0.05, 1.0, 0.05, m.applianceSteel, [x, 0.88, -0.32], g, 0.006);
  const hood = new THREE.Group();
  for (const [w, d, x, z] of [[0.66, 0.02, 0, 0.32], [0.66, 0.02, 0, -0.28], [0.02, 0.6, -0.32, 0.02], [0.02, 0.6, 0.32, 0.02]] as const) slab(w, 0.42, d, m.applianceSteel, [x, 0, z], hood, 0.006);
  slab(0.66, 0.06, 0.62, m.applianceSteel, [0, 0.42, 0.02], hood, 0.02);
  rod([-0.4, 0.06, 0.42], [0.4, 0.06, 0.42], 0.016, m.blackMatte, hood);
  for (const x of [-0.38, 0.38]) rod([x, 0.06, 0.42], [x, 0.14, -0.28], 0.012, m.applianceSteel, hood);
  hood.position.y = 1.36;
  g.add(hood);
  return g;
}

export function busTub(g: THREE.Object3D, at: V3, colour: THREE.Material) {
  const [w, h, d] = [0.5, 0.14, 0.36];
  slab(w - 0.03, 0.008, d - 0.03, colour, at, g, 0.003);
  for (const s of [-1, 1]) {
    slab(w, h, 0.01, colour, [at[0], at[1], at[2] + (s * d) / 2], g, 0.004);
    slab(0.01, h, d, colour, [at[0] + (s * w) / 2, at[1], at[2]], g, 0.004);
  }
}

export function sprayArm(m: Materials, g: THREE.Object3D) {
  const [sx, sz] = [-11.25, -13.86];
  rod([sx, 0.5, sz], [sx, 1.62, sz], 0.012, m.chrome, g);
  rod([sx, 1.3, WALL_Z], [sx, 1.3, sz], 0.008, m.chrome, g);
  mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.006, 20).rotateX(Math.PI / 2), m.chrome, [sx, 1.3, WALL_Z + 0.004], g);
  const coil: V3[] = Array.from({ length: 90 }, (_, i) => {
    const k = i / 89;
    const arc = Math.PI * k;
    const c: V3 = [sx, 1.75 + Math.sin(arc) * 0.17 - Math.max(0, k - 0.75) * 0.9, sz + 0.17 - Math.cos(arc) * 0.17];
    const a = i * 1.1;
    return [c[0] + Math.cos(a) * 0.016, c[1] + Math.sin(a) * 0.016 * Math.cos(arc), c[2] + Math.sin(a) * 0.016 * Math.sin(arc)];
  });
  pipe(coil, 0.0032, m.chrome, g, 420);
  pipe([[sx, 1.6, sz], [sx, 1.86, sz + 0.06], [sx, 1.92, sz + 0.17], [sx, 1.8, sz + 0.3], [sx, 1.5, sz + 0.34]], 0.0085, m.blackMatte, g);
  rod([sx, 1.5, sz + 0.34], [sx, 1.36, sz + 0.36], 0.015, m.blackMatte, g);
  const nozzle = lathe([[0, 0], [0.026, 0], [0.028, 0.012], [0.014, 0.03], [0, 0.03]], m.chrome, 20);
  nozzle.position.set(sx, 1.335, sz + 0.36);
  g.add(nozzle);
  slab(0.008, 0.11, 0.02, m.chrome, [sx, 1.38, sz + 0.378], g, 0.003);
}

export function pitPans(m: Materials, g: THREE.Object3D, roll: Dice, at: V3, n: number, w = 0.33, d = 0.27) {
  for (let i = 0; i < n; i++) {
    slab(w, 0.005, d, m.steel, [at[0] + roll.span(-0.004, 0.004), at[1] + i * 0.022 + 0.017, at[2]], g, 0.002);
    slab(w - 0.03, 0.018, d - 0.03, m.steel, [at[0], at[1] + i * 0.022, at[2]], g, 0.004);
  }
}

export function glassRack(m: Materials, g: THREE.Object3D, blue: THREE.Material, at: V3) {
  slab(0.5, 0.09, 0.34, blue, at, g, 0.008);
  for (let x = 0; x < 6; x++) for (let z = 0; z < 4; z++) mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.1, 14, 1, true), m.tumblerGlass, [at[0] - 0.2 + x * 0.08, at[1] + 0.12, at[2] - 0.12 + z * 0.08], g).castShadow = false;
}

export function supplyPipe(m: Materials, g: THREE.Object3D, x: number, y: number, colour: THREE.Material) {
  rod([x, y, WALL_Z + 0.06], [x, 2.62, WALL_Z + 0.06], 0.011, m.copper, g);
  pipe([[x, y + 0.004, WALL_Z + 0.06], [x, y - 0.03, WALL_Z + 0.055], [x, y - 0.045, WALL_Z + 0.03], [x, y - 0.045, WALL_Z]], 0.011, m.copper, g, 16);
  mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.05, 18), m.brass, [x, y + 0.16, WALL_Z + 0.06], g);
  slab(0.014, 0.012, 0.075, colour, [x, y + 0.154, WALL_Z + 0.105], g, 0.003);
  mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.006, 24).rotateX(Math.PI / 2), m.chrome, [x, y - 0.045, WALL_Z + 0.003], g);
  for (let k = y + 0.5; k < 2.5; k += 0.6) slab(0.04, 0.02, 0.06, m.steel, [x, k, WALL_Z + 0.03], g, 0.003);
}

export function airDuct(m: Materials, g: THREE.Object3D, pipeGrey: THREE.Material) {
  const duct = mesh(new THREE.CylinderGeometry(0.2, 0.2, 23, 40, 1, true).rotateZ(Math.PI / 2), pipeGrey, [-2.2, 2.88, -12.35], g);
  duct.name = "Duct";
  for (let x = -13; x < 9; x += 1.2) mesh(new THREE.TorusGeometry(0.203, 0.008, 8, 40).rotateY(Math.PI / 2), pipeGrey, [x, 2.88, -12.35], g);
  for (let x = -12.4; x < 9; x += 2.4) {
    slab(0.5, 0.1, 0.22, pipeGrey, [x, 2.61, -12.35], g, 0.006);
    for (let k = -2; k <= 2; k++) slab(0.46, 0.006, 0.006, m.blackMatte, [x, 2.606, -12.35 + k * 0.038], g, 0.001);
  }
  rod([-13.9, 3.08, -10.4], [9.8, 3.08, -10.4], 0.016, m.red, g);
  for (let x = -12.5; x < 9.6; x += 3) {
    rod([x, 3.08, -10.4], [x, 3.0, -10.4], 0.01, m.red, g);
    mesh(new THREE.CylinderGeometry(0.02, 0.006, 0.02, 12), m.brass, [x, 2.99, -10.4], g);
  }
}

export function notice(group: THREE.Object3D, w: number, h: number, at: V3, yaw: number, opts: Parameters<typeof sign>[2]) {
  const s = sign(w, h, { font: "Arial", weight: "700", pxPerM: 1600, ...opts });
  s.position.set(...at);
  s.rotation.y = yaw;
  group.add(s);
}

export const NOTICES = {
  handWash: { w: 0.42, h: 0.28, opts: { bg: "#1f5f9e", ink: "#ffffff", lines: [{ text: "WASH YOUR HANDS", size: 0.15, y: 0.3 }, { text: "20 seconds, soap, warm water", size: 0.085, y: 0.56, weight: "400" }, { text: "before you touch food", size: 0.085, y: 0.74, weight: "400" }] } },
  shiftRota: { w: 0.4, h: 0.55, opts: { bg: "#f2f0ea", ink: "#25282b", lines: [{ text: "SHIFT ROTA", size: 0.08, y: 0.1 }, ...["Mon  Marco  Lily  Ken", "Tue  Daniel  Sofia  Ken", "Wed  Marco  Emma  Ada", "Thu  Daniel  Lily  Ada", "Fri  Marco  Sofia  Ken", "Sat  all hands", "Sun  all hands"].map((text, i) => ({ text, size: 0.05, y: 0.24 + i * 0.1, weight: "400" }))] } },
};

export function prepBowl(m: Materials, food: Larder, g: THREE.Object3D, group: THREE.Object3D, x: number, z: number, r: number, base: string, mix: Mix[]) {
  const shell = lathe([[0, 0], [r * 0.45, 0], [r * 0.8, r * 0.3], [r, r * 0.68], [r * 1.04, r * 0.69], [r * 0.97, r * 0.66], [r * 0.76, r * 0.31], [0, 0.006]], m.chrome, 44);
  shell.position.set(x, TOP, z);
  g.add(shell);
  const inside = mound("prep bowl", { w: r * 1.78, d: r * 1.78, round: true, dome: r * 0.3, base, mix, seed: Math.round(r * 100) });
  inside.position.set(x, TOP + r * 0.6, z);
  group.add(inside);
}

export function panTrolley(shop: Shop, g: THREE.Object3D, group: THREE.Object3D) {
  const { m } = shop;
  const trolley: V3 = [-12.1, 0, -10.9];
  for (const x of [-0.21, 0.21]) for (const z of [-0.29, 0.29]) {
    rod([trolley[0] + x, 0.1, trolley[2] + z], [trolley[0] + x, 1.6, trolley[2] + z], 0.013, m.steel, g);
    mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.025, 18).rotateZ(Math.PI / 2), m.rubber, [trolley[0] + x, 0.045, trolley[2] + z], g);
  }
  (["Cherry Tomatoes", "Sweetcorn", "Green Beans", "Smoked Sausage", "Baby Greens"] as const).forEach((name, i) => {
    const y = 0.34 + i * 0.28;
    for (const x of [-0.19, 0.19]) slab(0.03, 0.012, 0.58, m.steel, [trolley[0] + x, y - 0.012, trolley[2]], g, 0.002);
    const { group: full } = RECIPES[name](shop);
    place(full, group, [trolley[0], y, trolley[2]]);
  });
}

export function carton(g: THREE.Object3D, card: THREE.Material, tape: THREE.Material, x: number, y: number, z: number, [w, h, d]: V3, yaw = 0) {
  const c = new THREE.Group();
  slab(w, h, d, card, [0, 0, 0], c, 0.004);
  slab(0.05, 0.002, d + 0.002, tape, [0, h, 0], c, 0.0005);
  slab(0.05, 0.07, 0.002, tape, [0, h - 0.07, d / 2], c, 0.0005);
  c.position.set(x, y, z);
  c.rotation.y = yaw;
  g.add(c);
}

export function tin(m: Materials, g: THREE.Object3D, x: number, y: number, z: number, colour: THREE.Material) {
  mesh(new THREE.CylinderGeometry(0.076, 0.076, 0.15, 26), colour, [x, y + 0.085, z], g);
  for (const k of [0.008, 0.164]) mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.008, 26), m.chrome, [x, y + k, z], g);
}

export function flourSack(g: THREE.Object3D, roll: Dice, sack: THREE.Material, i: number) {
  const bag = mesh(new THREE.BoxGeometry(0.62, 0.15, 0.4, 14, 5, 10), sack, [-11.1 + (i % 2) * 0.03, 0.09 + i * 0.135, -9.1], g);
  const p = bag.geometry.getAttribute("position");
  for (let v = 0; v < p.count; v++) {
    const [a, b] = [Math.abs(p.getX(v)) / 0.31, Math.abs(p.getZ(v)) / 0.2];
    p.setY(v, p.getY(v) * (1.12 - 0.55 * a ** 4) * (1 - 0.35 * b ** 5) + 0.006 * Math.sin(p.getX(v) * 30 + i) * Math.sin(p.getZ(v) * 26));
  }
  bag.geometry.computeVertexNormals();
  bag.rotation.y = roll.span(-0.08, 0.08);
}

export function linedBin(m: Materials, g: THREE.Object3D, x: number, z: number, colour: THREE.Material) {
  const b = lathe([[0, 0], [0.19, 0], [0.225, 0.6], [0.24, 0.62], [0.24, 0.65], [0.21, 0.65], [0.2, 0.2], [0, 0.2]], colour, 36);
  b.position.set(x, 0, z);
  g.add(b);
  const liner = lathe([[0.243, 0.56], [0.246, 0.655], [0.215, 0.66], [0.2, 0.5], [0, 0.46]], m.rubber, 36);
  liner.position.set(x, 0, z);
  g.add(liner);
}

export function mopBucket(m: Materials, g: THREE.Object3D, yellow: THREE.Material) {
  const mop: V3 = [-6.2, 0, -12.6];
  slab(0.42, 0.3, 0.28, yellow, [mop[0], 0.07, mop[2]], g, 0.03);
  slab(0.24, 0.16, 0.22, yellow, [mop[0] - 0.08, 0.37, mop[2]], g, 0.02);
  for (const x of [-0.17, 0.17]) for (const z of [-0.1, 0.1]) mesh(new THREE.SphereGeometry(0.035, 12, 10), m.rubber, [mop[0] + x, 0.035, mop[2] + z], g);
  rod([mop[0] + 0.08, 0.3, mop[2]], [mop[0] + 0.2, 1.45, mop[2] - 0.35], 0.012, paint("mop handle", "#b98b56", 0.7), g);
}

export function wetFloorSign(g: THREE.Object3D, group: THREE.Object3D, yellow: THREE.Material) {
  for (const s of [-1, 1]) slab(0.27, 0.6, 0.014, yellow, [-7.6, 0, -12.2 + s * 0.11], g, 0.006).rotation.x = -s * 0.19;
  notice(group, 0.2, 0.3, [-7.6, 0.33, -12.066], 0, { bg: "#e0b31c", ink: "#1d1d1d", lines: [{ text: "CAUTION", size: 0.17, y: 0.28 }, { text: "WET", size: 0.17, y: 0.56 }, { text: "FLOOR", size: 0.17, y: 0.78 }] });
  (group.children.at(-1) as THREE.Object3D).rotation.x = -0.19;
}

export async function dressBackKitchen(shop: Shop) {
  const { m, food, china, ware } = shop;
  const group = new THREE.Group();
  group.name = "Back kitchen";
  const g = new THREE.Group();
  const roll = dice(77);
  const rack = fuse(await prop("models/kitchen/dish-rack.glb", { long: 0.5 }), "Dish rack");
  const put = (o: THREE.Object3D, at: V3, yaw = 0) => place(o, group, at, yaw);
  const blue = paint("blue rack", "#2f6ea3", 0.5);
  const card = paint("cardboard", "#a88257", 0.9);
  const tape = paint("parcel tape", "#c9a779", 0.4);
  const yellow = paint("yellow plastic", "#e0b31c", 0.45);
  const sack = paint("flour sack", "#d9cdb4", 0.95);
  const pipeGrey = paint("galvanised duct", "#a3a7a9", 0.42);
  pipeGrey.metalness = 0.75;

  pitBench(m, g, [-13.2, PIT_Z], 1.35, 0.78, true);
  put(dishMachine(m, rack), [-9.55, 0, PIT_Z]);
  const dirty = stacks(china, "plate", [[-13.6, -13.55, 17], [-13.3, -13.6, 11]], 41);
  dirty.position.y = TOP;
  const bowls = stacks(china, "bowl", [[-13.62, -13.27, 9], [-13.42, -13.24, 6]], 42);
  bowls.position.y = TOP;
  group.add(dirty, bowls);
  const scraps = paint("sauce left on plates", "#7a2d12", 0.35);
  for (const [x, z, y] of [[-13.6, -13.55, 17], [-13.3, -13.6, 11]] as const)
    for (let i = 0; i < 5; i++) mesh(new THREE.SphereGeometry(0.02, 12, 8), i % 2 ? scraps : sack, [x + roll.span(-0.06, 0.06), TOP + y * 0.0075 + 0.012, z + roll.span(-0.06, 0.06)], g).scale.set(roll.span(0.6, 1.5), 0.16, roll.span(0.6, 1.4));
  busTub(g, [-12.86, TOP, -13.42], m.blackMatte);
  for (let i = 0; i < 12; i++) place([ware.fork, ware.knife, ware.spoon][i % 3]!, group, [-12.86 + roll.span(-0.14, 0.14), TOP + 0.018 + i * 0.005, -13.42 + roll.span(-0.06, 0.06)], roll() * 6.28);

  sprayArm(m, g);

  for (const y of [1.52, 1.98]) {
    for (const [x, w] of [[-12.75, 2.2], [-7.6, 3.2]] as const) {
      slab(w, 0.025, 0.36, m.steel, [x, y, WALL_Z + 0.19], g, 0.004);
      for (const k of [-0.42, 0.42]) slab(0.025, 0.15, 0.28, m.steel, [x + k * w, y - 0.15, WALL_Z + 0.15], g, 0.004);
    }
  }
  glassRack(m, g, blue, [-13.4, 1.545, WALL_Z + 0.19]);
  glassRack(m, g, blue, [-12.8, 1.545, WALL_Z + 0.19]);
  glassRack(m, g, blue, [-13.1, 2.005, WALL_Z + 0.19]);
  pitPans(m, g, roll, [-12.2, 1.545, WALL_Z + 0.19], 9);
  pitPans(m, g, roll, [-12.3, 2.005, WALL_Z + 0.19], 12);
  put(rack, [-8.8, 1.545, WALL_Z + 0.2], Math.PI / 2);
  put(rack, [-8.15, 1.545, WALL_Z + 0.2], Math.PI / 2);
  const clean = stacks(china, "bowl", [-7.6, -7.4, -7.2, -7.0, -6.8].map((x, i) => [x, WALL_Z + 0.19, 7 + (i % 3)]), 43);
  clean.position.y = 1.545;
  const small = stacks(china, "smallPlate", [-8.9, -8.65, -8.4, -8.1, -7.85].map((x, i) => [x, WALL_Z + 0.19, 16 - i]), 44);
  small.position.y = 2.005;
  group.add(clean, small);
  pitPans(m, g, roll, [-7.3, 2.005, WALL_Z + 0.19], 10);
  pitPans(m, g, roll, [-6.9, 2.005, WALL_Z + 0.19], 6);
  put(rack, [-6.35, TOP, PIT_Z], Math.PI / 2);

  for (const [y, r, mat] of [[2.62, 0.022, m.copper], [2.7, 0.022, m.copper], [2.82, 0.045, m.white]] as const) {
    rod([-13.95, y, WALL_Z + 0.07], [9.8, y, WALL_Z + 0.07], r, mat, g);
    for (let x = -13; x < 9.6; x += 1.9) slab(0.03, r * 2 + 0.03, 0.09, m.steel, [x, y - r - 0.015, WALL_Z + 0.05], g, 0.003);
  }
  for (const [x, colour] of [[-11.62, m.red], [-11.46, blue], [-9.8, blue]] as const) supplyPipe(m, g, x, TOP + 0.24, colour);
  airDuct(m, g, pipeGrey);
  slab(0.5, 0.7, 0.14, m.applianceSteel, [-5.75, 1.25, WALL_Z + 0.07], g, 0.006);
  slab(0.02, 0.1, 0.02, m.blackMatte, [-5.56, 1.55, WALL_Z + 0.15], g, 0.003);
  notice(group, NOTICES.handWash.w, NOTICES.handWash.h, [-10.35, 1.95, WALL_Z + 0.012], 0, NOTICES.handWash.opts);
  notice(group, NOTICES.shiftRota.w, NOTICES.shiftRota.h, [-13.985, 1.75, -12.3], Math.PI / 2, NOTICES.shiftRota.opts);

  pitBench(m, g, [-9.3, -11.15], 3.0, 0.85);
  const board = (x: number, colour: THREE.Material) => slab(0.5, 0.02, 0.34, colour, [x, TOP, -11.12], g, 0.006);
  board(-10.2, paint("green board", "#3f8f55", 0.6));
  board(-8.5, paint("white board", "#e6e4dc", 0.6));
  prepBowl(m, food, g, group, -9.6, -11.2, 0.21, "#2c4418", (["lettuceA", "lettuceB", "romaineA", "lolloA"] as const).map((name) => ({ food: food.leaf[name], n: 26, tilt: 0.85, deep: 0.03, scale: [0.7, 1], merge: true })));
  prepBowl(m, food, g, group, -9.12, -11.05, 0.17, "#8f1d10", [{ food: food.cut.tomato, n: 110, tilt: 1.5, deep: 0.012 }]);
  prepBowl(m, food, g, group, -8.0, -11.2, 0.19, "#7a4a1c", [{ food: food.cut.potato, n: 90, tilt: 0.9, deep: 0.018, scale: [0.8, 1.1] }]);
  for (const [i, x] of [-10.36, -10.28, -10.2, -10.1, -10.02].entries()) put(food.cut.cucumber, [x, TOP + 0.024, -11.12 + (i % 2) * 0.03], i);
  put(food.cut.roastJoint, [-8.5, TOP + 0.02, -11.12], 0.6);
  pitPans(m, g, roll, [-9.9, 0.28, -11.15], 14, 0.53, 0.33);
  pitPans(m, g, roll, [-9.2, 0.28, -11.15], 9, 0.53, 0.33);
  pitPans(m, g, roll, [-8.5, 0.28, -11.15], 12, 0.53, 0.33);

  panTrolley(shop, g, group);

  const tomatoTin = paint("tomato tin", "#a92a1a", 0.35);
  const cornTin = paint("sweetcorn tin", "#d5a521", 0.35);
  const [shelfX, shelfZ] = [-13.4, -10.8];
  [0.45, 0.87, 1.3, 1.72].forEach((y, level) => {
    for (let k = 0; k < 4; k++) {
      const z = shelfZ - 0.55 + k * 0.37;
      if ((level + k) % 3 === 0) carton(g, card, tape, shelfX, y, z, [0.32, 0.26, 0.3], roll.span(-0.08, 0.08));
      else for (const x of [-0.09, 0.08]) for (const dz of [-0.08, 0.08]) tin(m, g, shelfX + x, y, z + dz, (level + k) % 2 ? tomatoTin : cornTin);
    }
  });
  for (const [x, y, z, w, h, d, yaw] of [[-13.5, 0, -9.35, 0.6, 0.42, 0.42, 0.05], [-13.48, 0.42, -9.37, 0.55, 0.34, 0.4, -0.08], [-12.85, 0, -9.3, 0.48, 0.36, 0.4, 0.2], [-13.45, 0.76, -9.36, 0.42, 0.28, 0.36, 0.1]] as const) carton(g, card, tape, x, y, z, [w, h, d], yaw);
  for (let i = 0; i < 5; i++) flourSack(g, roll, sack, i);

  slab(2.3, 0.014, 0.8, kitchenMat(), [-11.4, 0, -12.75], g, 0.005);
  slab(0.32, 0.004, 0.32, m.chrome, [-10.0, 0, -12.1], g, 0.001);
  for (let i = -5; i <= 5; i++) slab(0.013, 0.002, 0.27, m.blackMatte, [-10.0 + i * 0.026, 0.003, -12.1], g, 0.0005);
  linedBin(m, g, -12.35, -12.85, paint("grey bin", "#6f7476", 0.6));
  linedBin(m, g, -8.5, -12.75, paint("grey bin 2", "#6f7476", 0.6));
  mopBucket(m, g, yellow);
  wetFloorSign(g, group, yellow);

  group.add(fuse(g, "Back kitchen things"));
  return group;
}
