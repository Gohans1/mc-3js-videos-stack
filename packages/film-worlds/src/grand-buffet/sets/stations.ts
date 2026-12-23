import * as THREE from "three";

import { cakeStand, type Crockery, type CrockeryName, type Dish, dish, garnish, GN, heap, type Larder, type Mix, mound, platter, skewer, stacks } from "../food";
import { dice, flock, type Flock, fuse, lathe, mesh, pane, place, pose, rod, slab } from "../kit";
import { COUNTER_TOP as TOP, type V3 } from "../layout";
import type { Materials } from "../materials";
import { type RecipeName, RECIPES } from "../recipes";
import type { Tableware } from "../tableware";
import { counter, dishLabel, spill, type Well } from "./counter";
import { chocolateFountain } from "./fountain";

export interface Station {
  group: THREE.Group;
  dishes: Record<string, Dish>;
  steam: V3[];
}
export interface Shop {
  m: Materials;
  food: Larder;
  china: Crockery;
  ware: Tableware;
}

const put = (g: THREE.Object3D, o: THREE.Object3D, at: V3, yaw = 0) => {
  o.position.set(...at);
  o.rotation.y = yaw;
  g.add(o);
  return o;
};
const on = (f: THREE.Object3D, at: V3 = [0, 0, 0], yaw = 0, scale = 1) => place(f, new THREE.Group(), at, yaw, scale);
const strewn = (f: THREE.Object3D, name: string, spots: [at: V3, turn: V3][]) =>
  flock(
    f,
    spots.map(([at, turn]) => pose(at, turn)),
    name,
  );
const whole = (name: string, pieces: Flock, base: THREE.Object3D[] = []): Dish => {
  const g = new THREE.Group();
  g.name = name;
  g.add(...base, pieces);
  return { group: g, fill: (a) => pieces.show(a * pieces.total) };
};

function table(m: Materials, group: THREE.Group) {
  const dishes: Record<string, Dish> = {};
  const set = (one: Dish, at: V3, yaw = 0) => {
    dishes[one.group.name] = one;
    put(group, one.group, at, yaw);
  };
  const card = (text: string, at: V3, yaw = 0, note?: string) => put(group, dishLabel(m, text, note ? { note, width: 0.2 } : {}), at, yaw);
  return { dishes, set, card };
}

const SHELVES = [0.18, 0.468];
export function stock({ m, china }: Shop, group: THREE.Group, d: number, [x0, x1]: [number, number], seed: number) {
  const roll = dice(seed);
  const napkins = new THREE.Group();
  const kinds: [CrockeryName, width: number, high: number][] = [["plate", 0.3, 15], ["smallPlate", 0.21, 18], ["bowl", 0.18, 9], ["soupBowl", 0.21, 9], ["darkBowl", 0.18, 8]];
  SHELVES.forEach((y, level) => {
    const columns: Partial<Record<CrockeryName, [number, number, number][]>> = {};
    for (let x = x0 + 0.03; x < x1 - 0.2; x += 0.02) {
      if (roll() < 0.22) {
        for (let i = 0; i < 8 + Math.floor(roll() * 5); i++) slab(0.2 - roll() * 0.006, 0.014, 0.2, level ? m.linen : m.white, [x + 0.1, y + i * 0.0142, d / 2 - 0.2], napkins, 0.005);
        x += 0.22;
        continue;
      }
      const [kind, width, high] = roll.pick(kinds);
      for (let i = 0; i < 2 && x + width < x1 + 0.02; i++) {
        (columns[kind] ??= []).push([x + width / 2, d / 2 - 0.2, Math.round(high * roll.span(0.75, 1.2))]);
        x += width;
      }
    }
    for (const [kind, list] of Object.entries(columns) as [CrockeryName, [number, number, number][]][]) put(group, stacks(china, kind, list, seed + level), [0, y, 0]);
  });
  group.add(fuse(napkins, "Napkins"));
}

export function bowlOf({ china }: Shop, kind: "bowl" | "soupBowl" | "darkBowl", name: string, base: string, mix: Mix[], wet = false): THREE.Object3D[] {
  const [w, y] = kind === "soupBowl" ? [0.126, 0.03] : [0.11, 0.0375];
  const food = mound(name, { w, d: w, round: true, dome: wet ? 0.008 : 0.036, base, wet, mix, seed: name.length });
  food.position.y = y;
  return [on(china[kind]), food];
}

export function servingTool(ware: Tableware, group: THREE.Group, tool: "spoon" | "tongs", at: V3, s: 1 | -1, roll: () => number) {
  const o = (tool === "spoon" ? ware.servingSpoon : ware.tongs).clone();
  const [reach, high, lean] = tool === "spoon" ? [0.16, 0.012, -0.16] : [GN.d / 2 - 0.1, 0.022, 0.06];
  put(group, o, [at[0] + s * 0.09, at[1] + high, at[2] + s * reach], (s === 1 ? 0 : Math.PI) + (roll() - 0.5) * 0.5);
  o.rotation.order = "YXZ";
  o.rotation.x = lean;
}

