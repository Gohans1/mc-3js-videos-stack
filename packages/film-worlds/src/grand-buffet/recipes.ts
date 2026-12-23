import type * as THREE from "three";

import { type Dish, helping, type Larder, type Mix, mound, type MoundOptions, pan, scoopPan } from "./food";
import { flock, pose, solid } from "./kit";
import type { LeafName } from "./morsels";
import type { Materials } from "./materials";

interface Kitchen {
  m: Materials;
  food: Larder;
}
type Make = (k: Kitchen) => Dish;

const pieces = (name: string, pick: (f: Larder) => THREE.Object3D, opts: Parameters<typeof pan>[3]): Make => ({ m, food }) => pan(m, name, pick(food), opts);
const scoop = (name: string, recipe: (f: Larder) => Omit<MoundOptions, "w" | "d">): Make => ({ m, food }) => scoopPan(m, name, recipe(food));

const RICE = ["#f6f1e4", "#fbf7ee", "#ece4d1"];
const leaves = (f: Larder, names: LeafName[], n: number, opts: Partial<Mix> = {}): Mix[] => names.map((name) => ({ food: f.leaf[name], n: Math.ceil(n / names.length), tilt: 0.85, deep: 0.03, scale: [0.7, 1], merge: true, ...opts }));
const MESCLUN: LeafName[] = ["lettuceA", "lolloA", "spinachA", "rocketA", "lettuceC", "spinachB", "lolloB", "chard", "rocketB", "lettuceB"];
const ROMAINE: LeafName[] = ["romaineA", "romaineB", "lettuceB"];
const spuds = (f: Larder, n: number, opts: Partial<Mix>): Mix[] => [f.cut.potato, f.cut.potatoHalf, f.cut.potatoWedge].map((food) => ({ food, n: Math.ceil(n / 3), ...opts }));
const herbs = (f: Larder, n = 26) => ({ food: f.cut.parsley, n, tilt: 0.7, deep: 0.008, tones: ["#ffffff", "#d8f0b0"] });

