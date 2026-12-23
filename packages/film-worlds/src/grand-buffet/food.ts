import * as THREE from "three";

import { createCanvasTexture } from "film-stage/canvas";

import { dice, flock, type Flock, fuse, lathe, mesh, place, pose, prop, rod, sizeOf, slab, solid } from "./kit";
import type { V3 } from "./layout";
import type { Materials } from "./materials";
import { cutMorsels, type LeafName, loadLeaves, loadSkins, type Morsels } from "./morsels";

const F = "models/food/";
const ph = (id: string) => `models/${id}/${id}_1k.gltf`;
const FLAT: V3 = [-Math.PI / 2, 0, 0];

const ramp = (...stops: [number, number, number][]) => (k: number, c: THREE.Color) => {
  const at = THREE.MathUtils.clamp(k, 0, 1) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(at));
  const [a, b, f] = [stops[i]!, stops[i + 1]!, at - i];
  return c.setRGB(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
};
const tone = new THREE.Color();
const light = (c: THREE.Color) => 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;
const rich = (c: THREE.Color) => (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) / Math.max(0.01, c.r, c.g, c.b);
const GOLDEN = ramp([0.17, 0.07, 0.02], [0.45, 0.22, 0.07], [0.72, 0.45, 0.17], [0.9, 0.7, 0.4]);
const ROAST = ramp([0.13, 0.04, 0.015], [0.36, 0.14, 0.04], [0.62, 0.31, 0.09], [0.84, 0.56, 0.24]);
const SHELL = ramp([0.3, 0.06, 0.02], [0.66, 0.16, 0.05], [0.86, 0.34, 0.13], [0.95, 0.6, 0.36]);
const PRAWN = ramp([0.95, 0.87, 0.81], [0.94, 0.74, 0.62], [0.9, 0.5, 0.33]);

const roll = ([x0, x1, z0, z1]: [number, number, number, number], k = 0.6, also: (x: number, z: number) => boolean = () => true) => prop(`${F}sushi-platter.glb`, { long: 0.36 * k, crop: (at) => at.y > 0.0145 * k && at.x > x0 * k && at.x < x1 * k && at.z > z0 * k && at.z < z1 * k && also(at.x / k, at.z / k) });

