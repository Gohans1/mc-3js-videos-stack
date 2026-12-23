import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

import { dice, type Dice, fuse, lathe, mesh, pane, rod, slab } from "../kit";
import { BACK_OF_HOUSE_Z, type V3 } from "../layout";
import type { Materials } from "../materials";
import { say } from "../words";

const LINE_Z = -7.85;
const AISLE_Z = -6.7;

export function kitchenMat() {
  const pitch = 0.038;
  const size = pitch * 4;
  const draw = (paint: (ctx: CanvasRenderingContext2D, r: number, x: number, y: number) => void, ground: string) => {
    const t = createCanvasTexture(
      size,
      size,
      (ctx, w, h) => {
        ctx.fillStyle = ground;
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) paint(ctx, (w / size) * 0.0105, (w * (i + 0.5)) / 4, (h * (k + 0.5)) / 4);
      },
      { pxPerM: 3400 },
    );
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / size, 1 / size);
    t.anisotropy = 8;
    return t;
  };
  const round = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 7);
    ctx.fill();
  };
  const map = draw((ctx, r, x, y) => {
    round(ctx, x, y, r * 1.12, "#232323");
    round(ctx, x, y, r, "#2b211d");
    round(ctx, x + r * 0.1, y + r * 0.16, r * 0.9, "#0b0908");
  }, "#191919");
  map.colorSpace = THREE.SRGBColorSpace;
  const bump = draw((ctx, r, x, y) => {
    for (let i = 0; i < 6; i++) round(ctx, x, y, r * (1.2 - i * 0.04), `rgb(${[200, 160, 120, 80, 40, 0][i]},0,0)`);
  }, "#ffffff");
  bump.colorSpace = THREE.NoColorSpace;
  const mat = new THREE.MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 2, roughness: 0.78 });
  mat.name = "kitchen mat";
  return mat;
}

const WALL = BACK_OF_HOUSE_Z;
const SHELF = { x0: 0.25, x1: 6.35, y: 1.74, d: 0.3 };
const SHELF_TOP = SHELF.y + 0.025;
const RAIL_Y = SHELF.y - 0.06;
const RAIL_Z = WALL + SHELF.d - 0.05;

const placeAt = (g: THREE.Object3D, o: THREE.Object3D, p: V3, turn: V3 = [0, 0, 0]) => {
  o.position.set(...p);
  o.rotation.set(...turn);
  g.add(o);
  return o;
};

export function utensilShelf(m: Materials, g: THREE.Object3D) {
  const shelf = SHELF;
  const wall = WALL;
  slab(shelf.x1 - shelf.x0, 0.025, shelf.d, m.steel, [(shelf.x0 + shelf.x1) / 2, shelf.y, wall + shelf.d / 2], g, 0.004);
  for (let x = shelf.x0 + 0.15; x < shelf.x1; x += 1.45) slab(0.025, 0.16, 0.24, m.steel, [x, shelf.y - 0.16, wall + 0.12], g, 0.004);
  rod([shelf.x0, RAIL_Y, RAIL_Z], [shelf.x1, RAIL_Y, RAIL_Z], 0.008, m.chrome, g);
}

export const kitchenTools = (m: Materials) => ({
  ladle: () => {
    const t = new THREE.Group();
    rod([0, 0, 0], [0, -0.3, 0], 0.0045, m.chrome, t, 8);
    const bowl = lathe([[0, 0], [0.028, 0.006], [0.042, 0.026], [0.045, 0.045], [0.042, 0.045], [0.026, 0.01], [0, 0.004]], m.chrome, 20);
    bowl.position.set(0, -0.335, 0.03);
    t.add(bowl);
    return t;
  },
  turner: () => {
    const t = new THREE.Group();
    rod([0, 0, 0], [0, -0.11, 0], 0.011, m.blackMatte, t, 10);
    rod([0, -0.11, 0], [0, -0.22, 0], 0.005, m.chrome, t, 8);
    slab(0.08, 0.12, 0.002, m.chrome, [0, -0.34, 0], t, 0.001);
    return t;
  },
  whisk: () => {
    const t = new THREE.Group();
    rod([0, 0, 0], [0, -0.13, 0], 0.009, m.chrome, t, 10);
    for (let i = 0; i < 5; i++) {
      const loop = mesh(new THREE.TorusGeometry(0.032, 0.0012, 5, 28), m.chrome, [0, -0.215, 0], t);
      loop.scale.y = 2.6;
      loop.rotation.y = (i * Math.PI) / 5;
    }
    return t;
  },
  skimmer: () => {
    const t = new THREE.Group();
    rod([0, 0, 0], [0, -0.26, 0], 0.005, m.chrome, t, 8);
    mesh(new THREE.TorusGeometry(0.055, 0.003, 8, 32), m.chrome, [0, -0.315, 0], t);
    for (let i = -4; i <= 4; i++) {
      const half = Math.sqrt(0.055 ** 2 - (i * 0.012) ** 2);
      rod([i * 0.012, -0.315 - half, 0], [i * 0.012, -0.315 + half, 0], 0.0008, m.chrome, t, 5);
      rod([-half, -0.315 + i * 0.012, 0], [half, -0.315 + i * 0.012, 0], 0.0008, m.chrome, t, 5);
    }
    return t;
  },
  pan: () => {
    const t = new THREE.Group();
    rod([0, 0, 0], [0, -0.17, 0.008], 0.009, m.blackMatte, t, 10);
    const dish = lathe([[0, 0], [0.095, 0], [0.12, 0.035], [0.116, 0.035], [0.092, 0.005], [0, 0.005]], m.black, 36);
    dish.rotation.x = Math.PI / 2;
    dish.position.set(0, -0.285, 0);
    t.add(dish);
    return t;
  },
});

