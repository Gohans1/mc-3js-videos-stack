import type * as THREE from "three";

import type { Larder } from "../food";
import { COUNTER_TOP, DESK, type StationName, STATIONS, TABLE_TOP } from "../layout";
import { SIDES } from "../recipes";
import { carryPlate, carryTray, chat, dine, idle, inspect, pay, pour, serve, tap, till, V, wipe, work } from "./acts";
import type { Role } from "./index";

const on = (station: StationName, x: number, y: number, z: number) => {
  const { at, yaw } = STATIONS[station];
  return V(at[0] + x * Math.cos(yaw) + z * Math.sin(yaw), y, at[1] - x * Math.sin(yaw) + z * Math.cos(yaw));
};
const floor = (station: StationName, x: number, z: number): [number, number] => {
  const p = on(station, x, 0, z);
  return [p.x, p.z];
};
const by = (station: StationName, x: number, z: number) => ({ at: floor(station, x, z), crew: station });
const island = (station: StationName, x: number, side: 1 | -1) => ({ ...by(station, x, side * 1.02), yaw: STATIONS[station].yaw + (side === 1 ? Math.PI : 0) });
const pans = (station: StationName, side: 1 | -1, xs: number[], y = 0.02) => xs.map((x) => on(station, x, COUNTER_TOP + y, side * 0.32));

type Items = (f: Larder) => [THREE.Object3D, number][];
export const MEALS = {
  meat: (f) => [[SIDES.steak(f), 1], [SIDES.potatoes(f), 1], [f.sausage, 0.7]],
  mixed: (f) => [[f.drumstick, 0.8], [SIDES.rice(f), 0.95], [SIDES.salad(f), 0.95]],
  pizza: (f) => [[f.pizzaSlice, 0.75]],
  seafood: (f) => [[SIDES.prawns(f), 1], [SIDES.salad(f), 0.95], [f.cut.lemon, 1]],
  cake: (f) => [[f.cakeSlice, 0.8]],
  chicken: (f) => [[f.chickenLeg, 0.8], [SIDES.beans(f), 1], [SIDES.potatoes(f), 0.9]],
} satisfies Record<string, Items>;

const PI = Math.PI;
const GRILL: [number, number] = [1.15, -7.8];
const steak: Items = (f) => [[SIDES.steak(f), 1], [SIDES.potatoes(f), 1], [f.sausage, 0.7]];

export const HERO = "big eater";