export const LIST = {
  steakPlate: () => prop(`${F}steak-sliced.glb`, { long: 0.33 }),
  steakSliced: () => prop(`${F}steak-sliced.glb`, { long: 0.42, cropColour: (at, c) => Math.hypot(at.x, at.z) < 0.195 && !(Math.min(c.r, c.g, c.b) > 0.42 && Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) < 0.17) }),
  tomahawk: () => prop(`${F}tomahawk.glb`, { long: 0.42, stretch: [1, 1, 0.55], turn: FLAT, tint: "#b08268", rough: 0.5 }),
  primeRib: () => prop(`${F}prime-rib-board.glb`, { long: 0.43 }),
  chickenGold: () => prop(`${F}chicken-gold.glb`, { long: 0.32 }),
  chickenRoast: () => prop(`${F}chicken-roast.glb`, { long: 0.26 }),
  chickenBbq: () => prop(`${F}chicken-bbq.glb`, { long: 0.28 }),
  chickenLeg: () => prop(`${F}chicken-leg.glb`, { long: 0.19, rough: 0.42, repaint: (c) => void c.lerp(ROAST(light(c) * 1.9 + 0.3, tone), 0.8) }),
  drumstick: () => prop(`${F}fried-chicken.glb`, { long: 0.135, turn: [0, 0, 0.7], repaint: (c) => void c.lerp(GOLDEN(light(c) * 1.45, tone), 0.72) }),
  wing: () => prop(`${F}wing.glb`, { long: 0.12, turn: FLAT, rough: 0.34, repaint: (c) => void c.lerp(ROAST(light(c) * 1.1 - 0.08, tone), 0.86) }),
  nugget: () => prop(`${F}nugget.glb`, { long: 0.052, turn: FLAT }),
  sausage: () => prop(`${F}sausage.glb`, { long: 0.15 }),
  sausageGarlic: () => prop(`${F}sausage-garlic.glb`, { long: 0.16 }),
  fries: () => prop(`${F}fries-pile.glb`, { long: 0.2 }),
  pizzaBasil: () => prop(`${F}pizza-basil.glb`, { long: 0.38 }),
  pizzaSalami: () => prop(`${F}pizza-salami.glb`, { long: 0.36 }),
  pizzaSlice: () => prop(`${F}pizza-slice.glb`, { long: 0.2 }),
  meatballs: () => prop(`${F}pasta-meatballs.glb`, { long: 0.36 }),
  mac: () => prop(`${F}mac-bowl.glb`, { long: 0.32 }),
  mash: () => prop(`${F}mash-plate.glb`, { long: 0.3 }),
  noodles: () => prop(`${F}noodles.glb`, { long: 0.28 }),
  friedRice: () => prop(`${F}khao-pad.glb`, { long: 0.36 }),
  ramen: () => prop(`${F}ramen.glb`, { long: 0.18 }),
  corn: () => prop(`${F}corn.glb`, { long: 0.28, tint: "#ffd45c", crop: (at) => at.y > 0.03 }),
  fruitSalad: () => prop(`${F}fruit-salad.glb`, { long: 0.34 }),
  saladTomato: () => prop(`${F}salad-bowl.glb`, { long: 0.32 }),
  saladGreen: () => prop(`${F}salad-wood.glb`, { long: 0.34 }),
  lettuce: () => prop(`${F}lettuce-bowl.glb`, { long: 0.24 }),
  nigiriSalmon: () => prop(`${F}nigiri-salmon.glb`, { long: 0.07, keep: (n) => /^Plane00[12]$/.test(n) }),
  nigiriTuna: () => roll([-0.034, 0.103, 0.092, 0.148], 0.5, (x, z) => x > -0.005 || z > 0.104),
  makiCucumber: () => roll([-0.095, -0.024, -0.138, -0.076]),
  makiAvocado: () => roll([-0.097, -0.021, -0.0748, -0.0188]),
  makiEgg: () => roll([-0.011, 0.077, -0.167, -0.094]),
  makiSalmon: () => roll([0.016, 0.1, -0.0935, -0.032]),
  uramaki: () => roll([-0.095, -0.0186, -0.0182, 0.0375]),
  sushiRoe: () => prop(`${F}sushi-roe.glb`, { long: 0.15 }),
  nigiriToro: () => prop(`${F}sushi-toro.glb`, { long: 0.075, keep: (n) => /^(rice1|toro1|shallot1)$/.test(n) }),
  salmon: () => prop(`${F}salmon.glb`, { long: 0.26, turn: FLAT }),
  shrimp: () => prop(`${F}shrimp-cooked.glb`, {
      long: 0.085,
      turn: [0, 0, Math.PI / 2],
      repaint: (c) => {
        if (c.r > 0.12 && !(rich(c) > 0.7 && c.g < 0.36)) c.lerp(PRAWN(rich(c) * 1.15, tone).multiplyScalar(0.62 + 0.42 * Math.max(c.r, c.g)), 0.9);
      },
    }),
  crab: () => prop(`${F}crab-whole.glb`, { long: 0.34, repaint: (c) => void (c.r < 0.42 || c.b > c.r * 0.6 ? SHELL(0.16 + light(c) * 1.7, c) : 0) }),
  shrimpCorn: () => prop(`${F}shrimp-corn-bowl.glb`, { long: 0.3 }),
  lobster: () => prop(`${F}lobster.glb`, { long: 0.36 }),
  lobsterPlate: () => prop(`${F}lobster-plate.glb`, { long: 0.34 }),
  crabLegs: () => prop(`${F}king-crab.glb`, { long: 0.92, stretch: [1, 0.6, 1], rough: 0.34, crop: (at) => at.z < -0.142, repaint: (c) => void (c.g > c.r * 0.8 && light(c) > 0.42 ? c.setRGB(0.95, 0.83, 0.68).multiplyScalar(0.6 + 0.5 * light(c)) : c.lerp(SHELL(light(c) * 1.15 - 0.1, tone), 0.9)) }),
  oysters: () => prop(`${F}oysters.glb`, { long: 0.36 }),
  cakeChocolate: () => prop(`${F}cake-chocolate.glb`, { long: 0.32 }),
  cakeMarble: () => prop(`${F}cake-marble.glb`, { long: 0.3 }),
  cakeSlice: () => prop(`${F}cake-slice.glb`, { long: 0.17 }),
  cakeFruit: () => prop(`${F}cake-fruit.glb`, { long: 0.12, tint: "#d9c2a6" }),
  pie: () => prop(`${F}pie-raspberry.glb`, { long: 0.14 }),
  donuts: () => prop(`${F}donuts.glb`, { long: 0.22 }),
  macarons: () => prop(`${F}macarons.glb`, { long: 0.052 }),
  donutTray: () => prop(`${F}donut-tray.glb`, { long: 0.5, turn: [0, Math.PI / 2, 0] }),
  cheese: () => prop(`${F}cheese-board.glb`, { long: 0.42 }),
  prosciutto: () => prop(`${F}prosciutto.glb`, { long: 0.34 }),
  breadBasket: () => prop(`${F}bread-basket.glb`, { long: 0.42 }),
  baguettes: () => prop(`${F}baguettes.glb`, { long: 0.5 }),
  croissant: () => prop(ph("croissant"), { long: 0.15 }),
  carrotCake: () => prop(ph("carrot_cake")),
  strawberryCake: () => prop(ph("strawberry_chocolate_cake")),
  strawberry: () => prop(`${F}strawberry.glb`, { long: 0.036, turn: [0, 0, -0.5] }),
  broccoli: () => prop(`${F}broccoli.glb`, { tall: 0.042 }),
  sashimi: () => prop(`${F}sashimi-plate.glb`, { long: 0.36 }),
  lemon: () => prop(ph("lemon"), { turn: [Math.PI / 2, 0, 0] }),
  bananas: () => prop(ph("bananas"), { drop: (n) => /bananas_[a-d]$/.test(n) }),
} satisfies Record<string, () => Promise<THREE.Group>>;
export type FoodName = keyof typeof LIST;
export type Larder = Record<FoodName, THREE.Group> & { cut: Morsels; leaf: Record<LeafName, THREE.Group> };

