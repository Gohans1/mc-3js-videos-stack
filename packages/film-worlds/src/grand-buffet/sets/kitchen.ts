import { createFlame } from "film-stage/surfaces";
import * as THREE from "three";

import { heap, type Larder } from "../food";
import { dice, flock, fuse, lathe, pane, panels, place, pose, prop, rod, slab } from "../kit";
import { BACK_OF_HOUSE_Z, KITCHEN, type V3 } from "../layout";
import type { Materials } from "../materials";
import { type RecipeName, RECIPES, SIDES } from "../recipes";
import { dressBackKitchen } from "./back-kitchen";
import { dressKitchen } from "./kitchen-dressing";
import { PASS } from "./shell";
import type { Shop } from "./stations";

const FRY_CARTON = /^\uFFFD{18}/;
const LINE_Z = -7.85;
const TOP = 0.9;

const HOB = 0.96;
const PASS_Z = -5.5;
const GRILL_X = 1.15;

export const KITCHEN_PROPS = {
  line: () => prop("models/kitchen/line.glb", { long: 4.14, drop: (n) => FRY_CARTON.test(n) }).then(mattedLine),
  stove: (m: Materials) => prop("models/kitchen/stove.glb", { turn: [0, Math.PI, 0], tall: 1.0, skin: m.applianceSteel }),
  fryer: (m: Materials) => prop("models/kitchen/fryer.glb", { turn: [0, Math.PI, 0], tall: 1.0, skin: m.applianceSteel }),
  fridge: (m: Materials) => prop("models/kitchen/fridge-steel.glb", { tall: 2.0, skin: m.applianceSteel }),
  shelving: () => prop("models/kitchen/shelving.glb", { tall: 1.9 }),
  sink: (m: Materials) => prop("models/kitchen/sink.glb", { long: 2.1, skin: m.applianceSteel }),
  stockpot: () => prop("models/kitchen/stockpot.glb", { tall: 0.3, rough: 0.36 }),
  pot: () => prop("models/kitchen/pot-black.glb", { tall: 0.26 }),
  knife: () => prop("models/kitchen/knife.glb", { long: 0.33 }),
} satisfies Record<string, (m: Materials) => Promise<THREE.Group>>;

function mattedLine(line: THREE.Group) {
  line.traverse((o) => {
    if (o instanceof THREE.Mesh && (o.material as THREE.Material).name === "frtr") Object.assign(o.material as THREE.MeshStandardMaterial, { metalnessMap: null, roughnessMap: null, metalness: 0.8, roughness: 0.42 });
  });
  return line;
}

export function kitchenShell(m: Materials, still: THREE.Object3D) {
  const { x0, x1, z0, z1, h } = KITCHEN;
  const shellBox = (w: number, hh: number, d: number, mat: THREE.Material, at: V3) => {
    const b = slab(w, hh, d, mat, at, still, 0.001);
    b.castShadow = true;
    return b;
  };
  shellBox(x1 - x0, 0.1, z1 - z0, m.quarry, [(x0 + x1) / 2, -0.1, (z0 + z1) / 2 - 0.0]);
  shellBox(x1 - x0, 0.08, z1 - z0 - 0.14, m.white, [(x0 + x1) / 2, h, (z0 + z1) / 2 - 0.07]);
  for (const x of [x0 - 0.07, x1 + 0.07]) shellBox(0.14, h, z1 - z0, m.whiteTile, [x, 0, (z0 + z1) / 2]);
  shellBox(x1 - x0, h, 0.14, m.whiteTile, [0, 0, z0 - 0.07]);
  const gap: [number, number] = [11.0, 12.6];
  const bz = BACK_OF_HOUSE_Z - 0.07;
  shellBox(gap[0] - x0, h, 0.14, m.whiteTile, [(x0 + gap[0]) / 2, 0, bz]);
  shellBox(x1 - gap[1], h, 0.14, m.whiteTile, [(x1 + gap[1]) / 2, 0, bz]);
  shellBox(gap[1] - gap[0], h - 2.2, 0.14, m.whiteTile, [(gap[0] + gap[1]) / 2, 2.2, bz]);
  for (let x = -12; x <= 12.1; x += 3) for (const z of [-6.25, -11.2]) slab(1.2, 0.02, 0.3, m.panel, [x, h - 0.025, z], still, 0.004);
}