export function spiceTub(m: Materials, g: THREE.Object3D, x: number, colour: THREE.Material) {
  const t = new THREE.Group();
  t.add(lathe([[0, 0], [0.05, 0], [0.058, 0.13], [0, 0.13]], m.white, 28));
  const lid = lathe([[0, 0.13], [0.061, 0.13], [0.061, 0.145], [0, 0.145]], colour, 28);
  t.add(lid);
  placeAt(g, t, [x, SHELF_TOP, WALL + 0.14]);
}

export function panStack(m: Materials, g: THREE.Object3D, roll: Dice, x: number, n: number, w = 0.33) {
  for (let i = 0; i < n; i++) {
    const y = SHELF_TOP + i * 0.022;
    slab(w, 0.005, 0.26, m.steel, [x + roll.span(-0.004, 0.004), y + 0.017, WALL + 0.15], g, 0.002);
    slab(w - 0.03, 0.018, 0.23, m.steel, [x, y, WALL + 0.15], g, 0.004);
  }
}

export function sauceTube(g: THREE.Object3D, x: number, z: number, colour: string) {
  const liquid = new THREE.MeshStandardMaterial({ color: colour, roughness: 0.4 });
  liquid.name = `sauce ${colour}`;
  placeAt(g, lathe([[0, 0], [0.027, 0], [0.029, 0.01], [0.029, 0.125], [0.02, 0.14], [0.006, 0.16], [0.003, 0.185], [0, 0.185]], liquid, 22), [x, SHELF_TOP, z]);
}

export function orderRails(m: Materials, g: THREE.Object3D, roll: Dice) {
  const orders = [
    ["TABLE 12", "2 RIBEYE MR", "1 BEEF RIBS", "3 SAUSAGE", "1 PRAWN", "NO ONION", "", "REFILL HOT 4"],
    ["TABLE 4", "1 TOMAHAWK", "2 CHICKEN", "1 KIDS PASTA", "", "ALLERGY: NUTS"],
    ["TABLE 7", "4 RIBEYE M", "2 GREEN BEANS", "", "REFILL ISLAND 2", "RUSH"],
    ["TABLE 21", "1 SALMON", "1 GARLIC PRAWN", "2 SAUSAGE", "SAUCE ON SIDE"],
  ].map(([table, ...lines]) => createCanvasTexture(
    0.075,
    0.17,
    (ctx, w, h) => {
      ctx.fillStyle = "#f3f1ea";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#2a2a2c";
      ctx.font = `700 ${h * 0.085}px "Courier New", monospace`;
      ctx.fillText(say(table!), w * 0.1, h * 0.12);
      ctx.font = `${h * 0.062}px "Courier New", monospace`;
      lines.forEach((line, i) => ctx.fillText(say(line), w * 0.1, h * (0.24 + i * 0.095)));
    },
    { pxPerM: 2400 },
  )).map((map, i) => {
    const paper = new THREE.MeshStandardMaterial({ map, roughness: 0.9, side: THREE.DoubleSide });
    paper.name = `order slip ${i}`;
    return paper;
  });
  for (const x0 of [1.6, 7.0]) {
    const y = 2.3;
    const z = -5.22;
    slab(1.5, 0.035, 0.02, m.steel, [x0 + 0.75, y, z], g, 0.006);
    for (const x of [x0 + 0.08, x0 + 1.42]) rod([x, y + 0.03, z], [x, 2.72, z], 0.006, m.brass, g);
    for (let x = x0 + 0.1, i = 0; x < x0 + 1.42; x += 0.085 + (roll() < 0.35 ? 0.11 : 0), i++) {
      const p = mesh(new THREE.PlaneGeometry(0.075, 0.17), roll.pick(orders), [x, y - 0.075, z + 0.012], g);
      p.rotation.set(roll.span(-0.06, 0.1), roll.span(-0.15, 0.15), roll.span(-0.03, 0.03));
    }
  }
}