const standIn = (name: FoodName) => {
  const material = new THREE.MeshStandardMaterial();
  material.userData.food = name;
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(0.01, 0.01, 0.01), material));
  g.userData.size = [0.01, 0.01, 0.01];
  return Promise.resolve(g);
};

export async function loadFood(only?: ReadonlySet<string>): Promise<Larder> {
  const names = Object.keys(LIST) as FoodName[];
  const [skins, leaf, ...models] = await Promise.all([loadSkins(), loadLeaves(), ...names.map((n) => (!only || only.has(n) ? LIST[n]() : standIn(n)))]);
  return { ...(Object.fromEntries(names.map((n, i) => [n, models[i]!])) as Record<FoodName, THREE.Group>), cut: cutMorsels(skins), leaf };
}

export interface Dish {
  group: THREE.Group;
  fill: (amount: number) => void;
}

export const dish = (name: string, pieces: THREE.Object3D[], base: THREE.Object3D[] = []): Dish => {
  const group = new THREE.Group();
  group.name = name;
  for (const o of [...base, ...pieces]) group.add(o);
  return {
    group,
    fill: (amount) => pieces.forEach((p, i) => (p.visible = i < Math.round(amount * pieces.length))),
  };
};

function tint(many: THREE.Object3D, tones: string[], roll: ReturnType<typeof dice>) {
  const set = tones.map((t) => new THREE.Color(t));
  const c = new THREE.Color();
  for (const o of many.children as THREE.InstancedMesh[]) for (let i = 0; i < o.count; i++) o.setColorAt(i, c.copy(roll.pick(set)).multiplyScalar(roll.span(0.86, 1.08)));
}

