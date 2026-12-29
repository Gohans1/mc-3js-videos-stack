import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

import { poolOn } from "../contact";
import { dice, flock, fuse, lathe, mesh, place, pose, prop, rod, slab } from "../kit";
import { HALL, HERO_TABLE, TABLE_TOP, type V3 } from "../layout";
import type { Materials } from "../materials";
import type { Tableware } from "../tableware";

export interface Seat {
  id: string;
  at: [number, number];
  yaw: number;
  kind: "chair" | "booth";
  table: string;
}
export interface Table {
  id: string;
  at: [number, number];
  w: number;
  d: number;
}

const FACE = { east: Math.PI / 2, west: -Math.PI / 2, south: 0, north: Math.PI } as const;

export function bench(m: Materials, w: number, leather: THREE.Material, h = 1.08) {
  const g = new THREE.Group();
  slab(w, 0.3, 0.56, m.walnut, [0, 0.04, 0], g, 0.006);
  slab(w - 0.04, 0.04, 0.46, m.blackMatte, [0, 0, -0.02], g, 0.004);
  slab(w - 0.01, 0.15, 0.56, leather, [0, 0.33, 0.01], g, 0.05);
  slab(w, h - 0.32, 0.06, m.walnut, [0, 0.32, -0.31], g, 0.01);
  const n = Math.max(3, Math.round(w / 0.145));
  const pitch = w / n;
  for (let i = 0; i < n; i++) {
    const back = mesh(new THREE.CapsuleGeometry(pitch * 0.53, h - 0.62, 5, 12), leather, [-w / 2 + (i + 0.5) * pitch, 0.47 + (h - 0.5) / 2, -0.245], g);
    back.scale.z = 0.75;
    back.rotation.x = -0.07;
  }
  slab(w + 0.02, 0.03, 0.12, m.walnut, [0, h, -0.3], g, 0.008);
  return g;
}

export function foldedNapkin(w: number, l: number) {
  const layers = 4;
  const g = new THREE.BoxGeometry(w, 0.012, l, 18, layers, 30);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const [u, v] = [(2 * p.getX(i)) / w, (2 * p.getZ(i)) / l];
    const level = Math.round((p.getY(i) / 0.012 + 0.5) * layers);
    const soft = 1 - 0.55 * Math.max(Math.abs(u) ** 14, Math.abs(v) ** 18);
    const wave = 0.0011 * Math.sin(u * 3.1 + v * 4.3) + 0.0008 * Math.sin(v * 9 - u * 2);
    const inset = (level % 2 ? 0.0012 : 0) + 0.0007 * level;
    p.setXYZ(i, p.getX(i) * (1 - inset / w), (level / layers) * 0.0115 * soft + (level ? wave * (level / layers) : 0), p.getZ(i) * (1 - inset / l));
  }
  g.computeVertexNormals();
  return g;
}

export function pendant(m: Materials) {
  const g = new THREE.Group();
  g.name = "Pendant";
  rod([0, 0, 0], [0, -1.65, 0], 0.005, m.blackMatte, g, 6);
  mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 20), m.brass, [0, -0.015, 0], g);
  const shade = lathe([[0, 0.15], [0.046, 0.13], [0.122, 0.062], [0.155, 0], [0.16, 0], [0.13, 0.07], [0.055, 0.14], [0.045, 0.19], [0.03, 0.2], [0, 0.202]], m.brass, 36);
  shade.position.y = -1.85;
  g.add(shade);
  mesh(new THREE.SphereGeometry(0.05, 20, 14), m.bulb, [0, -1.8, 0], g).castShadow = false;
  return g;
}