export const RECIPES = {
  "Steamed Rice": scoop("Steamed Rice", (f) => ({ dome: 0.05, base: "#e9e1cf", mix: [{ food: f.cut.rice, n: 6200, tilt: 0.45, deep: 0.003, tones: RICE }], seed: 2 })),
  "Egg Fried Rice": scoop("Egg Fried Rice", (f) => ({
    dome: 0.05,
    base: "#b98a45",
    mix: [
      { food: f.cut.rice, n: 5200, tilt: 0.45, deep: 0.003, tones: ["#dfb468", "#e9c98a", "#cf9b4b"] },
      { food: f.cut.pea, n: 130, deep: 0.004, tones: ["#6f9f35", "#86b546"] },
      { food: f.cut.carrot, n: 90, scale: [0.3, 0.42], tilt: 1.4, deep: 0.006 },
      { food: f.cut.corn, n: 70, deep: 0.004, tones: ["#f2c53d"] },
      { food: f.cut.feta, n: 60, scale: [0.6, 0.95], tones: ["#f3cf62", "#f7dd86"] },
    ],
    seed: 5,
  })),
  "French Fries": pieces("French Fries", (f) => f.fries, { n: 70, tilt: 0.3, seed: 4, step: 0.013, dome: 0.07 }),
  Nuggets: pieces("Nuggets", (f) => f.nugget, { n: 96, tilt: 0.75, settle: 0.7, loose: 1.02, seed: 8, dome: 0.05, step: 0.019, scale: [1, 1.3], tones: ["#ffffff", "#e9c9a0", "#d9ac78", "#f6dcb8"] }),
  "Roast Potatoes": scoop("Roast Potatoes", (f) => ({ dome: 0.045, base: "#7a4a1c", wet: true, mix: [...spuds(f, 190, { tilt: 1.3, deep: 0.022, scale: [0.85, 1.2] }), herbs(f, 60)], seed: 3 })),
  "Penne Marinara": scoop("Penne Marinara", (f) => ({ dome: 0.045, base: "#8e1f0b", wet: true, sauce: 0.007, mix: [{ food: f.cut.penne, n: 640, tilt: 0.7, deep: 0.022, tones: ["#b23c14", "#d07a3c", "#a3330f", "#dc9a58", "#c04c1c"] }, { food: f.cut.feta, n: 90, scale: [0.2, 0.45], tilt: 1.2, deep: 0.014, tones: ["#f6ecd0"] }, herbs(f, 80), ...leaves(f, ["spinachB"], 7, { scale: [0.3, 0.42], deep: 0.008 })], seed: 6 })),
  "Creamy Penne": scoop("Creamy Penne", (f) => ({ dome: 0.045, base: "#efe0b6", wet: true, sauce: 0.007, mix: [{ food: f.cut.penne, n: 640, tilt: 0.7, deep: 0.022, tones: ["#f4e2b4", "#f8e9c4", "#eed7a0"] }, { food: f.cut.feta, n: 60, scale: [0.2, 0.4], tilt: 1.2, deep: 0.014, tones: ["#b98a4a", "#f6ecd0"] }, herbs(f, 80)], seed: 7 })),

  "Baby Greens": scoop("Baby Greens", (f) => ({ dome: 0.06, base: "#2c4418", mix: leaves(f, MESCLUN, 520), seed: 4 })),
  "Caesar Salad": scoop("Caesar Salad", (f) => ({ dome: 0.06, base: "#5c7a30", mix: [...leaves(f, ROMAINE, 340), { food: f.cut.potato, n: 34, scale: [0.4, 0.55], tilt: 1.2, deep: 0.01 }, { food: f.cut.feta, n: 46, scale: [0.5, 1], tilt: 1.2 }], seed: 9 })),
  "Greek Salad": scoop("Greek Salad", (f) => ({
    dome: 0.045,
    base: "#6b7c34",
    wet: true,
    mix: [
      { food: f.cut.cucumber, n: 110, tilt: 0.9, deep: 0.016 },
      { food: f.cut.tomatoHalf, n: 50, tilt: 0.9, deep: 0.016 },
      { food: f.cut.tomato, n: 18, tilt: 1.5, deep: 0.016 },
      { food: f.cut.feta, n: 80, tilt: 1.2, deep: 0.018 },
      { food: f.cut.olive, n: 46, tilt: 1, deep: 0.016, tones: ["#2b1f26", "#3a2a30"] },
      { food: f.cut.pepper, n: 40, tilt: 0.8, deep: 0.02, tones: ["#4f8a34", "#d8b23a"] },
    ],
    seed: 8,
  })),
  "Cherry Tomatoes": scoop("Cherry Tomatoes", (f) => ({ dome: 0.035, base: "#6d120a", mix: [{ food: f.cut.tomato, n: 300, tilt: 1.5, deep: 0.014, scale: [0.74, 1.16], tones: ["#ffffff", "#ffe9d8", "#fff3c4"] }, ...leaves(f, ["flatParsley", "curlyParsley"], 8, { scale: [0.6, 0.8], deep: 0.006 })], seed: 10 })),
  Cucumber: scoop("Cucumber", (f) => ({ dome: 0.035, base: "#a9c46a", wet: true, mix: [{ food: f.cut.cucumber, n: 300, tilt: 0.6, deep: 0.018, scale: [0.84, 1.14], tones: ["#ffffff", "#f3f7df", "#fffbe6"] }, ...leaves(f, ["flatParsley"], 6, { scale: [0.5, 0.7], deep: 0.004 })], seed: 11 })),
  Sweetcorn: scoop("Sweetcorn", (f) => ({ dome: 0.04, base: "#c99a1c", wet: true, mix: [{ food: f.cut.corn, n: 1900, tilt: 1.5, deep: 0.006, tones: ["#f6cb3e", "#ffdc62", "#eebb2c"] }, { food: f.cut.pepper, n: 24, scale: [0.35, 0.5], tones: ["#c7301c"] }], seed: 12 })),
  Chickpeas: scoop("Chickpeas", (f) => ({ dome: 0.04, base: "#a57f43", wet: true, mix: [{ food: f.cut.chickpea, n: 1100, tilt: 1.5, deep: 0.007, tones: ["#dcb473", "#e6c68c", "#cfa35f"] }, herbs(f, 90), { food: f.cut.pepper, n: 30, scale: [0.35, 0.55], tones: ["#b92c1c"] }], seed: 13 })),
  "Green Olives": scoop("Green Olives", (f) => ({ dome: 0.035, base: "#4f5a1e", wet: true, mix: [{ food: f.cut.olive, n: 560, tilt: 1.4, deep: 0.011, tones: ["#93a23f", "#a5b04c", "#7f9036"] }, herbs(f, 34)], seed: 15 })),
  "Black Olives": scoop("Black Olives", (f) => ({ dome: 0.035, base: "#191116", wet: true, mix: [{ food: f.cut.olive, n: 560, tilt: 1.4, deep: 0.011, tones: ["#2c2026", "#3d2b33", "#241a1f"] }], seed: 16 })),
  "Pesto Pasta Salad": scoop("Pesto Pasta Salad", (f) => ({ dome: 0.045, base: "#42551a", wet: true, mix: [{ food: f.cut.penne, n: 620, tilt: 0.7, deep: 0.022, tones: ["#c6cd78", "#d8d98d", "#b2be5f"] }, { food: f.cut.tomatoHalf, n: 34, scale: [0.75, 0.95], tilt: 0.9, deep: 0.014 }, herbs(f, 60)], seed: 17 })),

  "Fried Chicken": pieces("Fried Chicken", (f) => f.drumstick, { n: 64, tilt: 0.3, seed: 5 }),
  "Crispy Drumsticks": pieces("Crispy Drumsticks", (f) => f.drumstick, { n: 64, tilt: 0.3, seed: 12 }),
  "Roast Chicken Legs": pieces("Roast Chicken Legs", (f) => f.chickenLeg, { n: 26, tilt: 0.3, settle: 0.8, loose: 0.62, seed: 9, scale: [0.86, 1.04], tones: ["#ffffff", "#ffe6cc", "#e8cdb4"] }),
  "Smoked Sausage": pieces("Smoked Sausage", (f) => f.sausage, { n: 84, tilt: 0.12, seed: 2 }),
  "Garlic Sausage": pieces("Garlic Sausage", (f) => f.sausageGarlic, { n: 84, tilt: 0.12, seed: 7 }),
  "Garlic Prawns": scoop("Garlic Prawns", (f) => ({ dome: 0.04, base: "#7a4316", wet: true, mix: [{ food: f.shrimp, n: 150, tilt: 0.45, deep: 0.02, scale: [0.82, 1] }, herbs(f, 90)], seed: 18 })),
  "BBQ Pork": scoop("BBQ Pork", (f) => ({ dome: 0.045, base: "#5a160a", wet: true, sauce: 0.004, mix: [{ food: f.cut.pork, n: 190, tilt: 0.9, deep: 0.02, scale: [0.75, 1.25], tones: ["#ffffff", "#ffd9c4", "#ffc9a8"] }, { food: f.cut.parsley, n: 40, tones: ["#ffffff"], deep: 0.01 }], seed: 19 })),
  "Meatballs in Sauce": scoop("Meatballs in Sauce", (f) => ({ dome: 0.035, base: "#9c2411", wet: true, mix: [{ food: f.cut.meatball, n: 96, tilt: 1.5, deep: 0.012, scale: [0.9, 1.1] }, herbs(f, 70)], seed: 20 })),
  "Green Beans": scoop("Green Beans", (f) => ({ dome: 0.045, base: "#33501a", wet: true, mix: [{ food: f.cut.bean, n: 330, tilt: 0.3, deep: 0.02 }, { food: f.cut.feta, n: 40, scale: [0.35, 0.6], tones: ["#f0d9a4"], tilt: 1.2 }], seed: 21 })),
  "Veggie Stir-Fry": scoop("Veggie Stir-Fry", (f) => ({
    dome: 0.045,
    base: "#3f4a1c",
    mix: [
      { food: f.broccoli, n: 140, tilt: 0.9, deep: 0.01, scale: [0.75, 1.05], tones: ["#d7f0b4", "#b6da8c"] },
      { food: f.cut.carrot, n: 190, tilt: 0.9, deep: 0.018 },
      { food: f.cut.pepper, n: 260, tilt: 0.7, deep: 0.02, tones: ["#c92a1a", "#e5b32a", "#d8521f"] },
    ],
    seed: 22,
  })),
  "Pepper Beef": scoop("Pepper Beef", (f) => ({ dome: 0.045, base: "#2c1408", wet: true, mix: [{ food: f.cut.beef, n: 250, tilt: 0.6, deep: 0.02 }, { food: f.cut.pepper, n: 130, tilt: 0.7, deep: 0.02, tones: ["#4d7d2c", "#c02e1b", "#3f6c25"] }], seed: 23 })),
} satisfies Record<string, Make>;
export type RecipeName = keyof typeof RECIPES;