function panIsland(shop: Shop, name: string, opts: { w: number; north: RecipeName[]; south: RecipeName[]; tongs: RecipeName[]; lamps?: number }): Station {
  const { m } = shop;
  const d = 1.42;
  const gap = 0.035;
  const span = opts.south.length * (GN.w + gap) - gap;
  const x0 = -span / 2 + GN.w / 2;
  const rowZ = d / 2 - 0.16 - GN.d / 2;
  const wells: Well[] = [1, -1].map((s) => ({ x: 0, z: s * rowZ, w: span + 0.012, d: GN.d + 0.012 }));
  const niche: [number, number] = [-opts.w / 2 + 0.2, opts.w / 2 - 0.2];
  const group = counter(m, name, { w: opts.w, d, body: m.oak, top: m.cream, wells, guard: "both", lamps: opts.lamps ?? 0, niches: [niche] });
  stock(shop, group, d, niche, name.length);
  const { dishes, set, card } = table(m, group);
  const steam: V3[] = [];
  const bars = new THREE.Group();
  const roll = dice(name.length + 3);
  for (const s of [1, -1] as const)
    (s === 1 ? opts.south : opts.north).forEach((recipe, i) => {
      const x = s * (x0 + i * (GN.w + gap));
      const yaw = s === 1 ? 0 : Math.PI;
      if (i) slab(gap + 0.004, 0.012, GN.d, m.rim, [x - (s * (GN.w + gap)) / 2, TOP - 0.008, s * rowZ], bars, 0.002);
      set(RECIPES[recipe](shop), [x, TOP, s * rowZ], yaw);
      card(recipe, [x - s * 0.085, TOP, s * (d / 2 - 0.045)], yaw);
      servingTool(shop.ware, group, opts.tongs.includes(recipe) ? "tongs" : "spoon", [x, TOP, s * rowZ], s, roll);
      steam.push([x, TOP + 0.03, s * rowZ]);
    });
  group.add(fuse(bars, `${name} bars`));
  return { group, dishes, steam };
}

export function buildFillers(shop: Shop): Station {
  const { m, food } = shop;
  const { cut } = food;
  const w = 3.7;
  const d = 1.42;
  const niche: [number, number] = [-w / 2 + 0.2, w / 2 - 0.2];
  const group = counter(m, "Filler island", { w, d, body: m.oak, top: m.cream, wells: [1, -1].map((s) => ({ x: -0.62, z: s * 0.33, w: 4 * 0.36 - 0.023, d: GN.d + 0.012 })), guard: "both", niches: [niche] });
  stock(shop, group, d, niche, 4);
  const { dishes, set, card } = table(m, group);
  const bars = new THREE.Group();
  for (const s of [1, -1]) for (const i of [-1, 0, 1]) slab(0.039, 0.012, GN.d, m.rim, [-0.62 + i * 0.36, TOP - 0.008, s * 0.33], bars, 0.002);
  group.add(fuse(bars, "Filler bars"));
  const rows: RecipeName[][] = [
    ["Steamed Rice", "Roast Potatoes", "French Fries", "Egg Fried Rice"],
    ["Creamy Penne", "Nuggets", "Penne Marinara", "Sweetcorn"],
  ];
  const roll = dice(9);
  for (const s of [1, -1] as const) {
    const yaw = s === 1 ? 0 : Math.PI;
    const n = s === 1 ? "" : " 2";
    rows[s === 1 ? 0 : 1]!.forEach((recipe, i) => {
      const x = -0.62 + s * (i - 1.5) * 0.36;
      set(RECIPES[recipe](shop), [x, TOP, s * 0.33], yaw);
      card(recipe, [x - s * 0.085, TOP, s * 0.665], yaw);
      servingTool(shop.ware, group, recipe === "Nuggets" || recipe === "French Fries" ? "tongs" : "spoon", [x, TOP, s * 0.33], s, roll);
    });
    const mac = mound("mac", { w: 0.27, d: 0.27, round: true, dome: 0.05, base: "#d9952a", wet: true, mix: [{ food: cut.elbow, n: 330, tilt: 1.1, deep: 0.012, scale: [0.9, 1.1], tones: ["#f3b63e", "#f7c658", "#eda72e"] }, { food: cut.feta, n: 40, scale: [0.25, 0.5], tones: ["#f0a43a", "#d9822a"] }], seed: 3 });
    mac.position.y = 0.084;
    set(dish(`Mac & Cheese${n}`, [mac], [on(food.mac)]), [0.38, TOP, s * 0.36], yaw);
    set(dish(`Spaghetti${n}`, [on(food.meatballs)]), [0.79, TOP, s * 0.38], yaw);
    set(dish(`Pizza${n}`, [on(s === 1 ? food.pizzaSalami : food.pizzaBasil, [0, 0.028, 0])], [platter(m, 0.42, 0.42, "wood")]), [1.24, TOP, s * 0.38], yaw);
    for (const [text, x] of [["Mac & Cheese", 0.38], ["Spaghetti", 0.79], [s === 1 ? "Salami Pizza" : "Rocket Pizza", 1.24]] as const) card(text, [x, TOP, s * 0.665], yaw);
  }
  set(dish("Bread basket", [on(food.breadBasket, [0, 0, 0], 0, 0.76)]), [1.63, TOP, 0.3], Math.PI / 2);
  set(dish("Baguettes", [on(food.baguettes, [0, 0, 0], 0, 0.72)]), [1.63, TOP, -0.32], Math.PI / 2);
  return { group, dishes, steam: [[-1.16, TOP, 0.33], [-0.8, TOP, 0.33], [-0.8, TOP, -0.33], [-0.08, TOP, 0.33]] };
}