export function doubleOven(m: Materials, g: THREE.Object3D, x: number) {
  const w = 0.86;
  const z = LINE_Z - 0.06;
  slab(w - 0.06, 0.16, 0.7, m.blackMatte, [x, 0, z], g);
  for (const y of [0.16, 0.98]) {
    slab(w, 0.8, 0.78, m.applianceSteel, [x, y, z], g, 0.012);
    slab(w - 0.22, 0.6, 0.02, m.black, [x - 0.08, y + 0.1, z + 0.39], g, 0.01);
    pane(w - 0.34, 0.46, m.glass, [x - 0.08, y + 0.4, z + 0.404], [0, 0, 0], g);
    slab(w - 0.36, 0.012, 0.004, m.warmGlow, [x - 0.08, y + 0.6, z + 0.4], g, 0.001);
    for (let i = 0; i < 4; i++) slab(w - 0.36, 0.006, 0.004, m.steel, [x - 0.08, y + 0.2 + i * 0.095, z + 0.4], g, 0.001);
    rod([x + w / 2 - 0.17, y + 0.18, z + 0.44], [x + w / 2 - 0.17, y + 0.62, z + 0.44], 0.012, m.blackMatte, g);
    slab(0.1, 0.62, 0.006, m.black, [x + w / 2 - 0.07, y + 0.09, z + 0.39], g, 0.004);
    slab(0.07, 0.045, 0.004, m.panel, [x + w / 2 - 0.07, y + 0.6, z + 0.394], g, 0.002);
    for (const k of [0.2, 0.32, 0.44]) mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.02, 24).rotateX(Math.PI / 2), m.chrome, [x + w / 2 - 0.07, y + k, z + 0.4], g);
  }
}

export function crate(g: THREE.Object3D, x: number, y: number, z: number, colour: THREE.Material, yaw = 0) {
  const at = (o: THREE.Object3D, p: V3, turn: V3 = [0, 0, 0]) => placeAt(g, o, p, turn);
  const c = new THREE.Group();
  slab(0.56, 0.02, 0.36, colour, [0, 0, 0], c, 0.004);
  for (const s of [-1, 1]) {
    slab(0.56, 0.055, 0.016, colour, [0, 0.02, s * 0.172], c, 0.004);
    slab(0.56, 0.05, 0.02, colour, [0, 0.19, s * 0.172], c, 0.004);
    slab(0.016, 0.22, 0.36, colour, [s * 0.272, 0.02, 0], c, 0.004);
    for (let i = -4; i <= 4; i++) slab(0.018, 0.12, 0.014, colour, [i * 0.062, 0.072, s * 0.172], c, 0.003);
  }
  at(c, [x, y, z], [0, yaw, 0]);
}

export function trayRack(m: Materials, g: THREE.Object3D, x: number, z: number) {
  for (const sx of [-0.24, 0.24]) for (const sz of [-0.3, 0.3]) {
    rod([x + sx, 0.1, z + sz], [x + sx, 1.75, z + sz], 0.012, m.steel, g);
    mesh(new THREE.SphereGeometry(0.045, 14, 10), m.rubber, [x + sx, 0.05, z + sz], g);
  }
  for (let i = 0; i < 12; i++) slab(0.45, 0.014, 0.62, i % 3 ? m.steel : m.linen, [x, 0.22 + i * 0.125, z], g, 0.005);
  slab(0.5, 0.014, 0.64, m.steel, [x, 1.75, z], g, 0.004);
}

export function wheelieBin(g: THREE.Object3D, x: number, z: number, colour: THREE.Material) {
  const at = (o: THREE.Object3D, p: V3, turn: V3 = [0, 0, 0]) => placeAt(g, o, p, turn);
  at(lathe([[0, 0], [0.2, 0], [0.235, 0.62], [0.25, 0.64], [0.25, 0.67], [0.1, 0.71], [0, 0.71]], colour, 36), [x, 0, z]);
}

export function floorMat(m: Materials, g: THREE.Object3D, mat: THREE.Material, x: number) {
  slab(1.5, 0.006, 0.84, m.rubber, [x, 0, AISLE_Z], g, 0.003);
  slab(1.43, 0.014, 0.77, mat, [x, 0, AISLE_Z], g, 0.005);
}