export function passShelf(m: Materials, still: THREE.Object3D) {
  const passW = PASS.x1 - PASS.x0 - 0.2;
  const px = (PASS.x0 + PASS.x1) / 2;
  const pz = PASS_Z;
  slab(passW, 0.04, 0.7, m.steel, [px, TOP - 0.04, pz], still, 0.004);
  slab(passW, 0.03, 0.6, m.steel, [px, 0.2, pz], still, 0.004);
  for (let x = PASS.x0 + 0.2; x < PASS.x1; x += 2.05) for (const z of [pz - 0.3, pz + 0.3]) rod([x, 0, z], [x, TOP - 0.04, z], 0.02, m.chrome, still);
  const railY = 2.02;
  rod([PASS.x0 + 0.1, railY, pz + 0.12], [PASS.x1 - 0.1, railY, pz + 0.12], 0.016, m.brass, still);
  for (let x = PASS.x0 + 0.1; x <= PASS.x1; x += 4.15) rod([x, railY, pz + 0.12], [x, 2.75, pz + 0.12], 0.01, m.brass, still);
}

export function lineBench(m: Materials, still: THREE.Object3D, x: number, w: number, d = 0.8, under = true) {
  slab(w, 0.05, d, m.steel, [x, TOP - 0.05, LINE_Z], still, 0.004);
  if (under) slab(w - 0.02, TOP - 0.17, d - 0.06, m.steel, [x, 0.12, LINE_Z], still, 0.004);
  for (let i = 0; i < Math.round(w / 0.5); i++) {
    const dx = x - w / 2 + (i + 0.5) * (w / Math.round(w / 0.5));
    slab(w / Math.round(w / 0.5) - 0.02, 0.55, 0.012, m.applianceSteel, [dx, 0.2, LINE_Z + d / 2 - 0.028], still, 0.004);
    rod([dx - 0.12, 0.7, LINE_Z + d / 2], [dx + 0.12, 0.7, LINE_Z + d / 2], 0.009, m.black, still);
  }
}

export function charGrill(m: Materials, food: Larder, still: THREE.Object3D, group: THREE.Object3D) {
  const grillX = GRILL_X;
  lineBench(m, still, grillX, 1.9);
  slab(1.8, 0.14, 0.62, m.black, [grillX, TOP - 0.01, LINE_Z + 0.04], still, 0.006);
  const ember = m.heat.clone();
  ember.name = "embers";
  ember.color.set("#3a0f05");
  ember.emissive.set("#ff4a12");
  ember.emissiveIntensity = 5;
  const coals = slab(1.7, 0.02, 0.52, ember, [grillX, TOP + 0.125, LINE_Z + 0.04], group, 0.002);
  for (let i = 0; i < 46; i++) rod([grillX - 0.86 + i * 0.0382, TOP + 0.2, LINE_Z - 0.22], [grillX - 0.86 + i * 0.0382, TOP + 0.2, LINE_Z + 0.3], 0.005, m.black, still, 6);
  for (const z of [-0.25, 0.33]) slab(1.8, 0.1, 0.03, m.black, [grillX, TOP + 0.12, LINE_Z + z], still, 0.004);
  const flames: ReturnType<typeof createFlame>[] = [];
  for (let i = 0; i < 4; i++) {
    const f = createFlame({ preset: "campfire", height: 0.26 + (i % 2) * 0.12, width: 0.3, seed: i * 2.3 + 1, intensity: 0.8 });
    f.mesh.position.set(grillX - 0.62 + i * 0.42, TOP + 0.12, LINE_Z + 0.02);
    group.add(f.mesh);
    flames.push(f);
  }
  const onGrill = (o: THREE.Object3D, list: [number, number, number][], name: string) =>
    group.add(flock(o, list.map(([x, z, yaw]) => pose([grillX + x, TOP + 0.207, LINE_Z + z], [0, yaw, 0])), name));
  onGrill(food.tomahawk, [[-0.68, 0.06, 0.3], [-0.3, 0.1, 0.1]], "Tomahawks on the grill");
  onGrill(food.sausage, [[0.08, 0.16, 0.2], [0.14, 0.02, 0.1], [0.2, -0.1, 0.25]], "Sausages on the grill");
  onGrill(food.drumstick, [[0.46, 0.14, 0.5], [0.6, 0.02, 1.1], [0.72, 0.16, 0.2], [0.5, -0.1, 2.0]], "Chicken on the grill");
  return { coals, flames };
}