export function buildSalad(shop: Shop): Station {
  const { food } = shop;
  const island = panIsland(shop, "Salad island", {
    w: 3.4,
    south: ["Baby Greens", "Caesar Salad", "Greek Salad", "Cherry Tomatoes", "Cucumber", "Chickpeas"],
    north: ["Baby Greens", "Green Olives", "Black Olives", "Pesto Pasta Salad", "Caesar Salad", "Sweetcorn"],
    tongs: ["Baby Greens", "Caesar Salad"],
  });
  for (const [i, f] of [food.saladGreen, food.saladTomato].entries()) for (const s of [-1, 1]) put(island.group, f.clone(), [s * 1.42, TOP, i ? -0.36 : 0.36]);
  for (const [i, [text, colour, speckled]] of ([["Italian", "#b98a2e", true], ["Ranch", "#eee7d6", true], ["Thousand Island", "#d98a5c", false], ["Balsamic", "#26140d", false], ["Honey Mustard", "#cf9a2a", false], ["Blue Cheese", "#e9e6d8", true]] as const).entries())
    dressing(shop, island.group, [-0.75 + i * 0.3, TOP, 0], text, colour, speckled);
  return { ...island, steam: [] };
}
export function dressing({ m, food }: Shop, parent: THREE.Object3D, [x, y, z]: V3, text: string, colour: string, speckled: boolean) {
  const still = new THREE.Group();
  const [r, h] = [0.062, 0.115];
  still.add(lathe([[0, 0], [r * 0.9, 0], [r, 0.008], [r, h - 0.012], [r + 0.004, h - 0.006], [r + 0.003, h], [r - 0.004, h], [r - 0.006, h - 0.02], [r - 0.006, 0.02], [0, 0.02]], m.china, 44));
  const sauce = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.16 });
  sauce.name = `dressing ${text}`;
  still.add(lathe([[0, h - 0.014], [r - 0.012, h - 0.014], [r - 0.005, h - 0.0115]], sauce, 40));
  const turn = x * 5;
  const [dx, dz] = [Math.cos(turn), Math.sin(turn) * 0.5];
  rod([dx * 0.012, h - 0.035, dz * 0.012], [dx * 0.075, h + 0.13, dz * 0.075], 0.0046, m.chrome, still, 10);
  rod([dx * 0.075, h + 0.13, dz * 0.075], [dx * 0.098, h + 0.122, dz * 0.098], 0.0046, m.chrome, still, 10);
  const jar = fuse(still, `${text} dressing`);
  put(parent, jar, [x, y, z]);
  if (speckled) {
    const roll = dice(text.length);
    const spots = Array.from({ length: 16 }, () => {
      const [a, k] = [roll() * 6.28, Math.sqrt(roll()) * (r - 0.014)];
      return pose([Math.cos(a) * k, h - 0.0135, Math.sin(a) * k], [0, roll() * 6, 0], roll.span(0.14, 0.34));
    });
    jar.add(flock(food.cut.parsley, spots, "Herbs"));
  }
  for (const s of [1, -1]) put(parent, dishLabel(m, text, { width: 0.11 }), [x, y, z + s * 0.1], s === 1 ? 0 : Math.PI);
}
export function sauceBottle(m: Materials, g: THREE.Object3D, [x, y, z]: V3, color: string) {
  const liquid = new THREE.MeshStandardMaterial({ color, roughness: 0.25 });
  liquid.name = `sauce ${color}`;
  mesh(new THREE.CylinderGeometry(0.028, 0.03, 0.13, 20), liquid, [x, y + 0.066, z], g);
  mesh(new THREE.CylinderGeometry(0.0302, 0.0308, 0.045, 20, 1, true), m.blackMatte, [x, y + 0.062, z], g);
  mesh(new THREE.CylinderGeometry(0.011, 0.02, 0.05, 16), m.chrome, [x, y + 0.155, z], g);
}

const HEAT_LAMP = 9;
export const buildHot = (shop: Shop): Station => {
  const hot = panIsland(shop, "Hot island", {
    w: 3.4,
    south: ["Fried Chicken", "Roast Chicken Legs", "Smoked Sausage", "BBQ Pork", "Veggie Stir-Fry", "Meatballs in Sauce"],
    north: ["Garlic Prawns", "Green Beans", "Garlic Sausage", "Crispy Drumsticks", "Pepper Beef", "Egg Fried Rice"],
    tongs: ["Fried Chicken", "Roast Chicken Legs", "Smoked Sausage", "BBQ Pork", "Garlic Sausage", "Crispy Drumsticks"],
    lamps: 6,
  });
  for (const x of [-0.85, 0.85]) spill(hot.group, [x, TOP + 0.84, 0], [x, TOP, 0], { candela: HEAT_LAMP, angle: 1.05 });
  return hot;
};

const BOARD_TOP = { wood: 0.028, slate: 0.012, steel: 0.009, china: 0.009 };