export function heap(food: THREE.Object3D, opts: { w: number; d: number; n: number; seed?: number; tilt?: number;  settle?: number;  loose?: number; step?: number; dome?: number; scale?: [number, number]; tones?: string[] }): Flock {
  const roll = dice(opts.seed ?? 1);
  const [fw, fh, fd] = sizeOf(food);
  const cell = Math.max(0.5 * (fw + fd), 0.02) * (opts.loose ?? 0.74);
  const tilt = opts.tilt ?? 0.35;
  const spots: THREE.Matrix4[] = [];
  for (let layer = 0; spots.length < opts.n; layer++) {
    const shrink = 1 - layer * (opts.dome ?? 0.16);
    if (shrink <= 0.15) break;
    const cols = Math.max(1, Math.round((opts.w * shrink) / cell));
    const rows = Math.max(1, Math.round((opts.d * shrink) / cell));
    const order = Array.from({ length: cols * rows }, (_, i) => ({ i, k: roll() })).sort((a, b) => a.k - b.k);
    for (const { i } of order) {
      if (spots.length >= opts.n) break;
      const size = roll.span(...(opts.scale ?? [0.9, 1.08]));
      const yaw = roll.span(0, Math.PI * 2);
      const lean = layer ? tilt : tilt * (opts.settle ?? 0.15);
      const [c, sn] = [Math.abs(Math.cos(yaw)) * size, Math.abs(Math.sin(yaw)) * size];
      const room = [Math.max(0, (opts.w - fw * c - fd * sn) / 2), Math.max(0, (opts.d - fw * sn - fd * c) / 2)] as const;
      const x = (((i % cols) + 0.5 + roll.span(-0.28, 0.28)) / cols - 0.5) * opts.w * shrink;
      const z = ((Math.floor(i / cols) + 0.5 + roll.span(-0.28, 0.28)) / rows - 0.5) * opts.d * shrink;
      spots.push(
        pose(
          [THREE.MathUtils.clamp(x, -room[0], room[0]), layer * (opts.step ?? fh * 0.62), THREE.MathUtils.clamp(z, -room[1], room[1])],
          [roll.span(-lean, lean), yaw, roll.span(-lean, lean)],
          size,
        ),
      );
    }
  }
  const many = flock(food, spots);
  if (opts.tones) tint(many, opts.tones, roll);
  return many;
}
const paper = new THREE.MeshStandardMaterial({ color: "#7a5330", roughness: 0.9 });
paper.name = "greaseproof paper";
const heapDish = (name: string, many: Flock, base: THREE.Object3D[]): Dish => {
  const group = new THREE.Group();
  group.name = name;
  group.add(...base, many);
  return { group, fill: (a) => many.show(a * many.total) };
};

export function platter(m: Materials, w: number, d: number, kind: "china" | "wood" | "slate" | "steel" = "china") {
  const g = new THREE.Group();
  if (kind === "wood") slab(w, 0.028, d, m.walnut, [0, 0, 0], g, 0.01);
  else if (kind === "slate") slab(w, 0.012, d, m.blackChina, [0, 0, 0], g, 0.004);
  else {
    const mat = kind === "steel" ? m.chrome : m.china;
    slab(w * 0.94, 0.008, d * 0.94, mat, [0, 0, 0], g, 0.004);
    for (const s of [-1, 1]) {
      slab(w, 0.022, 0.012, mat, [0, 0, (s * d) / 2], g, 0.005);
      slab(0.012, 0.022, d, mat, [(s * w) / 2, 0, 0], g, 0.005);
    }
  }
  return g;
}