export function skillet(m: Materials, still: THREE.Object3D, group: THREE.Object3D, x: number, z: number, inside?: THREE.Object3D) {
  const s = new THREE.Group();
  s.add(lathe([[0, 0], [0.12, 0], [0.15, 0.045], [0.146, 0.045], [0.117, 0.006], [0, 0.006]], m.black, 36));
  rod([0.14, 0.04, 0.02], [0.35, 0.075, 0.05], 0.011, m.blackMatte, s);
  s.position.set(x, HOB, LINE_Z + z);
  s.rotation.y = -1.1;
  still.add(s);
  if (inside) group.add(flock(inside, [pose([x, HOB + 0.008, LINE_Z + z])], "In the pan"));
  return s;
}

export function griddle(m: Materials, food: Larder, still: THREE.Object3D, group: THREE.Object3D) {
  lineBench(m, still, 5.5, 1.5);
  slab(1.4, 0.1, 0.62, m.black, [5.5, TOP, LINE_Z + 0.04], still, 0.006);
  slab(1.36, 0.012, 0.56, m.steel, [5.5, TOP + 0.1, LINE_Z + 0.04], still, 0.004);
  group.add(heapOn(food.cut.ribRack, [5.08, TOP + 0.112, LINE_Z + 0.05], "Griddle meat"));
  for (let i = 0; i < 3; i++) group.add(flock(food.drumstick, [pose([5.6 + i * 0.17, TOP + 0.112, LINE_Z + (i % 2) * 0.16], [0, i, 0])], "Griddle chicken"));
}

export function rotisserie(m: Materials, food: Larder, still: THREE.Object3D, group: THREE.Object3D) {
  const roX = 7.45;
  slab(1.7, TOP, 0.82, m.steel, [roX, 0, LINE_Z], still, 0.006);
  for (const y of [TOP, TOP + 1.0]) slab(1.7, 0.07, 0.8, m.black, [roX, y, LINE_Z], still, 0.006);
  for (const s of [-1, 1]) slab(0.06, 1.0, 0.8, m.black, [roX + s * 0.82, TOP, LINE_Z], still, 0.006);
  slab(1.6, 1.0, 0.02, m.copper, [roX, TOP, LINE_Z - 0.38], still);
  slab(1.5, 0.02, 0.06, m.heat, [roX, TOP + 0.97, LINE_Z - 0.2], still, 0.004);
  pane(1.58, 0.92, m.glass, [roX, TOP + 0.53, LINE_Z + 0.39], [0, 0, 0], still);
  const spits: THREE.Group[] = [];
  for (const y of [0.3, 0.72]) {
    const spit = new THREE.Group();
    spit.name = "Spit";
    const bar = rod([-0.78, 0, 0], [0.78, 0, 0], 0.009, m.chrome, spit);
    bar.castShadow = false;
    const birds = flock(food.chickenGold, [-0.54, -0.18, 0.18, 0.54].map((x) => pose([x, -0.07, 0], [0, Math.PI / 2, 0], 0.82)), "Roast chickens");
    spit.add(birds);
    spit.position.set(roX, TOP + y, LINE_Z + 0.02);
    group.add(spit);
    spits.push(spit);
  }
  return spits;
}