export function buildCarving(shop: Shop): Station {
  const { m, food } = shop;
  const { cut } = food;
  const w = 5.2;
  const d = 0.95;
  const niches: [number, number][] = [[-w / 2 + 0.15, -w / 2 + 1.35], [w / 2 - 1.35, w / 2 - 0.15]];
  const group = counter(m, "Meat counter", { w, d, body: m.granite, top: m.granite, guard: "none", lamps: 7, lampZ: -0.3, niches });
  niches.forEach((n, i) => stock(shop, group, d, n, 12 + i));
  const glass = new THREE.Group();
  for (const x of [-2.5, -1.56, -0.52, 0.52, 1.56, 2.5]) {
    rod([x, TOP, d / 2 - 0.06], [x, TOP + 0.56, d / 2 - 0.06], 0.012, m.brass, glass);
  }
  pane(w - 0.16, 0.26, m.guard, [0, TOP + 0.43, d / 2 - 0.06], [0, 0, 0], glass, { edge: m.glassEdge });
  rod([-w / 2 + 0.06, TOP + 0.57, d / 2 - 0.06], [w / 2 - 0.06, TOP + 0.57, d / 2 - 0.06], 0.011, m.brass, glass);
  group.add(fuse(glass, "Meat guard"));
  for (const x of [-1.3, 1.3]) spill(group, [x, TOP + 0.84, -0.3], [x, TOP, 0.06], { candela: HEAT_LAMP, angle: 1.1 });
  const { dishes, set, card } = table(m, group);
  const [front, rear, high] = [0.13, -0.24, 0.09];
  slab(w - 0.3, high, 0.36, m.walnut, [0, TOP, rear], group, 0.006).name = "Meat riser";

  type Board = keyof typeof BOARD_TOP;
  const dressed = (bw: number, bd: number, kind: Board, seed: number, lemon: number) => {
    const green = garnish(food, bw, bd, seed, lemon);
    green.position.y = BOARD_TOP[kind];
    return [platter(m, bw, bd, kind), green];
  };
  const served = (name: string, pieces: THREE.Object3D[], bw: number, bd: number, kind: Board, seed: number, lemon = 4) => {
    for (const p of pieces) p.position.y += BOARD_TOP[kind];
    return dish(name, pieces, dressed(bw, bd, kind, seed, lemon));
  };
  const heaped = (name: string, f: THREE.Object3D, n: number, seed: number, kind: Board) => {
    const many = heap(f, { w: 0.4, d: 0.27, n, seed, tilt: 0.2 });
    many.position.y = BOARD_TOP[kind];
    return whole(name, many, dressed(0.48, 0.34, kind, seed, 3));
  };

  set(dish("Prime Rib", [on(food.primeRib)]), [0, TOP + high, rear]);
  const roast = (name: string, seed: number, slices: number, turn: number) => {
    const roll = dice(seed);
    const cuts = Array.from({ length: slices }, (_, i): [V3, V3] => [[0.052 + i * 0.0165, 0.043 - i * 0.0016, roll.span(-0.005, 0.005)], [roll.span(-0.05, 0.05), roll.span(-0.07, 0.07), -1.2 + i * 0.05]]);
    const both = new THREE.Group();
    both.add(on(cut.roastJoint, [-0.055, 0, 0]), strewn(cut.roastSlice, "Slices", cuts));
    both.rotation.y = turn;
    return served(name, [both], 0.44, 0.29, "wood", seed);
  };
  set(roast("Roast Beef", 3, 6, 0.12), [0.6, TOP + high, rear]);
  set(roast("Roast Beef 2", 4, 7, Math.PI - 0.1), [-0.6, TOP + high, rear]);
  set(served("Roast Chicken", [-0.38, -0.02, 0.36].map((x, i) => on(food.chickenGold, [x, 0, 0], 0.4 - i * 0.5)), 1.14, 0.29, "china", 5, 8), [-1.47, TOP + high, rear]);
  set(served("Smoked Chicken", [-0.32, 0, 0.32].map((x, i) => on(i === 1 ? food.chickenRoast : food.chickenBbq, [x, 0, 0], 0.8 - i)), 1.0, 0.29, "wood", 6, 7), [1.4, TOP + high, rear]);
  set(served("Tomahawk Steak", [on(food.tomahawk, [0, 0, 0.03], 0.1), on(food.tomahawk, [0.01, 0.03, -0.05], 0.35)], 0.46, 0.29, "wood", 7, 2), [2.2, TOP + high, rear]);
  set(served("Salmon Fillet", [on(food.salmon, [0, 0, 0], 1.5, 0.95)], 0.36, 0.29, "slate", 8, 6), [-2.28, TOP + high, rear]);

  const ribs = (name: string, seed: number, yaw: number) => served(name, [strewn(cut.ribRack, "Racks", [[[0, 0.002, -0.07], [0, 0.04 + yaw, 0]], [[0.012, 0.022, 0.005], [0.2, yaw - 0.05, 0]]]), strewn(cut.rib, "Cut ribs", [-0.15, -0.105, -0.055, 0.0, 0.05, 0.1].map((x, i) => [[x, 0.004 + (i % 2) * 0.004, 0.105], [0, yaw + (i % 3) * 0.25 - 0.2, i % 2 ? 0.5 : 0.1]]))], 0.48, 0.34, "slate", seed, 3);
  set(dish("Prosciutto", [on(food.prosciutto)]), [-2.32, TOP, 0.14]);
  set(heaped("Fried Chicken", food.drumstick, 26, 3, "china"), [-1.82, TOP, front]);
  set(heaped("Smoked Sausage", food.sausage, 30, 6, "wood"), [-1.3, TOP, front]);
  set(ribs("BBQ Ribs", 9, 0.06), [-0.78, TOP, front]);
  set(dish("Sliced Ribeye", [on(food.steakPlate, [0, 0, 0], 0.4)]), [-0.26, TOP, front]);
  set(dish("Prime Rib 2", [on(food.primeRib, [0, 0, 0], Math.PI + 0.06)]), [0.26, TOP, front]);
  set(ribs("BBQ Ribs 2", 12, -0.05), [0.78, TOP, front]);
  set(heaped("Hickory Drumsticks", food.wing, 30, 8, "slate"), [1.3, TOP, front]);
  set(dish("Sliced Ribeye 2", [on(food.steakPlate, [0, 0, 0], 2.4)]), [1.82, TOP, front]);
  set(dish("Cheese", [on(food.cheese, [0, 0, 0], 1.57)]), [2.32, TOP, 0.14]);
  for (const [x, text, note] of [
    [-2.32, "Prosciutto", "aged 24 months"],
    [-1.82, "Fried Chicken", "buttermilk"],
    [-1.3, "Smoked Sausage", "oak smoked"],
    [-0.78, "BBQ Ribs", "slow cooked 8 hours"],
    [-0.26, "Sliced Ribeye", "medium rare"],
    [0.26, "Prime Rib", "carved to order"],
    [0.78, "BBQ Ribs", "slow cooked 8 hours"],
    [1.3, "Chicken Drumsticks", "hickory glaze"],
    [1.82, "Sliced Ribeye", "medium rare"],
    [2.32, "Cheese Board", "four kinds"],
  ] as const)
    card(text, [x, TOP, d / 2 - 0.095], 0, note);
  for (const [x, text] of [[-2.28, "Salmon Fillet"], [-1.47, "Roast Chicken"], [-0.6, "Roast Beef"], [0.6, "Roast Beef"], [1.4, "Smoked Chicken"], [2.2, "Tomahawk Steak"]] as const) card(text, [x, TOP + high, rear + 0.16]);
  return { group, dishes, steam: [[0, TOP + 0.3, -0.22], [0.6, TOP + 0.28, -0.22], [-0.26, TOP + 0.08, 0.12], [-1.5, TOP + 0.28, -0.22], [1.4, TOP + 0.26, -0.22]] };
}