export const GN = { w: 0.325, d: 0.53 };
const PAN_DEPTH = 0.065;
export function steelPan(m: Materials, name: string, w: number, d: number) {
  const base = new THREE.Group();
  slab(w - 0.02, 0.004, d - 0.02, m.steel, [0, -PAN_DEPTH, 0], base, 0.001);
  for (const s of [-1, 1]) {
    slab(w, 0.006, 0.02, m.rim, [0, 0, s * (d / 2 - 0.01)], base, 0.002);
    slab(0.02, 0.006, d, m.rim, [s * (w / 2 - 0.01), 0, 0], base, 0.002);
    slab(w - 0.02, PAN_DEPTH, 0.003, m.steel, [0, -PAN_DEPTH, s * (d / 2 - 0.012)], base, 0.001);
    slab(0.003, PAN_DEPTH, d - 0.02, m.steel, [s * (w / 2 - 0.012), -PAN_DEPTH, 0], base, 0.001);
  }
  return fuse(base, `${name} pan`);
}
export function pan(m: Materials, name: string, food: THREE.Object3D, opts: Partial<Parameters<typeof heap>[1]> & { n: number; w?: number; d?: number }): Dish {
  const [w, d] = [opts.w ?? GN.w, opts.d ?? GN.d];
  const many = heap(food, { ...opts, w: w - 0.03, d: d - 0.03 });
  many.position.y = -PAN_DEPTH + 0.01;
  return heapDish(name, many, [steelPan(m, name, w, d), slab(w - 0.028, 0.002, d - 0.028, paper, [0, -PAN_DEPTH + 0.005, 0], undefined, 0.0008)]);
}

export interface Mix {
  food: THREE.Object3D;
  n: number;
  tones?: string[];
  tilt?: number;
  scale?: [number, number];
  deep?: number;
  merge?: boolean;
}
export interface MoundOptions {
  w: number;
  d: number;
  dome: number;
  base: string;
  wet?: boolean;
  sauce?: number;
  mix: Mix[];
  seed?: number;
  round?: boolean;
}
export function mound(name: string, opts: MoundOptions) {
  const roll = dice(opts.seed ?? 1);
  const { w, d } = opts;
  const lumps = [0, 1, 2, 3].map(() => [roll.span(-0.5, 0.5), roll.span(-0.5, 0.5), roll.span(0.3, 1)] as const);
  const height = (x: number, z: number) => {
    const [u, v] = [(2 * x) / w, (2 * z) / d];
    const bulge = lumps.reduce((sum, [a, b, k]) => sum + k * Math.exp(-((u - a) ** 2 + (v - b) ** 2) * 5), 0);
    const edge = opts.round ? 1 - u * u - v * v : (1 - u ** 4) * (1 - v ** 4);
    return opts.dome * Math.sqrt(Math.max(0, edge)) * (0.72 + 0.16 * bulge);
  };
  const bed = opts.round ? new THREE.RingGeometry(0, 0.5, 36, 7).rotateX(-Math.PI / 2).scale(w, 1, d) : new THREE.PlaneGeometry(w, d, 26, 34).rotateX(-Math.PI / 2);
  const p = bed.getAttribute("position");
  const low = (opts.round ? 0.01 : 0.003) - (opts.sauce ?? 0);
  for (let i = 0; i < p.count; i++) p.setY(i, height(p.getX(i), p.getZ(i)) - low + Math.sin(p.getX(i) * 170) * Math.sin(p.getZ(i) * 150) * 0.0015);
  bed.computeVertexNormals();
  const under = new THREE.MeshStandardMaterial({ color: opts.base, roughness: opts.sauce ? 0.16 : opts.wet ? 0.3 : 0.7 });
  under.name = `${name} bed`;
  const group = new THREE.Group();
  group.name = name;
  mesh(bed, under, [0, 0, 0], group);
  const merged = new THREE.Group();
  for (const part of opts.mix) {
    const many = flock(part.food, scatter(part), part.food.name);
    if (part.tones) tint(many, part.tones, roll);
    (part.merge ? merged : group).add(many);
  }
  if (merged.children.length) group.add(fuse(solid(merged), `${name} leaves`));
  return group;

  function scatter(part: Mix) {
    const cols = Math.max(1, Math.round(Math.sqrt((part.n * w) / d)));
    const rows = Math.ceil(part.n / cols);
    const tilt = part.tilt ?? 0.5;
    const [fw, , fd] = sizeOf(part.food);
    const reach = opts.round ? Math.max(0.3, 0.5 - (0.32 * Math.max(fw, fd)) / Math.min(w, d)) : 0;
    return Array.from({ length: opts.round ? part.n : cols * rows }, (_, i) => {
      const [a, r] = [i * 2.39996 + roll.span(-0.3, 0.3), Math.sqrt((i + 0.5) / part.n) * reach];
      const x = opts.round ? Math.cos(a) * r * w : (((i % cols) + roll()) / cols - 0.5) * w * 0.96;
      const z = opts.round ? Math.sin(a) * r * d : ((Math.floor(i / cols) + roll()) / rows - 0.5) * d * 0.97;
      return pose([x, height(x, z) + roll.span(-0.5, 0.6) * (part.deep ?? 0.006), z], [roll.span(-tilt, tilt), roll() * Math.PI * 2, roll.span(-tilt, tilt)], roll.span(...(part.scale ?? [0.88, 1.1])));
    });
  }
}
export function scoopPan(m: Materials, name: string, opts: Omit<MoundOptions, "w" | "d"> & { w?: number; d?: number }): Dish {
  const [w, d] = [opts.w ?? GN.w, opts.d ?? GN.d];
  const food = mound(name, { ...opts, w: w - 0.028, d: d - 0.028 });
  const group = new THREE.Group();
  group.name = name;
  group.add(steelPan(m, name, w, d), food);
  const fill = (a: number) => {
    food.visible = a > 0.02;
    food.position.y = -0.012 - (1 - a) * (PAN_DEPTH - 0.02);
  };
  fill(1);
  return { group, fill };
}