const PALETTES = [
  ["#e7dcc8", "#a65a3a", "#3f5a45", "#d9a45c"],
  ["#e4d8c6", "#2f4a44", "#c98a5a", "#8f3f2a"],
  ["#ebe2d2", "#c77c4e", "#6d7f5c", "#3a3f3d"],
  ["#e2d6c0", "#7a3b2a", "#d8b27a", "#4c6354"],
] as const;
export function picture(m: Materials, at: V3, n: number) {
  const [w, h] = [0.95, 1.2];
  const roll = dice(n * 13 + 5);
  const [paper, ...inks] = PALETTES[n % PALETTES.length]!;
  const map = createCanvasTexture(
    w,
    h,
    (ctx, W, H) => {
      ctx.fillStyle = paper;
      ctx.fillRect(0, 0, W, H);
      inks.forEach((ink, i) => {
        ctx.fillStyle = ink;
        const [x, r] = [W * (0.3 + 0.2 * i) + roll.span(-0.05, 0.05) * W, W * (0.24 - i * 0.04)];
        const y = H * (0.42 + 0.16 * i);
        ctx.beginPath();
        ctx.arc(x, y, r, Math.PI, 0);
        ctx.lineTo(x + r, H * (0.8 - 0.05 * i));
        ctx.lineTo(x - r, H * (0.8 - 0.05 * i));
        ctx.fill();
      });
      ctx.beginPath();
      ctx.arc(W * 0.7, H * 0.22, W * 0.1, 0, 7);
      ctx.fill();
      for (let i = 0; i < 9000; i++) {
        ctx.fillStyle = i % 2 ? "rgba(255,255,255,0.05)" : "rgba(40,25,10,0.05)";
        ctx.fillRect(roll() * W, roll() * H, 2, 2);
      }
    },
    { pxPerM: 700 },
  );
  const print = new THREE.MeshStandardMaterial({ map, roughness: 0.75 });
  print.name = `print ${n}`;
  const g = new THREE.Group();
  slab(w + 0.2, h + 0.2, 0.02, m.linen, [0, -0.1, 0], g, 0.002);
  for (const s of [-1, 1]) slab(0.025, h + 0.25, 0.04, m.walnut, [s * (w / 2 + 0.1125), -0.125, 0.005], g, 0.003);
  for (const y of [-0.125, h + 0.1]) slab(w + 0.25, 0.025, 0.04, m.walnut, [0, y, 0.005], g, 0.003);
  mesh(new THREE.PlaneGeometry(w, h), print, [0, h / 2, 0.0115], g);
  const out = fuse(g, "Picture");
  out.position.set(...at);
  out.rotation.y = Math.PI / 2;
  return out;
}

const PACK = "models/furniture/chair-pack.glb";
export const FURNITURE_PROPS = {
  leatherChair: () => prop(PACK, { keep: (n) => n === "re_chair_10", turn: [0, Math.PI, 0], tall: 0.84 }),
  bentwoodChair: () => prop("models/furniture/chair-classic.glb", { tall: 0.9 }),
  tallPlant: () => prop("models/potted_plant_01/potted_plant_01_1k.gltf", { tall: 1.45 }),
  leafPlant: () => prop("models/potted_plant_02/potted_plant_02_1k.gltf", { tall: 0.8 }),
  tinyPlant: () => prop("models/potted_plant_04/potted_plant_04_1k.gltf", { tall: 0.17 }),
  palm: () => prop("models/plants/tropical.glb", { keep: (n) => n.startsWith("SM_MZRa_Palm_B081"), tall: 2.1 }),
};

export function pedestalTable(m: Materials) {
  const pedestal = new THREE.Group();
  slab(0.796, 0.034, 0.796, m.walnut, [0, TABLE_TOP - 0.034, 0], pedestal, 0.008);
  slab(0.46, 0.012, 0.46, m.black, [0, TABLE_TOP - 0.046, 0], pedestal, 0.003);
  rod([0, 0.02, 0], [0, TABLE_TOP - 0.04, 0], 0.034, m.black, pedestal, 20);
  slab(0.44, 0.016, 0.44, m.black, [0, 0, 0], pedestal, 0.006);
  return fuse(pedestal, "Table");
}

export function boothTable(m: Materials, into: THREE.Object3D, x: number, z: number) {
  slab(1.34, 0.035, 0.7, m.walnut, [x, TABLE_TOP - 0.035, z], into, 0.012);
  rod([x, 0.02, z], [x, TABLE_TOP - 0.03, z], 0.035, m.black, into, 16);
  mesh(new THREE.CylinderGeometry(0.24, 0.25, 0.02, 32), m.black, [x, 0.01, z], into);
}

export function cruet(m: Materials) {
  const g = new THREE.Group();
  mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.07, 16), m.china, [-0.026, 0.035, 0], g);
  mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.07, 16), m.blackChina, [0.026, 0.035, 0], g);
  slab(0.1, 0.1, 0.05, m.black, [0, 0, 0.06], g, 0.006);
  slab(0.085, 0.11, 0.035, m.linen, [0, 0.004, 0.06], g, 0.004);
  return fuse(g);
}

export function placeSetting(m: Materials, ware: Tableware) {
  const setting = new THREE.Group();
  mesh(foldedNapkin(0.112, 0.215), m.linen, [0, 0, 0], setting);
  for (const [piece, x, turn] of [[ware.fork, -0.03, 0.02], [ware.knife, 0.004, -0.015], [ware.spoon, 0.034, 0.01]] as const) place(piece, setting, [x, 0.0125, 0.002], turn);
  return fuse(setting, "Setting");
}