export function iceBed({ m, food }: Shop, w: number, d: number, seed: number) {
  const roll = dice(seed);
  const n = Math.round((w * d) / 0.00015);
  const spots = Array.from({ length: n }, () => pose([roll.span(-w / 2, w / 2), roll.span(-0.004, 0.005), roll.span(-d / 2, d / 2)], [roll() * 6, roll() * 6, roll() * 6], 0.28 + 0.6 * roll() ** 2.2));
  const clear = food.cut.ice.clone();
  clear.traverse((o) => {
    if (o instanceof THREE.Mesh) o.material = m.tumblerEdge;
  });
  const cut = Math.round(n * 0.82);
  const chips = new THREE.Group();
  chips.add(flock(food.cut.ice, spots.slice(0, cut), "Ice"), flock(clear, spots.slice(cut), "Clear ice"));
  chips.traverse((o) => (o.castShadow = false));
  const inner = { emissive: new THREE.Color("#a9bfca"), emissiveIntensity: 0.16 };
  chips.traverse((o) => o instanceof THREE.Mesh && o.material !== m.tumblerEdge && Object.assign(o.material, inner));
  const packed = new THREE.MeshStandardMaterial({ color: "#d3e0e6", roughness: 0.2, ...inner });
  packed.name = "packed ice";
  const out = new THREE.Group();
  out.add(slab(w, 0.05, d, packed, [0, -0.052, 0], undefined, 0.004), chips);
  out.traverse((o) => (o.userData.shadeless = true));
  return out;
}

export function buildSeafood(shop: Shop): Station {
  const { m, food } = shop;
  const w = 3.0;
  const d = 0.95;
  const bed = { w: w - 0.3, d: 0.66 };
  const group = counter(m, "Seafood bar", { w, d, body: m.travertine, top: m.marble, wells: [{ x: 0, z: 0.02, ...bed }], guard: "front" });
  spill(group, [0, TOP + 1.7, 0.3], [0, TOP, 0.05], { colour: "#fff4e6", candela: 12, angle: 0.85, reach: 4 });
  put(group, iceBed(shop, bed.w - 0.01, bed.d - 0.01, 5), [0, TOP + 0.004, 0.02]);
  const { dishes, set, card } = table(m, group);
  const ice: V3 = [0, TOP + 0.008, 0.02];
  const roll = dice(4);
  const { leaf } = food;
  const greens = new THREE.Group();
  for (let i = 0; i < 26; i++) {
    const x = -1.27 + (i / 25) * 2.54 + roll.span(-0.025, 0.025);
    for (let k = 0; k < 6; k++) {
      const one = k < 2 ? roll.pick([leaf.lettuceA, leaf.lettuceB, leaf.lolloA]) : roll.pick([leaf.curlyParsley, leaf.curlyParsley, leaf.flatParsley]);
      const laidOn = one.clone();
      laidOn.applyMatrix4(pose([x + roll.span(-0.034, 0.034), TOP + 0.012 + k * 0.0045, 0.305 + roll.span(-0.022, 0.018)], [roll.span(0, 0.6), roll.span(-1.4, 1.4), roll.span(-0.4, 0.4)], roll.span(0.62, 0.95)));
      greens.add(laidOn);
    }
  }
  const lemons = Array.from({ length: 34 }, (_, i) => pose([-1.28 + i * 0.077 + roll.span(-0.02, 0.02), TOP + 0.03, 0.24 + roll.span(-0.05, 0.04)], [roll.span(0.4, 1), roll.span(-0.8, 0.8), 0], roll.span(0.95, 1.15)));
  group.add(fuse(greens, "Greens"), flock(food.cut.lemon, lemons, "Lemon slices"));
  const laid = (name: string, f: THREE.Object3D, scale: number, spots: [x: number, y: number, z: number, yaw: number][]) => set(dish(name, spots.map(([x, y, z, yaw]) => on(f, [x, y, z], yaw, scale))), ice);
  laid("Lobster", food.lobster, 1, [[-1.14, 0, 0.08, 0.3], [-0.95, 0, 0.08, 0.05], [-0.76, 0, 0.06, -0.2], [-1.05, 0.05, -0.12, 2.9], [-0.84, 0.05, -0.14, 3.3], [-1.2, 0.01, -0.16, 2.2]]);
  const legs = ([[-0.47, -0.03, 0.03, 3.25], [-0.33, -0.035, 0.04, 3.0], [-0.19, -0.03, 0.03, 3.3], [-0.4, -0.01, -0.02, 3.5], [-0.25, -0.008, 0, 2.85], [-0.35, 0.02, -0.04, 3.1], [-0.22, 0.022, -0.03, 3.4], [-0.3, 0.045, -0.06, 2.95]] as const).map(([x, y, z, yaw]) => {
    const bunch = on(food.crabLegs, [x, y, z], yaw, 1.2);
    bunch.rotation.order = "YXZ";
    bunch.rotation.x = 0.32;
    return bunch;
  });
  set(dish("King Crab", legs), ice);
  laid("Brown Crab", food.crab, 1, [[-0.56, -0.012, 0.1, 0.35], [0.0, -0.012, 0.12, -0.3]]);
  laid("Oysters", food.oysters, 0.9, [[0.9, 0, 0.1, 0.4], [1.18, 0, -0.08, 2.1], [0.88, 0, -0.2, 4.1]]);
  set(whole("Shrimp", heap(food.shrimp, { w: 0.6, d: 0.54, n: 170, seed: 21, tilt: 0.6, dome: 0.15, scale: [0.76, 1.16], tones: ["#ffffff", "#ffeee4", "#f6dccd"] })), [0.4, TOP + 0.004, 0.0]);
  for (const [x, text] of [[-0.95, "Boston Lobster"], [-0.32, "King Crab"], [0.0, "Brown Crab"], [0.4, "Jumbo Shrimp"], [1.02, "Fresh Oysters"]] as const) {
    card(text, [x, TOP, d / 2 - 0.06]);
    const t = put(group, shop.ware.tongs.clone(), [x + 0.24, TOP + 0.04, 0.26], 0.35);
    t.rotation.order = "YXZ";
    t.rotation.x = 0.16;
  }
  const dips: [name: string, x: number, z: number, sauce: string][] = [["Cocktail sauce", 1.42, -0.3, "#a01d12"], ["Chili sauce", 1.42, -0.1, "#8c1a0c"], ["Garlic butter", -1.42, -0.3, "#e9c24a"], ["Tartare sauce", -1.42, -0.1, "#ece6cf"]];
  for (const [name, x, z, sauce] of dips) set(dish(name, bowlOf(shop, "darkBowl", name, sauce, [{ food: food.cut.parsley, n: 7, tones: ["#ffffff"] }], true)), [x, TOP, z]);
  return { group, dishes, steam: [] };
}