export function floorDrain(m: Materials, g: THREE.Object3D, x: number) {
  slab(0.3, 0.004, 0.3, m.chrome, [x, 0, AISLE_Z], g, 0.001);
  for (let i = -5; i <= 5; i++) slab(0.012, 0.002, 0.25, m.blackMatte, [x + i * 0.024, 0.003, AISLE_Z], g, 0.0005);
}

export function ingredientBin(m: Materials, g: THREE.Object3D, x: number) {
  slab(0.42, 0.46, 0.36, m.white, [x, 0.02, -10.6], g, 0.02);
  slab(0.44, 0.03, 0.38, m.white, [x, 0.48, -10.6], g, 0.01);
}

export function dressKitchen(m: Materials) {
  const g = new THREE.Group();
  const roll = dice(31);
  const at = (o: THREE.Object3D, p: V3, turn: V3 = [0, 0, 0]) => {
    o.position.set(...p);
    o.rotation.set(...turn);
    g.add(o);
    return o;
  };
  const wall = BACK_OF_HOUSE_Z;

  utensilShelf(m, g);

  const shelf = SHELF;
  const tools = kitchenTools(m);
  const order = ["pan", "pan", "ladle", "ladle", "skimmer", "turner", "whisk"] as const;
  for (let i = 0, x = shelf.x0 + 0.2; x < shelf.x1 - 0.1; i++) {
    const kind = order[i % order.length]!;
    const wide = kind === "pan" ? 0.13 : 0.075;
    x += wide;
    at(tools[kind](), [x, RAIL_Y, RAIL_Z], [0, kind === "pan" ? 0 : roll.span(-0.5, 0.5), roll.span(-0.04, 0.04)]);
    x += wide + 0.02;
  }

  const top = shelf.y + 0.025;
  panStack(m, g, roll, 0.55, 8);
  panStack(m, g, roll, 0.95, 5);
  for (const [i, x] of [1.4, 1.55, 1.7, 1.85].entries()) spiceTub(m, g, x, [m.red, m.green, m.white, m.red][i]!);
  for (const [i, x] of [2.1, 2.18, 2.26, 2.34].entries()) sauceTube(g, x, wall + 0.2 - (i % 2) * 0.05, ["#8d1a12", "#d8a21c", "#e9e2c8", "#3a1c10"][i]!);
  panStack(m, g, roll, 2.75, 10);
  for (const x of [3.2, 3.36, 3.52]) spiceTub(m, g, x, m.green);
  panStack(m, g, roll, 3.95, 6, 0.4);
  at(lathe([[0, 0], [0.11, 0], [0.115, 0.2], [0.12, 0.205], [0, 0.205]], m.steel, 36), [4.45, top, wall + 0.15]);
  at(lathe([[0, 0], [0.085, 0], [0.09, 0.16], [0.094, 0.165], [0, 0.165]], m.steel, 36), [4.72, top, wall + 0.15]);
  for (const x of [5.1, 5.25, 5.4]) spiceTub(m, g, x, m.red);
  panStack(m, g, roll, 5.85, 9);

  orderRails(m, g, roll);

  doubleOven(m, g, -5.0);

  const mat = kitchenMat();
  for (const x of [-3.4, -1.75, 1.15, 2.85, 5.4, 7.3]) floorMat(m, g, mat, x);
  for (const x of [-0.3, 4.15, 8.8]) floorDrain(m, g, x);

  const blue = new THREE.MeshStandardMaterial({ color: "#2d5f93", roughness: 0.55 });
  blue.name = "blue crate";
  const grey = new THREE.MeshStandardMaterial({ color: "#74787b", roughness: 0.6 });
  grey.name = "grey crate";
  for (let i = 0; i < 5; i++) crate(g, -6.6, i * 0.242, -9.3, i % 2 ? grey : blue, roll.span(-0.05, 0.05));
  for (let i = 0; i < 3; i++) crate(g, -5.9, i * 0.242, -9.35, blue, roll.span(-0.06, 0.06));
  for (let i = 0; i < 4; i++) crate(g, 9.4, i * 0.242, -10.6, i % 2 ? blue : grey, Math.PI / 2 + roll.span(-0.05, 0.05));

  trayRack(m, g, -6.0, LINE_Z);
  trayRack(m, g, 5.95, -9.4);
  wheelieBin(g, 9.75, -6.15, grey);
  wheelieBin(g, -4.4, -6.1, grey);
  for (const x of [-1.2, -0.6, 0.0]) ingredientBin(m, g, x);

  const glow = new THREE.PointLight("#ff7a3a", 0.45, 2.2, 2);
  glow.name = "Grill glow";
  glow.position.set(1.15, 1.3, LINE_Z + 0.2);
  const out = fuse(g, "Kitchen dressing");
  out.add(glow);
  return out;
}