export function wallLamp(m: Materials, still: THREE.Object3D, lights: THREE.Object3D, z: number) {
  slab(0.03, 0.22, 0.09, m.brass, [HALL.x0 + 0.015, 1.9, z], still, 0.004);
  rod([HALL.x0 + 0.02, 2.0, z], [HALL.x0 + 0.13, 2.04, z], 0.009, m.brass, still);
  mesh(new THREE.CylinderGeometry(0.05, 0.075, 0.17, 32, 1, true), m.lampshade, [HALL.x0 + 0.14, 2.12, z], still).castShadow = false;
  mesh(new THREE.SphereGeometry(0.032, 18, 12), m.bulb, [HALL.x0 + 0.14, 2.1, z], still).castShadow = false;
  const light = new THREE.PointLight("#ffc98c", 1.0, 2.4, 2);
  light.name = "Wall lamp";
  light.position.set(HALL.x0 + 0.3, 2.12, z);
  lights.add(light);
}

export function palmPot(material: THREE.Material, into: THREE.Object3D, x: number, z: number) {
  const pot = lathe([[0, 0], [0.2, 0], [0.24, 0.5], [0.25, 0.52], [0.225, 0.52], [0.21, 0.46], [0, 0.46]], material, 36);
  pot.position.set(x, 0, z);
  into.add(pot);
}

export function planter(m: Materials, into: THREE.Object3D, at: V3) {
  slab(0.4, 0.82, 2.6, m.oak, at, into, 0.01);
  slab(0.44, 0.03, 2.64, m.travertine, [at[0], 0.82, at[2]], into, 0.008);
}