export function buildSushi(shop: Shop): Station {
  const { m, food } = shop;
  const { cut } = food;
  const w = 2.6;
  const d = 0.95;
  const high = TOP + 0.1;
  const group = counter(m, "Sushi bar", { w, d, body: m.walnut, top: m.granite, guard: "front", fluted: true });
  spill(group, [0, TOP + 1.7, 0.3], [0, TOP, 0.05], { colour: "#ffe9d0", candela: 10, angle: 0.8, reach: 4 });
  const { dishes, set, card } = table(m, group);
  slab(w - 0.2, high - TOP, 0.34, m.walnut, [0, TOP, -0.2], group, 0.006).name = "Sushi riser";
  const row = (name: string, f: THREE.Object3D, y: number, scale: number, spots: [x: number, z: number, yaw: number][]) => set(dish(name, spots.map(([x, z, yaw]) => on(f, [x, 0, z], yaw, scale))), [0, y, 0]);
  const slate = (name: string, w: number, l: number, rows: [piece: THREE.Object3D, n: number, yaw: number][], gone: number, seed: number) => {
    const roll = dice(seed);
    const pieces = rows.flatMap(([piece, n, yaw], r) =>
      Array.from({ length: n }, (_, i) => on(piece, [((i + 0.5) / n - 0.5) * (w - 0.03) + roll.span(-0.002, 0.002), BOARD_TOP.slate - 0.003, ((r + 0.5) / rows.length - 0.5) * (l - 0.03) + roll.span(-0.002, 0.002)], yaw + roll.span(-0.07, 0.07), roll.span(0.96, 1.03))),
    );
    const green = new THREE.Group();
    for (const s of [-1, 1]) place(food.leaf.curlyParsley, green, [s * (w / 2 - 0.02), 0.02, -l / 2 + 0.018], roll() * 6, 0.6);
    return dish(name, pieces.slice(0, pieces.length - gone), [platter(m, w, l, "slate"), green]);
  };
  row("Sashimi", food.sashimi, high, 1, [[-0.92, -0.2, 0.1], [-0.5, -0.2, -0.05], [0.42, -0.2, 0.08]]);
  const { nigiriSalmon, nigiriTuna, nigiriToro, makiSalmon, makiEgg, makiAvocado, makiCucumber, uramaki } = food;
  const lie = Math.PI / 2;
  const back = Math.PI;
  set(slate("Maki & Nigiri", 0.4, 0.28, [[uramaki, 7, 0], [makiSalmon, 7, 0], [makiAvocado, 7, back], [makiCucumber, 7, 0]], 2, 2), [-0.05, high, -0.2]);
  set(slate("Maki & Nigiri 3", 0.4, 0.28, [[makiEgg, 7, back], [uramaki, 7, 0], [makiCucumber, 7, 0], [makiSalmon, 7, 0]], 4, 8), [0.87, high, -0.2]);
  set(slate("Salmon Nigiri", 0.3, 0.36, [[nigiriSalmon, 6, 0], [nigiriSalmon, 6, 0], [nigiriSalmon, 6, 0], [nigiriSalmon, 6, 0]], 3, 3), [-1.0, TOP, 0.14]);
  set(slate("Tuna Nigiri", 0.3, 0.36, [[nigiriTuna, 6, lie], [nigiriTuna, 6, lie], [nigiriTuna, 6, lie], [nigiriTuna, 6, lie]], 1, 4), [-0.66, TOP, 0.14]);
  set(slate("Maki & Nigiri 2", 0.36, 0.36, [[uramaki, 6, 0], [makiAvocado, 6, back], [makiSalmon, 6, 0], [makiEgg, 6, back], [makiCucumber, 6, 0]], 2, 5), [-0.28, TOP, 0.14]);
  set(slate("Toro", 0.3, 0.36, [[nigiriToro, 6, lie], [nigiriToro, 6, lie], [nigiriToro, 6, lie], [nigiriToro, 6, lie]], 2, 6), [0.08, TOP, 0.14]);
  row("Salmon Roe", food.sushiRoe, TOP + BOARD_TOP.slate, 1, [[0.42, 0.24, 0.05], [0.42, 0.14, -0.04], [0.42, 0.04, 0.02]]);
  const roe = platter(m, 0.19, 0.34, "slate");
  put(group, roe, [0.42, TOP, 0.14]).name = "Roe slate";
  row("Ramen", food.ramen, TOP, 1, [[0.76, 0.2, 0], [0.96, 0.2, 1], [1.16, 0.2, 2], [0.86, 0.04, 0.4], [1.06, 0.04, 2.6]]);
  set(dish("Pickled ginger", bowlOf(shop, "darkBowl", "ginger", "#e2a08c", [{ food: cut.ginger, n: 46, tilt: 0.8, deep: 0.014 }], true)), [1.2, high, -0.12]);
  set(dish("Wasabi", bowlOf(shop, "darkBowl", "wasabi", "#8fae4a", [{ food: cut.chickpea, n: 60, deep: 0.003, tones: ["#93b34d", "#a3c25c"] }])), [1.2, high, -0.28]);
  const extras = new THREE.Group();
  for (const x of [-1.2, -1.13]) sauceBottle(m, extras, [x, high, -0.12], "#1c0d08");
  const bamboo = new THREE.MeshStandardMaterial({ color: "#c8a46a", roughness: 0.7 });
  bamboo.name = "bamboo";
  slab(0.09, 0.07, 0.09, m.walnut, [-1.17, high, -0.28], extras, 0.006);
  const roll = dice(6);
  for (let i = 0; i < 22; i++) {
    const [x, z] = [-1.17 + roll.span(-0.034, 0.034), -0.28 + roll.span(-0.034, 0.034)];
    rod([x, high + 0.02, z], [x + roll.span(-0.015, 0.015), high + 0.24, z + roll.span(-0.015, 0.015)], 0.0028, bamboo, extras, 6);
  }
  group.add(fuse(extras, "Soy sauce and chopsticks"));
  for (const [x, text] of [[-1.0, "Salmon Nigiri"], [-0.66, "Tuna Nigiri"], [-0.28, "Maki Rolls"], [0.08, "Toro Nigiri"], [0.42, "Salmon Roe"], [0.96, "Tonkotsu Ramen"]] as const) card(text, [x, TOP, d / 2 - 0.06]);
  for (const x of [-0.71, 0.42]) card("Salmon Sashimi", [x, high, -0.05]);
  return { group, dishes, steam: [[0.86, TOP + 0.08, 0.12], [1.06, TOP + 0.08, 0.12]] };
}