export function garnish(f: Larder, w: number, d: number, seed: number, lemon = 4) {
  const roll = dice(seed);
  const g = new THREE.Group();
  g.name = "Garnish";
  const edge = (k: number, inset: number) => {
    const a = k * Math.PI * 2;
    const reach = 1 / Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a)));
    return [Math.cos(a) * reach * (w / 2 - inset), Math.sin(a) * reach * (d / 2 - inset)] as const;
  };
  const tuck = (leaf: THREE.Object3D, x: number, z: number, y: number, scale: number) => {
    const one = leaf.clone();
    one.applyMatrix4(pose([x, y, z], [roll.span(0.05, 0.5), Math.atan2(-x, -z) + roll.span(-0.8, 0.8), roll.span(-0.35, 0.35)], scale));
    g.add(one);
  };
  const { leaf } = f;
  const greens = [leaf.lettuceA, leaf.lettuceB, leaf.lettuceC, leaf.romaineB];
  const handfuls = Math.round((w + d) * 9);
  for (let i = 0; i < handfuls; i++) {
    const at = (i + roll.span(-0.3, 0.3)) / handfuls;
    for (let k = 0; k < 3; k++) {
      const [x, z] = edge(at + roll.span(-0.022, 0.022), 0.036 + k * 0.006);
      tuck(i % 4 === 2 && k === 2 ? leaf.lolloA : roll.pick(greens), x, z, 0.007 + k * 0.006, roll.span(0.6, 0.85));
    }
    const [x, z] = edge(at + 0.02, 0.034);
    if (i % 2) tuck(roll.pick([leaf.curlyParsley, leaf.flatParsley]), x, z, 0.022, roll.span(0.75, 1));
    if (i % 5 === 1) tuck(leaf.rosemary, x, z, 0.026, 0.85);
    if (i % 3 === 0)
      for (const s of [-1, 1]) {
        const [tx, tz] = edge(at + s * 0.011, 0.03);
        place(i % 2 ? f.cut.tomato : f.cut.tomatoHalf, g, [tx, 0.026, tz], roll() * 6.28, roll.span(0.8, 1.05)).rotation.set(roll.span(-0.4, 0.4), roll() * 6.28, roll.span(-0.4, 0.4));
      }
  }
  for (let i = 0; i < lemon; i++) {
    const [x, z] = edge((i + 0.5 + roll.span(-0.15, 0.15)) / lemon, 0.04);
    place(f.cut.lemon, g, [x, 0.028, z], 0, roll.span(0.95, 1.1)).rotation.set(roll.span(0.5, 1.1), roll() * 6.28, 0);
  }
  return fuse(g);
}