const side = (name: string, w: number, base: string, dome: number, mix: Mix[], wet = true) => solid(mound(name, { w, d: w, round: true, dome, base, wet, mix, seed: name.length }));
export const MEAT_BOWLS = {
  pork: (f: Larder) => helping("bowl of pork", { bed: { y: 0.03, r: 0.072, colour: "#2c0c05" }, tiers: [[0.033, 0.05, 9], [0.046, 0.058, 13], [0.061, 0.046, 10], [0.075, 0.026, 5]], tilt: 0.7, pieces: [{ food: f.cut.pork, scale: [0.72, 1] }], top: [{ food: f.leaf.curlyParsley, n: 3, scale: [0.4, 0.55] }], seed: 4 }),
  beef: (f: Larder) => helping("bowl of beef", { bed: { y: 0.03, r: 0.072, colour: "#1d0c05" }, tiers: [[0.033, 0.046, 16], [0.043, 0.054, 26], [0.053, 0.054, 26], [0.063, 0.044, 20], [0.072, 0.026, 10]], tilt: 0.55, pieces: [{ food: f.cut.beef, scale: [0.62, 0.95] }, { food: f.cut.beef, scale: [0.62, 0.95] }, { food: f.cut.pepper, scale: [0.65, 0.85], tones: ["#4d7d2c", "#b92b18", "#d89a22"] }], top: [{ food: f.leaf.flatParsley, n: 2, scale: [0.4, 0.5] }], seed: 7 }),
  meatballs: (f: Larder) => helping("bowl of meatballs", { bed: { y: 0.03, r: 0.072, colour: "#561408" }, tiers: [[0.037, 0.064, 34], [0.058, 0.05, 24], [0.078, 0.028, 10]], tilt: 1.5, gap: 0.026, pieces: [{ food: f.cut.meatball, scale: [0.74, 1.02] }], top: [{ food: f.leaf.flatParsley, n: 2, scale: [0.4, 0.5] }], seed: 11 }),
  drumsticks: (f: Larder) => helping("bowl of chicken", { bed: { y: 0.03, r: 0.072, colour: "#ebe6dc" }, tiers: [[0.03, 0.03, 4], [0.052, 0.034, 5], [0.074, 0.02, 3]], tilt: 0.35, pieces: [{ food: f.drumstick, scale: [0.72, 0.88] }], seed: 3 }),
} satisfies Record<string, (f: Larder) => THREE.Group>;
export const SIDES = {
  steak: (f: Larder) => solid(flock(f.cut.steakSlice, [0, 1, 2, 3, 4].map((i) => pose([(i - 2) * 0.0235, 0.0175 - (i === 4 ? 0.0105 : 0), 0.006 * Math.sin(i * 2.4)], [0, 0.1 * Math.sin(i * 1.9) + (i - 2) * 0.05, i === 4 ? 0.02 : 0.5 + 0.05 * Math.sin(i * 3)], 1 - 0.05 * Math.abs(i - 1.6))), "Sliced steak")),
  salad: (f: Larder) => side("side salad", 0.105, "#1f3310", 0.03, [...leaves(f, ["lettuceA", "rocketA", "lolloB", "spinachB", "lettuceC"], 70, { scale: [0.45, 0.65], deep: 0.02 }), { food: f.cut.tomatoHalf, n: 5, tilt: 0.7, scale: [0.8, 1] }, { food: f.cut.cucumber, n: 6, tilt: 0.9, scale: [0.8, 1] }], false),
  rice: (f: Larder) => side("side rice", 0.095, "#e9e1cf", 0.03, [{ food: f.cut.rice, n: 620, tilt: 0.5, deep: 0.003, tones: RICE }], false),
  potatoes: (f: Larder) => side("side potatoes", 0.1, "#6b3d16", 0.008, [...spuds(f, 9, { tilt: 0.7, deep: 0.004, scale: [0.8, 0.95] }), { food: f.cut.parsley, n: 10, tones: ["#ffffff"] }], false),
  beans: (f: Larder) => side("side beans", 0.085, "#33501a", 0.016, [{ food: f.cut.bean, n: 40, tilt: 0.2, deep: 0.014, scale: [0.7, 0.9] }]),
  beef: (f: Larder) => side("side beef", 0.1, "#2c1408", 0.02, [{ food: f.cut.beef, n: 34, tilt: 0.5, deep: 0.012, scale: [0.75, 1] }, { food: f.cut.pepper, n: 10, scale: [0.7, 0.9], tones: ["#4d7d2c", "#c02e1b"] }]),
  prawns: (f: Larder) => side("side prawns", 0.1, "#7a4316", 0.016, [{ food: f.shrimp, n: 13, tilt: 0.35, deep: 0.014, scale: [0.6, 0.72] }]),
} satisfies Record<string, (f: Larder) => THREE.Group>;