export function buildDessert(shop: Shop): Station {
  const { m, food } = shop;
  const { cut } = food;
  const w = 3.7;
  const d = 1.42;
  const step = TOP + 0.12;
  const group = counter(m, "Dessert island", { w, d, body: m.oak, top: m.cream, guard: "none", fluted: true });
  const { dishes, set, card } = table(m, group);
  place(chocolateFountain(m), group, [0, TOP, 0]);
  for (const s of [-1, 1]) slab(1.3, step - TOP, 0.44, m.walnut, [s * 1.12, TOP, 0], group, 0.008).name = "Cake riser";
  for (const [name, cake, x, h] of [["Carrot Cake", food.carrotCake, -1.12, 0.1], ["Strawberry Cake", food.strawberryCake, 1.12, 0.1], ["Carrot Cake 2", food.carrotCake, 1.5, 0.2]] as const)
    set(dish(name, [on(cake, [0, h, 0], x * 3)], [cakeStand(m, 0.17, h)]), [x, step, 0]);
  for (const [name, cake, x] of [["Chocolate Cake", food.cakeChocolate, -1.52], ["Chocolate Cake 2", food.cakeChocolate, 0.72], ["Cheesecake", food.cakeMarble, -0.72]] as const) set(dish(name, [on(cake, [0, 0, 0], x * 3)]), [x, step, 0]);

  const sticks = skewer(food);
  const dips: [name: string, x: number, z: number, base: string, mix: Mix[]][] = [
    ["Strawberries", -0.3, 0.29, "#7c1410", [{ food: food.strawberry, n: 64, tilt: 0.9, deep: 0.02 }]],
    ["Bananas", -0.13, 0.36, "#f3dc9c", [{ food: cut.banana, n: 64, tilt: 0.7, deep: 0.018 }]],
    ["Marshmallows", 0.05, 0.37, "#f3e9e6", [{ food: cut.marshmallow, n: 80, tilt: 1.2, deep: 0.016, tones: ["#ffffff", "#f7c3cb", "#fff6ee"] }]],
    ["Brownie bites", 0.22, 0.33, "#2a140a", [{ food: cut.brownie, n: 46, tilt: 0.8, deep: 0.016 }]],
    ["Pineapple", 0.35, 0.2, "#c9961c", [{ food: cut.pineapple, n: 58, tilt: 0.9, deep: 0.018 }]],
  ];
  const tower = [[5, 4], [4, 3], [3, 2]].flatMap(([cols, rows], layer) => Array.from({ length: cols! * rows! }, (_, i): [V3, V3] => [[((i % cols!) - (cols! - 1) / 2) * 0.056, 0.012 + layer * 0.034, (Math.floor(i / cols!) - (rows! - 1) / 2) * 0.056], [0, i * 1.7, 0]]));
  const flavours = ["#ffffff", "#f3d28a", "#b98a5e", "#d9efc0"].map((c) => new THREE.Color(c));
  const macarons = () => {
    const many = strewn(food.macarons, "Macarons", tower);
    for (const o of many.children as THREE.InstancedMesh[]) for (let i = 0; i < o.count; i++) o.setColorAt(i, flavours[(i * 7 + Math.floor(i / 5)) % flavours.length]!);
    return many;
  };
  const slices = (f: THREE.Object3D, xs: number[], dz: number, yaw: number, seed: number, scale = 1) => {
    const roll = dice(seed);
    return xs.flatMap((x) => [-dz, dz].map((z) => on(f, [x + roll.span(-0.012, 0.012), 0.01, z + roll.span(-0.01, 0.01)], yaw + roll.span(-0.32, 0.32), scale * roll.span(0.94, 1.04)))).slice(1);
  };
  for (const s of [1, -1] as const) {
    const z = s * 0.46;
    const yaw = s === 1 ? 0 : Math.PI;
    const n = s === 1 ? "" : " 2";
    set(whole(`Macarons${n}`, macarons(), [platter(m, 0.34, 0.27, "slate")]), [-1.56, TOP, z], yaw);
    set(dish(`Donuts${n}`, [on(food.donutTray)]), [-1.1, TOP, z], yaw);
    set(dish(`Cake slices${n}`, slices(food.cakeSlice, [-0.1, 0.1], 0.077, 0.6, 5 + s, 0.86), [platter(m, 0.42, 0.33)]), [-0.62, TOP, z], yaw);
    set(dish(`Blueberry cake${n}`, slices(food.cakeFruit, [-0.15, 0, 0.15], 0.065, 0.4 + Math.PI, 8 + s), [platter(m, 0.5, 0.28)]), [0.62, TOP, z], yaw);
    set(dish(`Raspberry Pie${n}`, slices(food.pie, [-0.11, 0.07], 0.065, 1.2, 12 + s), [platter(m, 0.4, 0.3)]), [1.12, TOP, z], yaw);
    set(dish(`Fruit Salad${n}`, [on(food.fruitSalad)]), [1.56, TOP, z], yaw);
    for (const [x, text] of [[-1.56, "French Macarons"], [-1.1, "Donuts"], [-0.62, "Layer Cake"], [0, "Chocolate Fountain"], [0.62, "Blueberry Cake"], [1.12, "Raspberry Pie"], [1.56, "Fruit Salad"]] as const) card(text, [x, TOP, s * 0.665], yaw);
    for (const [name, x, dz, base, mix] of dips) set(dish(`${name}${n}`, bowlOf(shop, "soupBowl", `${name}${n}`, base, mix)), [s * x, TOP, s * dz], yaw);
    const laid = Array.from({ length: 9 }, (_, i): [V3, V3] => [[(i % 2) * 0.006, 0.012 + (i > 5 ? 0.026 : 0), (i > 5 ? i - 7 : i - 2.5) * 0.031], [0, (i % 3) * 0.03 - 0.03, 0]]);
    set(whole(`Skewers${n}`, strewn(sticks, "Skewers", laid), [platter(m, 0.27, 0.2, "slate")]), [s * 0.03, TOP, s * 0.55], yaw);
  }
  return { group, dishes, steam: [] };
}