export function extractorHood(m: Materials, still: THREE.Object3D) {
  const hood: [number, number] = [0.1, 9.5];
  const hx = (hood[0] + hood[1]) / 2;
  const hw = hood[1] - hood[0];
  panels(hw, 0.5, 1.15, m.hoodSteel, [hx, 2.2, LINE_Z + 0.02], still);
  slab(hw + 0.02, 0.05, 0.02, m.brass, [hx, 2.18, LINE_Z + 0.6], still, 0.004);
  slab(hw, 0.02, 1.16, m.hoodSteel, [hx, 2.19, LINE_Z + 0.02], still, 0.004);
  const filters = Math.floor(hw / 0.5);
  for (let i = 0; i < filters; i++) {
    const x = hx + (i - (filters - 1) / 2) * 0.5;
    slab(0.48, 0.02, 0.5, m.steel, [x, 2.172, LINE_Z - 0.2], still, 0.004);
    for (let k = 0; k < 8; k++) slab(0.022, 0.006, 0.44, m.blackMatte, [x - 0.196 + k * 0.056, 2.168, LINE_Z - 0.2], still, 0.002);
  }
  slab(hw - 0.5, 0.6, 0.6, m.hoodSteel, [hx, 2.68, LINE_Z - 0.2], still, 0.006);
  for (let x = hood[0] + 0.6; x < hood[1]; x += 1.25) slab(0.7, 0.01, 0.1, m.panel, [x, 2.172, LINE_Z + 0.25], still, 0.003);
}

export function coldRoom(m: Materials, still: THREE.Object3D) {
  const cold = 10.0;
  slab(13.9 - cold, 2.6, 0.1, m.steel, [(cold + 13.9) / 2, 0, -11.6], still, 0.004);
  slab(0.1, 2.6, 2.4, m.steel, [cold, 0, -12.8], still, 0.004);
  slab(1.0, 2.1, 0.08, m.chrome, [11.6, 0.05, -11.53], still, 0.01);
  rod([12.0, 0.9, -11.45], [12.0, 1.3, -11.45], 0.018, m.black, still);
}