export async function buildFurniture(m: Materials, ware: Tableware) {
  const group = new THREE.Group();
  group.name = "Dining room";
  const still = new THREE.Group();
  const [chair, bentwood, plantA, plantB, plantC, palm] = (await Promise.all(Object.values(FURNITURE_PROPS).map((load) => load()))) as [THREE.Group, THREE.Group, THREE.Group, THREE.Group, THREE.Group, THREE.Group];
  const table = pedestalTable(m);
  const seats: Seat[] = [];
  const tables: Table[] = [];
  const chairSpots: THREE.Matrix4[] = [];
  const woodSpots: THREE.Matrix4[] = [];
  const tableSpots: THREE.Matrix4[] = [];
  const seat = (table: string, n: number, at: [number, number], yaw: number, kind: Seat["kind"], style: "leather" | "wood" | "none" = "none") => {
    seats.push({ id: `${table}${"abcdef"[n]}`, at, yaw, kind, table });
    const spot = pose([at[0], 0, at[1]], [0, yaw, 0]);
    if (style === "leather") chairSpots.push(spot);
    if (style === "wood") woodSpots.push(spot);
  };
  const fourTop = (id: string, x: number, z: number, style: "leather" | "wood") => {
    tables.push({ id, at: [x, z], w: 1.6, d: 0.8 });
    tableSpots.push(pose([x - 0.4, 0, z]), pose([x + 0.4, 0, z]));
    seat(id, 0, [x - 0.4, z - 0.66], FACE.south, "chair", style);
    seat(id, 1, [x + 0.4, z - 0.66], FACE.south, "chair", style);
    seat(id, 2, [x - 0.4, z + 0.66], FACE.north, "chair", style);
    seat(id, 3, [x + 0.4, z + 0.66], FACE.north, "chair", style);
  };

  const [hx, hz] = HERO_TABLE.at;
  tables.push({ id: "hero", at: [hx, hz], w: 0.8, d: 1.6 });
  tableSpots.push(pose([hx, 0, hz - 0.4]), pose([hx, 0, hz + 0.4]));
  seat("hero", 0, [hx + 0.78, hz], FACE.west, "chair");
  chairSpots.push(pose([hx + 0.8, 0, hz], [0, FACE.west, 0], [1.42, 1, 1.12]));
  seat("hero", 1, [hx - 0.68, hz + 0.4], FACE.east, "chair", "leather");
  for (const [i, z] of [1.5, -0.9].entries()) {
    const id = `r${i + 1}`;
    tables.push({ id, at: [9.9, z], w: 0.8, d: 0.8 });
    tableSpots.push(pose([9.9, 0, z]));
    seat(id, 0, [10.56, z], FACE.west, "chair", "leather");
    seat(id, 1, [9.24, z], FACE.east, "chair", "leather");
  }

  for (let i = 0; i < 5; i++) {
    const z = -1.6 + i * 2.06;
    const id = `b${i + 1}`;
    const x = 12.82;
    for (const s of [-1, 1]) {
      const b = bench(m, 1.5, i % 2 ? m.terracotta : m.green);
      b.position.set(x, 0, z + s * 0.72);
      b.rotation.y = s < 0 ? 0 : Math.PI;
      still.add(b);
      seat(id, s < 0 ? 0 : 2, [x - 0.32, z + s * 0.62], s < 0 ? FACE.south : FACE.north, "booth");
      seat(id, s < 0 ? 1 : 3, [x + 0.36, z + s * 0.62], s < 0 ? FACE.south : FACE.north, "booth");
    }
    tables.push({ id, at: [x, z], w: 1.3, d: 0.7 });
    boothTable(m, still, x, z);
  }

  const wallBench = bench(m, 12.2, m.green, 1.12);
  wallBench.position.set(HALL.x0 + 0.36, 0, 6.5);
  wallBench.rotation.y = Math.PI / 2;
  still.add(wallBench);
  for (let i = 0; i < 7; i++) {
    const z = 1.1 + i * 1.78;
    const id = `w${i + 1}`;
    tables.push({ id, at: [-12.72, z], w: 0.8, d: 0.8 });
    tableSpots.push(pose([-12.72, 0, z]));
    seat(id, 0, [-13.5, z], FACE.east, "booth");
    seat(id, 1, [-12.04, z], FACE.west, "chair", "wood");
  }
  for (let i = 0; i < 4; i++) {
    const z = 1.3 + i * 2.75;
    fourTop(`c${i + 1}`, -9.9, z, "leather");
    if (i < 4) fourTop(`d${i + 1}`, -7.3, z + 0.0, "leather");
  }
  group.add(flock(chair, chairSpots, "Leather chairs"), flock(bentwood, woodSpots, "Bentwood chairs"), flock(table, tableSpots, "Tables"));

  const lampSpots: THREE.Matrix4[] = [];
  for (const t of tables) {
    const long = Math.max(t.w, t.d) > 1.45;
    const along = t.w >= t.d ? 0 : 1;
    for (const k of long ? [-0.4, 0.4] : [0]) lampSpots.push(pose([t.at[0] + (along ? 0 : k), HALL.h, t.at[1] + (along ? k : 0)]));
  }
  const lampshades = flock(fuse(pendant(m)), lampSpots, "Pendants");
  for (const o of lampshades.children) o.castShadow = false;
  group.add(lampshades);
  poolOn(group, "Lamplight on the tables", 0.75, tables.map((t) => ({ at: [t.at[0], TABLE_TOP + 0.0078, t.at[1]], w: t.w * 1.12, d: t.d * 1.12 })), "#ffd9ab");

  const settle = new THREE.Group();
  settle.add(flock(cruet(m), tables.map((t) => pose([t.at[0] + (t.id[0] === "b" ? 0.52 : 0), TABLE_TOP, t.at[1] + (t.id[0] === "b" ? 0 : t.d > 1 ? 0.62 : t.w > 1 ? 0 : 0.28)], [0, t.id[0] === "b" ? FACE.east : 0, 0])), "Condiments"));
  group.add(settle);

  const setting = placeSetting(m, ware);
  const places = seats
    .filter((one) => one.table !== "hero")
    .map((one) => {
      const t = tables.find((x) => x.id === one.table)!;
      const [sx, sz] = [Math.sin(one.yaw), Math.cos(one.yaw)];
      const edge = Math.abs(sx) > 0.5 ? Math.abs(t.at[0] - one.at[0]) - t.w / 2 : Math.abs(t.at[1] - one.at[1]) - t.d / 2;
      const right = [-sz, sx] as const;
      return pose([one.at[0] + sx * (edge + 0.15) + right[0] * 0.215, TABLE_TOP, one.at[1] + sz * (edge + 0.15) + right[1] * 0.215], [0, one.yaw + Math.PI, 0]);
    });
  group.add(flock(setting, places, "Napkins and cutlery"));

  for (const [i, z] of [0.4, 3.9, 7.4, 10.9].entries()) group.add(picture(m, [HALL.x0 + 0.035, 2.05, z], i));
  for (const z of [2.15, 5.65, 9.15]) wallLamp(m, still, group, z);

  const roll = dice(6);
  for (const [x, z] of [[-5.35, 10.9], [-5.35, 5.4], [8.42, 8.0], [13.3, 12.3], [-13.4, 12.4], [13.4, -4.4], [-4.75, -2.3]] as const) {
    palmPot(x > 0 ? m.blackChina : m.china, still, x, z);
    place(palm, group, [x, 0.42, z], roll() * 6, roll.span(0.85, 1.05));
  }
  for (const z of [3.0, 7.9]) {
    const at: V3 = [-5.35, 0, z];
    planter(m, still, at);
    for (let i = 0; i < 4; i++) place(i % 2 ? plantA : plantB, group, [at[0], 0.84, at[2] - 0.95 + i * 0.63], roll() * 6, i % 2 ? 0.52 : 0.72);
  }
  for (const t of tables.filter((_, i) => i % 3 === 1)) place(plantC, group, [t.at[0] + 0.12, TABLE_TOP, t.at[1] + (t.d > 1 ? 0.5 : 0.18)], 0, 0.8);
  group.add(fuse(still, "Booths"));
  return { group, seats, tables };
}