export function buildPlates(shop: Shop) {
  const { m, china, ware } = shop;
  const w = 1.9;
  const d = 0.62;
  const group = counter(m, "Plate station", { w, d, body: m.oak, top: m.cream, niches: [[-w / 2 + 0.1, w / 2 - 0.1]] });
  const piles = {} as Record<"plate" | "smallPlate" | "saucer", THREE.Group>;
  for (const [kind, step, n] of [["plate", 0.31, 26], ["smallPlate", 0.23, 24], ["saucer", 0.17, 22]] as const) {
    const g = new THREE.Group();
    g.name = `Plates: ${kind}`;
    const top = stacks(china, kind as CrockeryName, [-1.5, -0.5, 0.5].map((k, i) => [k * step, -0.05, n - i * 4]), 5);
    top.position.y = TOP;
    g.add(top);
    piles[kind] = g;
    g.visible = kind === "plate";
    group.add(g);
  }
  const low = stacks(china, "plate", [-0.7, -0.4, -0.1, 0.2, 0.5].map((x) => [x, d / 2 - 0.2, 14]), 8);
  low.position.y = 0.18;
  const bowls = stacks(china, "bowl", [-0.75, -0.55, -0.35, -0.1, 0.1, 0.3, 0.55, 0.75].map((x) => [x, d / 2 - 0.18, 10]), 9);
  bowls.position.y = 0.468;
  group.add(low, bowls);
  const cutlery = new THREE.Group();
  const roll = dice(3);
  for (const [i, x] of [0.52, 0.65, 0.78].entries()) {
    mesh(new THREE.CylinderGeometry(0.05, 0.045, 0.13, 24, 1, true), m.copper, [x, TOP + 0.065, -0.04], cutlery);
    mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.004, 24), m.copper, [x, TOP + 0.002, -0.04], cutlery);
    const piece = [ware.fork, ware.knife, ware.spoon][i]!;
    const spots = Array.from({ length: 16 }, () => {
      const [a, r] = [roll() * 6.28, Math.sqrt(roll()) * 0.026];
      return pose([x + Math.cos(a) * r, TOP + 0.112 + roll.span(0, 0.012), -0.04 + Math.sin(a) * r], [-Math.PI / 2 + roll.span(-0.12, 0.12), roll() * 6.28, 0]);
    });
    group.add(flock(piece, spots, `${piece.name}s`));
  }
  (m.copper as THREE.MeshStandardMaterial).side = THREE.DoubleSide;
  group.add(fuse(cutlery, "Cutlery"));
  return { group, piles };
}