export async function buildKitchen(shop: Shop) {
  const { m, food, china } = shop;
  const group = new THREE.Group();
  group.name = "Kitchen";
  const still = new THREE.Group();
  const names = Object.keys(KITCHEN_PROPS) as (keyof typeof KITCHEN_PROPS)[];
  const loaded = await Promise.all(names.map((n) => KITCHEN_PROPS[n](m)));
  const { line, stove, fryer, fridge, shelving, sink, stockpot, pot, knife } = Object.fromEntries(names.map((n, i) => [n, loaded[i]!])) as Record<keyof typeof KITCHEN_PROPS, THREE.Group>;

  kitchenShell(m, still);

  passShelf(m, still);

  place(line, group, [-2.35, 0, LINE_Z - 0.1]);

  const { coals, flames } = charGrill(m, food, still, group);

  for (const x of [2.75, 3.95]) place(stove, group, [x, 0, LINE_Z]);
  const hob = 0.96;
  for (const [x, z, o, s] of [
    [2.5, -0.15, stockpot, 1.15],
    [2.98, -0.16, stockpot, 0.95],
    [3.72, -0.15, pot, 1.1],
  ] as const)
    place(o, group, [x, hob, LINE_Z + z], x * 3, s);
  skillet(m, still, group, 2.55, 0.2, food.sausage);
  for (const [dx, dz, yaw] of [[0.03, 0.045, 0.3], [-0.02, -0.045, 0.1]] as const) group.add(flock(food.sausage, [pose([2.55 + dx, hob + 0.008, LINE_Z + 0.2 + dz], [0, yaw, 0])], "In the pan"));
  skillet(m, still, group, 3.72, 0.2, SIDES.beef(food));
  skillet(m, still, group, 4.2, 0.2, SIDES.prawns(food));

  griddle(m, food, still, group);

  const spits = rotisserie(m, food, still, group);

  place(fryer, group, [8.95, 0, LINE_Z]);
  place(fridge, group, [10.1, 0, LINE_Z - 0.2]);

  extractorHood(m, still);

  const pz = PASS_Z;
  const roll = dice(11);
  const plates: THREE.Matrix4[] = [];
  for (let s = 0; s < 9; s++) {
    const x = PASS.x0 + 0.7 + s * 0.31;
    for (let i = 0; i < 14 + Math.floor(roll() * 8); i++) plates.push(pose([x, TOP + i * 0.0125, pz + 0.12]));
  }
  group.add(flock(china.plate, plates, "Plates on the pass"));
  const board = (x: number, w = 0.5) => slab(w, 0.03, 0.34, m.oak, [x, TOP, pz - 0.1], still, 0.006);
  board(-0.4);
  place(knife, group, [-0.2, TOP + 0.03, pz - 0.05], 0.3);
  board(1.7, 0.6);
  place(food.chickenRoast, group, [1.7, TOP + 0.03, pz - 0.1], 0.4);
  board(4.6, 0.6);
  place(knife, group, [4.86, TOP + 0.03, pz - 0.1], 1.2);
  group.add(flock(food.steakPlate, [pose([4.5, TOP + 0.03, pz - 0.1], [0, 0.5, 0])], "Steak being cut"));
  board(8.4, 0.6);
  place(food.primeRib, group, [8.35, TOP + 0.03, pz - 0.1], 0.2);
  const ready: [x: number, dish: RecipeName][] = [[0.6, "Garlic Sausage"], [2.7, "Roast Chicken Legs"], [6.0, "Fried Chicken"], [7.2, "Veggie Stir-Fry"]];
  for (const [x, name] of ready) {
    const { group: full } = RECIPES[name](shop);
    full.position.set(x, TOP + 0.07, pz);
    full.rotation.y = Math.PI / 2;
    group.add(full);
  }

  const back = (o: THREE.Object3D, at: V3, yaw = 0) => place(o, group, at, yaw);
  back(sink, [-11.4, 0, -13.5], Math.PI);
  steelTopAt(still, m.steel, -7.2, -13.5, 2.6);
  back(shelving, [-13.4, 0, -10.8], Math.PI / 2);
  for (const x of [-4.6, -2.7, 4.8]) back(shelving, [x, 0, -13.6]);
  steelTopAt(still, m.steel, 0.4, -13.5, 2.6);
  steelTopAt(still, m.steel, -0.2, -11.2, 3.2);
  steelTopAt(still, m.steel, 4.2, -11.2, 2.4);
  back(fridge, [7.0, 0, -13.5]);
  back(fridge, [8.3, 0, -13.5]);
  coldRoom(m, still);
  const washed: THREE.Matrix4[] = [];
  for (let s = 0; s < 6; s++) for (let i = 0; i < 18; i++) washed.push(pose([-8.2 + s * 0.31, TOP + i * 0.0125, -13.5]));
  for (const x of [-4.6, -2.7]) for (const y of [0.45, 0.87, 1.3]) for (let s = 0; s < 3; s++) for (let i = 0; i < 12; i++) washed.push(pose([x - 0.45 + s * 0.42, y + i * 0.0125, -13.6]));
  group.add(flock(china.plate, washed, "Washed plates"));
  for (let i = 0; i < 4; i++) back(i % 2 ? stockpot : pot, [4.3 + (i % 2) * 0.5, 0.45 + Math.floor(i / 2) * 0.43, -13.6], i);

  group.add(fuse(still, "Kitchen"), dressKitchen(m), await dressBackKitchen({ ...shop, m: { ...m, steel: m.backSteel, applianceSteel: m.backSteel } }));
  const steam: V3[] = [
    [2.5, hob + 0.32, LINE_Z - 0.15],
    [2.98, hob + 0.28, LINE_Z - 0.16],
    [5.5, TOP + 0.2, LINE_Z],
    [GRILL_X, TOP + 0.4, LINE_Z],
  ];
  const update = (t: number) => {
    spits.forEach((s, i) => (s.rotation.x = t * 0.7 + i * 1.3));
    flames.forEach((f) => f.update(t));
  };
  const glow = group.getObjectByName("Grill glow") as THREE.PointLight;
  const heat = glow.intensity;
  const fire = (lit: boolean) => {
    for (const o of [coals, ...flames.map((f) => f.mesh)]) o.visible = lit;
    glow.intensity = lit ? heat : 0;
  };
  return { group, update, steam, fire };
}

export function heapOn(o: THREE.Object3D, at: V3, name: string) {
  const g = heap(o, { w: 0.5, d: 0.4, n: 3, seed: 4 });
  g.name = name;
  g.position.set(...at);
  return g;
}

export function steelTopAt(still: THREE.Group, steel: THREE.Material, x: number, z: number, w: number) {
  slab(w, 0.04, 0.75, steel, [x, TOP - 0.04, z], still, 0.004);
  slab(w - 0.1, 0.03, 0.65, steel, [x, 0.25, z], still, 0.004);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) rod([x + sx * (w / 2 - 0.06), 0, z + sz * 0.32], [x + sx * (w / 2 - 0.06), TOP - 0.04, z + sz * 0.32], 0.02, steel, still);
}