export function helping(name: string, opts: { bed: { y: number; r: number; colour: string }; tiers: [y: number, r: number, n: number][]; pieces: { food: THREE.Object3D; scale?: [number, number]; tones?: string[] }[]; tilt?: number; gap?: number; top?: { food: THREE.Object3D; n: number; scale?: [number, number] }[]; seed?: number }) {
  const roll = dice(opts.seed ?? name.length);
  const out = new THREE.Group();
  out.name = name;
  const sauce = new THREE.MeshStandardMaterial({ color: opts.bed.colour, roughness: 0.22 });
  sauce.name = `${name} sauce`;
  mesh(new THREE.CircleGeometry(opts.bed.r, 36).rotateX(-Math.PI / 2), sauce, [0, opts.bed.y, 0], out);
  const spots = opts.pieces.map((): [THREE.Matrix4, THREE.Color | null][] => []);
  const tilt = opts.tilt ?? 0.5;
  const laid: [number, number, number][] = [];
  let count = 0;
  for (const [y, r, n] of opts.tiers)
    for (let i = 0; i < n; i++) {
      const a = i * 2.39996 + y * 90 + roll.span(-0.35, 0.35);
      const reach = r * Math.sqrt((i + 0.5) / n);
      const [x, z] = [Math.cos(a) * reach, Math.sin(a) * reach];
      if (opts.gap && laid.some(([px, py, pz]) => Math.hypot(px - x, (py - y) * 0.8, pz - z) < opts.gap!)) continue;
      laid.push([x, y, z]);
      const kind = count++ % opts.pieces.length;
      const { scale = [0.85, 1.1], tones } = opts.pieces[kind]!;
      spots[kind]!.push([pose([x, y + roll.span(-0.003, 0.003), z], [roll.span(-tilt, tilt), roll() * 6.28, roll.span(-tilt, tilt)], roll.span(...scale)), tones ? new THREE.Color(roll.pick(tones)) : null]);
    }
  opts.pieces.forEach(({ food }, i) => {
    const many = flock(food, spots[i]!.map(([m]) => m), food.name);
    for (const o of many.children as THREE.InstancedMesh[]) for (let k = 0; k < o.count; k++) o.setColorAt(k, spots[i]![k]![1] ?? new THREE.Color(1, 1, 1).multiplyScalar(roll.span(0.78, 1.08)));
    out.add(many);
  });
  const [topY, topR] = opts.tiers.at(-1)!;
  for (const { food, n, scale = [0.9, 1.1] as [number, number] } of opts.top ?? [])
    out.add(flock(food, Array.from({ length: n }, () => {
      const [a, k] = [roll() * 6.28, Math.sqrt(roll())];
      return pose([Math.cos(a) * k * (topR + 0.012), topY + 0.012 * (1.3 - k), Math.sin(a) * k * (topR + 0.012)], [roll.span(-0.5, 0.5), roll() * 6.28, roll.span(-0.5, 0.5)], roll.span(...scale));
    }), food.name));
  return solid(out);
}
export function cakeStand(m: Materials, r: number, h: number) {
  const g = new THREE.Group();
  g.name = "Cake stand";
  g.add(lathe([[0, 0], [r * 0.5, 0], [r * 0.46, 0.008], [0.02, 0.02], [0.016, h - 0.02], [0.04, h - 0.01], [r, h - 0.006], [r, h + 0.004], [r * 0.97, h], [0, h]], m.china, 48));
  return g;
}
export function skewer(f: Larder) {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: "#c9a46c", roughness: 0.8 });
  wood.name = "skewer stick";
  rod([-0.11, 0.013, 0], [0.1, 0.013, 0], 0.0016, wood, g, 6);
  [f.strawberry, f.cut.banana, f.cut.marshmallow, f.cut.brownie, f.strawberry].forEach((o, i) => {
    const bit = o.clone();
    const upright = o === f.cut.banana || o === f.cut.marshmallow;
    bit.rotation.set(0, upright ? 0 : i, upright ? Math.PI / 2 : 0);
    bit.position.set(-0.03 + i * 0.029, o === f.strawberry ? 0.002 : 0.013, 0);
    g.add(bit);
  });
  return fuse(g, "Skewer");
}