export const ROSTER: Role[] = [
  { id: HERO, who: "bigEater", clip: "sit", seat: "heroa", meal: "meat", act: dine({ pace: 1.9, puff: 0.55, lean: 0.2, elbows: 1, gape: 1.25, mood: "blissful", drink: { color: "#dfeaf0", level: 0.3, opacity: 0.22 } }) },

  { who: "Female_Adult_03", clip: "sit", seat: "c1a", meal: "mixed", act: dine({ with: "c1c", talk: 0.8 }) },
  { who: "Male_Adult_02", clip: "sitTalk", seat: "c1b", meal: "pizza", act: chat({ seated: true, with: "c1d", mood: "laughing", talk: 0.2 }) },
  { who: "Male_Adult_07", clip: "sitTalk", seat: "c1c", meal: "meat", act: chat({ seated: true, with: "c1a" }) },
  { who: "Female_Adult_07", clip: "sit", seat: "c1d", meal: "chicken", act: dine({ with: "c1b", mood: "happy" }) },
  { who: "Male_Adult_13", clip: "sit", seat: "c2a", meal: "meat", act: dine({ with: "c2c" }) },
  { who: "Female_Adult_14", clip: "sit", seat: "c2b", meal: "seafood", act: dine({ with: "c2d", talk: 0.8, mood: "happy" }) },
  { who: "Male_Child_01", clip: "sit", seat: "c2c", meal: "pizza", act: dine({ with: "c2a", pace: 5, mood: "happy", drink: null }) },
  { who: "Female_Child_01", clip: "sit", seat: "c2d", meal: "cake", act: dine({ with: "c2b", pace: 5.5, mood: "happy", drink: null }) },
  { who: "Male_Adult_08", clip: "sit", seat: "c3a", meal: "mixed", act: dine({ with: "c3c", talk: 0.7 }) },
  { who: "Female_Adult_05", clip: "sitTalk", seat: "c3c", meal: "seafood", act: chat({ seated: true, with: "c3a" }) },
  { who: "Male_Adult_04", clip: "sit", seat: "c4c", meal: "chicken", act: dine({ with: "c4d", talk: 0.6 }) },
  { who: "Male_Adult_01", clip: "sit", seat: "c4d", meal: "meat", act: dine({ with: "c4c" }) },
  { who: "Business_Female_02", clip: "sitTalk", seat: "d2a", meal: "seafood", act: chat({ seated: true, with: "d2c" }) },
  { who: "Male_Adult_14", clip: "sit", seat: "d2c", meal: "meat", act: dine({ with: "d2a", talk: 0.3 }) },
  { who: "Male_Adult_11", clip: "sit", seat: "d3a", meal: "pizza", act: dine({ with: "d3c" }) },
  { who: "Female_Adult_12", clip: "sit", seat: "d3c", meal: "mixed", act: dine({ with: "d3a", mood: "happy", talk: 0.8 }) },
  { who: "Male_Adult_06", clip: "sit", seat: "w1a", meal: "meat", act: dine({ with: "w1b" }) },
  { who: "Female_Adult_17", clip: "sit", seat: "w1b", meal: "chicken", act: dine({ with: "w1a", talk: 0.8 }) },
  { who: "Female_Adult_08", clip: "sitTalk", seat: "w3a", meal: "mixed", act: chat({ seated: true, with: "w3b" }) },
  { who: "Female_Adult_11", clip: "sit", seat: "w3b", meal: "seafood", act: dine({ with: "w3a" }) },
  { who: "Female_Adult_15", clip: "sit", seat: "w5a", meal: "cake", act: dine({ with: "w5b", pace: 9, mood: "happy" }) },
  { who: "Business_Male_06", clip: "sit", seat: "w5b", meal: "mixed", act: dine({ with: "w5a", pace: 8.5 }) },
  { who: "Male_Adult_10", clip: "sit", seat: "w7a", meal: "chicken", act: idle({ phone: true }) },
  { who: "Female_Party_02", clip: "sitTalk", seat: "r1a", meal: "cake", act: chat({ seated: true, with: "r1b", mood: "laughing", talk: 0.3 }) },
  { who: "Male_Adult_03", clip: "sit", seat: "r1b", meal: "meat", act: dine({ with: "r1a", mood: "happy", talk: 0.7 }) },
  { who: "Male_Adult_05", clip: "sit", seat: "r2a", meal: "mixed", act: dine({ with: "r2b" }) },
  { who: "Female_Adult_01", clip: "sit", seat: "r2b", meal: "seafood", act: dine({ with: "r2a", talk: 0.7 }) },
  { who: "Male_Adult_02", clip: "sit", seat: "b1a", meal: "meat", act: dine({ with: "b1c" }) },
  { who: "Female_Adult_03", clip: "sitTalk", seat: "b1c", meal: "cake", act: chat({ seated: true, with: "b1a" }) },
  { who: "Male_Adult_12", clip: "sit", seat: "b3a", meal: "chicken", act: dine({ with: "b3c", talk: 0.7 }) },
  { who: "Female_Adult_14", clip: "sit", seat: "b3c", meal: "mixed", act: dine({ with: "b3a" }) },
  { who: "Male_Child_02", clip: "sit", seat: "b3d", meal: "pizza", act: dine({ with: "b3c", pace: 4.8, mood: "happy", drink: null }) },
  { who: "Male_Adult_07", clip: "sit", seat: "b4a", meal: "meat", act: dine({ with: "b4c" }) },
  { who: "Male_Adult_08", clip: "sitTalk", seat: "b4c", meal: "mixed", act: chat({ seated: true, with: "b4a" }) },

  { who: "Male_Adult_14", clip: "standEasy", ...island("hot", 0.3, 1), act: serve({ from: pans("hot", 1, [0.18, 0.54, 0.18]), piece: (f) => f.cut.pork, onPlate: (f) => [[SIDES.beef(f), 1], [SIDES.rice(f), 1]] }) },
  { who: "Female_Adult_12", clip: "shift", ...island("hot", -0.2, -1), act: serve({ from: pans("hot", -1, [-0.18, 0.18]), piece: (f) => f.drumstick, onPlate: (f) => [[f.drumstick, 0.8], [SIDES.prawns(f), 1]] }) },
  { who: "Female_Adult_08", clip: "shift", ...island("salad", 0.35, 1), act: serve({ from: pans("salad", 1, [0.18, 0.54]), piece: (f) => f.cut.tomato, onPlate: (f) => [[SIDES.salad(f), 1.2], [f.cut.lemon, 1]] }) },
  { who: "Female_Adult_05", clip: "standEasy", ...island("salad", -0.5, -1), act: serve({ from: pans("salad", -1, [-0.54, -0.18]), piece: (f) => f.leaf.lettuceB, onPlate: (f) => [[SIDES.salad(f), 1.2]] }) },
  { who: "Male_Adult_01", clip: "standEasy", ...island("fillers", -0.75, 1), act: serve({ from: pans("fillers", 1, [-0.8, -0.44], 0.04), piece: (f) => f.cut.potato, onPlate: (f) => [[SIDES.potatoes(f), 1], [SIDES.rice(f), 0.95], [f.nugget, 1]] }) },
  { who: "Female_Adult_17", clip: "shift", ...island("fillers", -0.95, -1), act: serve({ from: pans("fillers", -1, [-0.8, -0.44], 0.04) }) },
  { who: "Female_Adult_07", clip: "shift", ...island("dessert", 1.0, 1), act: serve({ from: [on("dessert", 1.04, COUNTER_TOP + 0.06, 0.46), on("dessert", 1.22, COUNTER_TOP + 0.06, 0.46)], piece: (f) => f.macarons, onPlate: (f) => [[f.cakeSlice, 0.7], [f.macarons, 1]] }) },
  { who: "Female_Adult_11", clip: "stand", ...by("sushi", -0.8, 0.84), yaw: PI, act: serve({ from: [on("sushi", -0.62, COUNTER_TOP + 0.07, 0.08), on("sushi", -0.92, COUNTER_TOP + 0.07, 0.08)], lean: 0.12, piece: (f) => f.nigiriSalmon, onPlate: (f) => [[f.nigiriSalmon, 1], [f.makiSalmon, 1], [f.nigiriToro, 1]] }) },
  { id: "meat guest", who: "Male_Adult_06", clip: "standEasy", ...by("carving", -0.1, 0.92), yaw: PI, act: carryPlate(steak, { both: true }) },
  { id: "meat queue", who: "Male_Adult_13", clip: "shift", ...by("carving", 0.75, 1.05), yaw: PI + 0.35, act: carryPlate((f) => [[f.drumstick, 0.8]]) },
  { who: "Male_Adult_12", clip: "standEasy", ...by("drinks", -0.35, 0.68), yaw: PI, act: tap(on("drinks", -0.35, 1.01, 0.1), { press: on("drinks", -0.35, 1.06, 0.17) }) },
  { who: "Business_Female_02", clip: "shift", ...by("drinks", 1.45, 0.7), yaw: PI, act: tap(on("drinks", 1.47, 1.12, 0.16), { drink: "#3a1a0c", press: on("drinks", 1.47, 1.32, 0.2) }) },

  { id: "cashier", area: "entrance", who: "cashier", clip: "breathe", at: [DESK.x + 0.72, DESK.z], yaw: -PI / 2, act: till(V(DESK.x + 0.2, 1.1, DESK.z), "payer") },
  { id: "payer", area: "entrance", who: "Male_Adult_02", clip: "breathe", at: [DESK.x - 0.82, DESK.z - 0.05], yaw: PI / 2, act: pay(V(DESK.x - 0.2, 1.1, DESK.z - 0.12), "cashier") },
  { id: "payer's wife", area: "entrance", who: "Female_Adult_03", clip: "shift", at: [DESK.x - 1.0, DESK.z + 0.62], yaw: PI / 2 + 0.15, act: chat({ with: "cashier", talk: 0.2 }) },
  { area: "entrance", who: "Male_Adult_10", clip: "bored", at: [DESK.x - 1.05, DESK.z + 1.55], yaw: PI * 0.8, act: idle({ phone: true }) },
  { id: "guard", who: "guard", clip: "stand", at: [4.55, 12.35], yaw: PI * 0.86, act: idle({ looks: [V(6.2, 1.6, 12), V(8, 1.5, 10), V(5, 1.4, 4)], mood: "stern" }) },
  { id: "manager", who: "manager", clip: "stand", at: [8.3, 1.75], yaw: 0.72, act: inspect(HERO) },
  { id: "owner", who: "owner", clip: "angry", at: [7.75, 7.25], yaw: 2.5, act: idle({ looks: [V(10.4, 1.25, 4.2), V(5.6, 1.0, -3.4), V(10.4, 1.25, 4.2)], mood: "worried", every: 4 }) },
  { id: "carver", who: "chefBlack", clip: "breathe", ...by("carving", 0.06, -0.7), yaw: 0, act: work({ tool: "knife", every: 1.7, dir: [0.28, -0.14, 0.95], palm: [0.94, -0.1, -0.28], lean: 0.16, path: [[0, [5.52, 1.12, -3.7]], [0.22, [5.52, 1.1, -3.6]], [0.42, [5.52, 1.085, -3.72]], [0.62, [5.52, 1.065, -3.6]], [0.8, [5.52, 1.05, -3.7]]], other: { tool: "carvingFork", at: [5.66, 1.05, -3.74], dir: [-0.72, -0.42, 0.55], palm: [-0.2, -0.85, -0.4] }, glance: [V(5.5, 1.6, -2.5)], mood: "happy" }) },
  { id: "seafood chef", who: "chefWoman", clip: "shift", ...by("seafood", 0.3, -0.7), yaw: 0, act: work({ tool: "tongs", every: 4.2, lean: 0.24, path: [[0, [1.0, 1.02, -3.45]], [0.18, [1.0, 0.95, -3.42]], [0.3, [1.0, 1.1, -3.5]], [0.55, [0.75, 1.08, -3.4]], [0.68, [0.75, 0.96, -3.36]], [0.8, [0.78, 1.1, -3.5]]], other: { at: [1.25, 0.95, -3.8], dir: [-0.2, -0.1, 1] }, glance: [V(0.6, 1.6, -2.2)] }) },
  { id: "sushi chef", who: "chefAsian", clip: "breathe", ...by("sushi", 0.1, -0.7), yaw: 0, act: work({ tool: "knife", every: 2.1, lean: 0.2, dir: [0.1, -0.2, 0.97], palm: [0.98, -0.1, -0.1], path: [[0, [-3.42, 1.0, -3.52]], [0.3, [-3.42, 0.95, -3.4]], [0.5, [-3.42, 0.94, -3.5]], [0.7, [-3.42, 1.0, -3.52]]], other: { at: [-3.18, 0.98, -3.78], dir: [-0.4, -0.15, 0.9] }, glance: [V(-3, 1.6, -2.4)] }) },
  { id: "busser", area: "dining", who: "busser", clip: "breathe", at: [-7.3, 2.06], yaw: PI, act: wipe(V(-7.25, TABLE_TOP, 1.42)) },
  { id: "water server", area: "dining", who: "waiterTwo", clip: "breathe", at: [-8.85, 7.05], yaw: -PI / 2 - 0.35, act: pour(V(-9.32, TABLE_TOP, 6.9)) },
  { id: "drinks waiter", who: "waiter", clip: "walkMan", route: { points: [[-6.0, 11.7], [-6.0, -0.5], [-11.3, -0.5], [-11.3, 11.7]], start: 5 }, act: carryTray("drinks") },
  { id: "waitress", who: "waitress", clip: "walkWoman", route: { points: [[-6.0, 11.7], [-6.0, -0.5], [-11.3, -0.5], [-11.3, 11.7]], start: 19 }, act: carryTray("dirty") },
  { id: "plate walker", who: "Male_Adult_11", clip: "walkMan", route: { points: [[6.0, 9.4], [6.0, -1.3], [0.2, -1.3], [0.2, 9.4]], start: 3 }, act: carryPlate(steak) },
  { id: "plate walker 2", who: "Female_Adult_01", clip: "walkWoman", route: { points: [[0.2, 9.4], [0.2, -1.3], [6.0, -1.3], [6.0, 9.4]], start: 9 }, act: carryPlate((f) => [[SIDES.prawns(f), 1], [SIDES.salad(f), 1], [f.cut.lemon, 1]]) },
  { id: "plate walker 3", who: "Male_Adult_04", clip: "walkMan", route: { points: [[-4.2, 9.6], [-4.2, -1.2], [0.0, -1.2], [0.0, 9.6]], start: 14 }, act: carryPlate(steak, { both: true }) },

  { id: "grill cook", who: "chefYoung", clip: "breathe", at: [1.2, -7.08], yaw: PI, act: work({ tool: "tongs", every: 3.6, lean: 0.22, path: [[0, [GRILL[0] + 0.1, 1.2, GRILL[1] + 0.06]], [0.18, [GRILL[0] + 0.1, 1.135, GRILL[1]]], [0.34, [GRILL[0] + 0.14, 1.25, GRILL[1]]], [0.56, [GRILL[0] + 0.46, 1.22, GRILL[1]]], [0.7, [GRILL[0] + 0.46, 1.135, GRILL[1] + 0.05]], [0.84, [GRILL[0] + 0.3, 1.24, GRILL[1]]]], other: { at: [0.82, 1.02, -7.3], dir: [0.1, 0.2, 0.9] }, glance: [V(2.7, 1.5, -7.5), V(-1, 1.5, -7.6)] }) },
  { id: "stove cook", who: "chefAsian", clip: "shift", at: [2.72, -7.06], yaw: PI, act: work({ tool: "spatula", every: 1.6, lean: 0.2, path: [[0, [2.5, 1.0, -7.62]], [0.25, [2.6, 1.0, -7.68]], [0.5, [2.54, 1.0, -7.72]], [0.75, [2.46, 1.01, -7.66]]], other: { at: [2.98, 1.06, -7.36], dir: [0.65, -0.15, 0.6], palm: [-0.2, -0.95, 0] }, glance: [V(4, 1.5, -7.5)] }) },
  { id: "griddle cook", who: "chefBlack", clip: "breathe", at: [5.35, -7.06], yaw: PI, act: work({ tool: "spatula", every: 2.8, lean: 0.24, path: [[0, [5.1, 1.05, -7.7]], [0.2, [5.05, 1.02, -7.78]], [0.36, [5.1, 1.14, -7.74]], [0.6, [5.55, 1.1, -7.72]], [0.74, [5.6, 1.02, -7.78]], [0.86, [5.4, 1.12, -7.7]]], other: { tool: "tongs", at: [5.0, 1.06, -7.65], dir: [-0.5, -0.6, 0.6] }, glance: [V(3, 1.5, -7.4)] }) },
  { id: "prep cook", who: "chefWoman", clip: "breathe", at: [4.62, -6.16], yaw: 0, act: work({ tool: "knife", every: 0.52, lean: 0.24, dir: [0.12, -0.16, 0.97], palm: [0.98, -0.1, -0.12], path: [[0, [4.58, 0.985, -5.55]], [0.4, [4.58, 0.945, -5.5]], [0.6, [4.58, 0.945, -5.52]]], other: { at: [4.72, 0.975, -5.86], dir: [-0.55, -0.2, 0.75] }, glance: [V(3.2, 1.55, -6.1)] }) },
  { id: "head chef", who: "headChef", clip: "breathe", at: [3.1, -6.16], yaw: 0, act: work({ tool: "tongs", every: 5.2, lean: 0.14, path: [[0, [2.86, 1.12, -5.6]], [0.2, [2.84, 1.04, -5.52]], [0.34, [2.92, 1.16, -5.62]], [0.56, [3.16, 1.12, -5.56]], [0.68, [3.18, 0.98, -5.52]], [0.82, [3.05, 1.16, -5.62]]], other: { at: [3.32, 0.94, -5.78], dir: [-0.5, -0.12, 0.85] }, glance: [V(4.6, 1.5, -6.1), V(6, 1.3, 0), V(1.2, 1.6, -7)], mood: "stern" }) },
  { id: "dishwasher", who: "dishwasher", clip: "shift", at: [-11.2, -12.85], yaw: PI, act: work({ tool: "brush", every: 1.1, lean: 0.3, path: [[0, [-11.3, 0.95, -13.4]], [0.25, [-11.22, 0.96, -13.46]], [0.5, [-11.14, 0.95, -13.4]], [0.75, [-11.22, 0.94, -13.34]]], other: { tool: "plate", at: [-11.2, 0.93, -13.4], dir: [-0.85, -0.2, 0.45], palm: [-0.1, 0.9, -0.3] }, mood: "bored" }) },

  { who: "Male_Adult_08", clip: "walkMan", outside: true, route: { points: [[-13, 14.2], [12, 14.2], [12, 16.2], [-13, 16.2]], start: 2 }, act: idle({}) },
  { who: "Female_Adult_07", clip: "walkWoman", outside: true, route: { points: [[13, 16.0], [-12, 16.0], [-12, 14.4], [13, 14.4]], start: 16 }, act: idle({}) },
  { who: "Business_Male_07", clip: "walkMan", outside: true, route: { points: [[-16, 15.2], [13, 15.2], [13, 16.6], [-16, 16.6]], start: 12 }, act: idle({ phone: true }) },
  { who: "Female_Adult_14", clip: "walkWoman", outside: true, route: { points: [[-20, 30.5], [12, 30.5], [12, 31.8], [-20, 31.8]], start: 8 }, act: idle({}) },
  { who: "Male_Adult_05", clip: "walkMan", outside: true, route: { points: [[14, 31.4], [-18, 31.4], [-18, 29.8], [14, 29.8]], start: 11 }, act: idle({}) },
  { who: "Male_Adult_14", clip: "walkHappy", outside: true, route: { points: [[15.2, 12], [15.2, -14], [17.2, -14], [17.2, 12]], start: 6 }, act: idle({}) },
];