const ring = (r: number, h: number, lip: number, t = 0.004): [number, number][] => [
  [0, 0.002], [r * 0.55, 0.002], [r * 0.6, 0], [r * 0.62, 0.004], [r * 0.74, h * 0.45], [r, h], [r + lip * 0.1, h + t * 0.5], [r, h + t], [r * 0.72, h * 0.45 + t], [r * 0.58, 0.006 + t], [0, 0.006 + t],
];
export const crockery = (m: Materials) => {
  const make = (name: string, profile: [number, number][], material: THREE.Material, sides = 40) => {
    const o = mesh(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), sides), material);
    const g = new THREE.Group();
    g.name = name;
    g.add(o);
    return g;
  };
  const bowl = (r: number, h: number): [number, number][] => [
    [0, 0.004], [r * 0.42, 0.004], [r * 0.44, 0], [r * 0.48, 0.006], [r * 0.72, h * 0.32], [r * 0.93, h * 0.75], [r, h], [r * 0.97, h + 0.002], [r * 0.9, h * 0.76], [r * 0.69, h * 0.36], [r * 0.4, 0.012], [0, 0.011],
  ];
  return {
    plate: make("Dinner plate", ring(0.135, 0.02, 0.01), m.china),
    smallPlate: make("Small plate", ring(0.09, 0.015, 0.008), m.china),
    saucer: make("Tiny plate", ring(0.06, 0.011, 0.006), m.china),
    bowl: make("Bowl", bowl(0.078, 0.062), m.china),
    darkBowl: make("Dark bowl", bowl(0.078, 0.062), m.blackChina),
    soupBowl: make("Soup bowl", bowl(0.095, 0.055), m.china),
  };
};
export type Crockery = ReturnType<typeof crockery>;
export function eatenBowl(set: Crockery) {
  const roll = dice(31);
  const streaks = createCanvasTexture(
    0.4,
    0.1,
    (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < 90; i++) {
        const low = roll() ** 1.8;
        ctx.fillStyle = `rgba(${Math.round(roll.span(70, 120))},${Math.round(roll.span(28, 48))},14,${roll.span(0.12, 0.5)})`;
        ctx.beginPath();
        ctx.ellipse(roll() * w, h * (1 - low * 0.85), roll.span(0.01, 0.05) * w, roll.span(0.02, 0.1) * h, roll.span(-0.5, 0.5), 0, 7);
        ctx.fill();
      }
    },
    { pxPerM: 1200 },
  );
  streaks.wrapS = THREE.RepeatWrapping;
  const gravy = new THREE.MeshStandardMaterial({ map: streaks, transparent: true, roughness: 0.25, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
  gravy.name = "dried gravy";
  const r = 0.078;
  const inside = lathe([[0, 0.0118], [r * 0.4, 0.0128], [r * 0.685, 0.0231], [r * 0.893, 0.0477]], gravy, 40);
  inside.castShadow = false;
  const g = new THREE.Group();
  g.name = "Empty bowl";
  g.add(set.bowl.clone(), inside);
  return g;
}
export type CrockeryName = keyof Crockery;
const STACK: Record<CrockeryName, number> = { plate: 0.0075, smallPlate: 0.007, saucer: 0.006, bowl: 0.0175, darkBowl: 0.0175, soupBowl: 0.015 };

export function stacks(set: Crockery, kind: CrockeryName, columns: [number, number, number][], seed = 3): Flock {
  const roll = dice(seed);
  const spots = columns.flatMap(([x, z, n]) =>
    Array.from({ length: n }, (_, i) => pose([x + roll.span(-0.0012, 0.0012), i * STACK[kind], z + roll.span(-0.0012, 0.0012)], [0, roll() * 6, 0])),
  );
  return flock(set[kind], spots);
}
