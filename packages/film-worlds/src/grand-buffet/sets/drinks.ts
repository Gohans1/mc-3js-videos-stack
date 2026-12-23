import { createCanvasTexture } from "film-stage/canvas";
import * as THREE from "three";

import { glowOn } from "../contact";
import { dice, flock, fuse, lathe, mesh, pane, place, pose, prop, rod, sign, slab } from "../kit";
import type { Materials } from "../materials";
import { spill } from "./counter";
import { liveBoard } from "./signs";
import { say } from "../words";

const TOP = 0.9;

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
const around = (metres: number) => 2 * Math.PI * metres;
const shade = (ctx: CanvasRenderingContext2D, h: number, stops: string[]) => {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  return g;
};
const disc = (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string) => {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 7);
  ctx.fill();
};
function wheel(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rind: string, flesh: string, turn = 0) {
  disc(ctx, x, y, r, rind);
  disc(ctx, x, y, r * 0.9, "#f7efcf");
  ctx.fillStyle = flesh;
  for (let i = 0; i < 9; i++) {
    const a = turn + (i / 9) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a + 0.35) * r * 0.08, y + Math.sin(a + 0.35) * r * 0.08);
    ctx.arc(x, y, r * 0.84, a + 0.05, a + 0.64);
    ctx.closePath();
    ctx.fill();
  }
}
const beads = (ctx: CanvasRenderingContext2D, w: number, h: number, seed: number) => {
  const roll = dice(seed);
  for (let i = 0; i < 70; i++) disc(ctx, roll() * w, roll() * h, h * roll.span(0.003, 0.012), `rgba(255,255,255,${roll.span(0.08, 0.32).toFixed(2)})`);
};
const word = (ctx: CanvasRenderingContext2D, text: string, x: number, y: number, px: number, ink: string, opts: { font?: string; edge?: string; width?: number } = {}) => {
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = opts.font?.replace("$", `${px}px`) ?? `900 italic ${px}px Arial`;
  if (opts.edge) {
    ctx.strokeStyle = opts.edge;
    ctx.lineWidth = px * 0.12;
    ctx.lineJoin = "round";
    ctx.strokeText(say(text), x, y, opts.width);
  }
  ctx.fillStyle = ink;
  ctx.fillText(say(text), x, y, opts.width);
};

const LABELS = {
  sevenUp: (ctx, w, h) => {
    ctx.fillStyle = shade(ctx, h, ["#0a5a2c", "#12a04c", "#0f8a41", "#064a24"]);
    ctx.fillRect(0, 0, w, h);
    beads(ctx, w, h, 5);
    for (const x of [0.25, 0.75]) {
      wheel(ctx, w * x - h * 0.2, h * 0.84, h * 0.15, "#b9cf2a", "#dbe66a", 0.2);
      wheel(ctx, w * x + h * 0.22, h * 0.9, h * 0.13, "#e2c81e", "#f3e36a", 0.5);
      disc(ctx, w * x + h * 0.15, h * 0.42, h * 0.205, "#f5f7f2");
      disc(ctx, w * x + h * 0.15, h * 0.42, h * 0.185, "#d3251c");
      word(ctx, "UP", w * x + h * 0.16, h * 0.43, h * 0.2, "#ffffff", { font: "900 $ Arial" });
      word(ctx, "7", w * x - h * 0.16, h * 0.4, h * 0.62, "#ffffff", { edge: "#07502a" });
      word(ctx, "LEMON LIME SODA", w * x, h * 0.7, h * 0.055, "#eaf6d0", { font: "700 $ Arial" });
    }
  },
  orange: (ctx, w, h) => {
    ctx.fillStyle = shade(ctx, h, ["#c9500a", "#f58a13", "#ee7a0c", "#b94706"]);
    ctx.fillRect(0, 0, w, h);
    beads(ctx, w, h, 9);
    for (const x of [0.25, 0.75]) {
      wheel(ctx, w * x, h * 0.68, h * 0.25, "#f2690a", "#ffab2e", 0.1);
      word(ctx, "Sunny", w * x, h * 0.2, h * 0.17, "#fff4d8", { edge: "#7c2d04" });
      word(ctx, "ORANGE", w * x, h * 0.37, h * 0.19, "#ffffff", { edge: "#7c2d04", width: w * 0.42 });
      word(ctx, "SPARKLING SODA", w * x, h * 0.95, h * 0.05, "#fff0d0", { font: "700 $ Arial" });
    }
  },
  orangeJuice: (ctx, w, h) => {
    ctx.fillStyle = "#f6f0dd";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#2f7d3a";
    ctx.fillRect(0, 0, w, h * 0.09);
    ctx.fillRect(0, h * 0.91, w, h * 0.09);
    for (const x of [0.25, 0.75]) {
      wheel(ctx, w * x, h * 0.72, h * 0.2, "#f08a10", "#ffb437");
      word(ctx, "Fresh", w * x, h * 0.21, h * 0.17, "#2f7d3a", { font: "italic 700 $ Georgia" });
      word(ctx, "ORANGE JUICE", w * x, h * 0.4, h * 0.13, "#c9570a", { font: "900 $ Arial", width: w * 0.42 });
    }
  },
  water: (ctx, w, h) => {
    ctx.fillStyle = shade(ctx, h, ["#1b5fa8", "#2f86cf", "#174f90"]);
    ctx.fillRect(0, 0, w, h);
    for (const x of [0.25, 0.75]) {
      ctx.fillStyle = "#e9f3fb";
      ctx.beginPath();
      ctx.moveTo(w * x - h * 0.5, h * 0.92);
      ctx.lineTo(w * x - h * 0.16, h * 0.58);
      ctx.lineTo(w * x - h * 0.02, h * 0.72);
      ctx.lineTo(w * x + h * 0.18, h * 0.52);
      ctx.lineTo(w * x + h * 0.52, h * 0.92);
      ctx.fill();
      word(ctx, "ALPINE", w * x, h * 0.25, h * 0.2, "#ffffff", { font: "900 $ Arial", width: w * 0.4 });
      word(ctx, "SPRING WATER", w * x, h * 0.43, h * 0.085, "#dcecf8", { font: "700 $ Arial", width: w * 0.4 });
    }
  },
} satisfies Record<string, Draw>;
function wrapLabel(name: keyof typeof LABELS, radius: number, height: number, surface: { roughness: number; metalness: number }) {
  const map = createCanvasTexture(around(radius), height, LABELS[name], { pxPerM: 2800 });
  const material = new THREE.MeshStandardMaterial({ map, ...surface });
  material.name = `label ${name}`;
  return mesh(new THREE.CylinderGeometry(radius, radius, height, 28, 1, true).rotateY(-Math.PI / 2), material);
}

export function drawnCan(m: Materials, label: keyof typeof LABELS) {
  const g = new THREE.Group();
  const wrap = wrapLabel(label, 0.033, 0.098, { roughness: 0.3, metalness: 0.35 });
  wrap.position.y = 0.059;
  g.add(wrap, lathe([[0.024, 0.004], [0.026, 0], [0.033, 0.01]], m.chrome, 28), lathe([[0.033, 0.108], [0.0275, 0.1165], [0.0275, 0.119], [0.0255, 0.119], [0.0245, 0.1165], [0, 0.1165]], m.chrome, 28));
  return fuse(g, `Can ${label}`);
}

export function bottle(m: Materials, label: keyof typeof LABELS, color: string, cap: string, clear = false) {
  const g = new THREE.Group();
  const liquid = new THREE.MeshStandardMaterial({ color, roughness: 0.12, transparent: clear, opacity: clear ? 0.45 : 1 });
  liquid.name = `${label} bottle`;
  const lid = new THREE.MeshStandardMaterial({ color: cap, roughness: 0.5 });
  lid.name = `${label} cap`;
  g.add(lathe([[0, 0], [0.03, 0], [0.034, 0.01], [0.034, 0.13], [0.026, 0.165], [0.014, 0.195], [0.013, 0.212]], liquid, 24));
  mesh(new THREE.CylinderGeometry(0.0155, 0.0155, 0.018, 18), lid, [0, 0.214, 0], g);
  const wrap = wrapLabel(label, 0.0345, 0.066, { roughness: 0.45, metalness: 0 });
  wrap.position.y = 0.082;
  g.add(wrap);
  return fuse(g, label);
}

export function tumbler(m: Materials, drink?: { color: string; level: number; opacity?: number }, h = 0.14) {
  const g = new THREE.Group();
  g.name = "Glass";
  const r = 0.036;
  const foot = 0.011;
  const side = lathe([[r * 0.83, foot * 0.5], [r, h - 0.001]], m.tumblerGlass, 40);
  const lip = lathe([[r * 0.955, h - 0.0045], [r * 0.95, h - 0.0012], [r * 0.975, h], [r, h - 0.0012], [r * 1.002, h - 0.0045]], m.tumblerEdge, 40);
  const base = lathe([[0, 0.0008], [r * 0.74, 0.0004], [r * 0.81, 0.0022], [r * 0.835, foot * 0.6], [r * 0.79, foot], [0, foot * 0.86]], m.tumblerEdge, 40);
  for (const part of [side, lip, base]) part.castShadow = false;
  g.add(side, lip, base);
  if (drink && (drink.opacity ?? 1) < 0.5) {
    const top = h * drink.level;
    const wide = r * (0.79 + 0.165 * drink.level);
    const body = lathe([[0, foot + 0.0005], [r * 0.78, foot + 0.0015], [wide, top]], m.water, 40);
    const surface = lathe([[0, top], [wide - 0.004, top]], m.water, 40);
    const meniscus = lathe([[wide - 0.0035, top], [wide - 0.0012, top + 0.0006], [wide, top + 0.002], [wide, top - 0.0016]], m.meniscus, 40);
    for (const part of [body, surface, meniscus]) part.castShadow = part.receiveShadow = false;
    g.add(body, surface, meniscus);
  } else if (drink) {
    const mat = new THREE.MeshStandardMaterial({ color: drink.color, roughness: 0.08, transparent: true, opacity: drink.opacity ?? 0.86 });
    mat.name = `drink ${drink.color}`;
    const top = h * drink.level;
    const wide = r * (0.79 + 0.165 * drink.level);
    g.add(lathe([[0, foot + 0.0005], [r * 0.78, foot + 0.0015], [wide, top + 0.0016], [wide - 0.0015, top + 0.0003], [wide - 0.004, top], [0, top]], mat, 32));
  }
  return g;
}

const D = "models/drink/";
export const DRINK_PROPS = {
  coke: () => prop(`${D}can-coke.glb`, { tall: 0.12 }),
  pepsi: () => prop(`${D}can-pepsi.glb`, { tall: 0.12 }),
  dew: () => prop(`${D}can-dew.glb`, { tall: 0.12 }),
  cokeMachine: async () => {
    const machine = await prop(`${D}soda-coke.glb`, { tall: 1.0 });
    machine.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.material = (o.material as THREE.MeshStandardMaterial).clone();
      o.material.emissiveIntensity *= 0.3;
    });
    return machine;
  },
  soda: () => prop(`${D}soda-generic.glb`, { tall: 1.0 }),
  juice: () => prop(`${D}juice-dispenser.glb`, { tall: 0.62, parts: true }),
  espresso: () => prop(`${D}espresso.glb`, { tall: 0.5 }),
};

export async function loadDrinks(m: Materials) {
  const [coke, pepsi, dew, cokeMachine, soda, juice, espresso] = (await Promise.all(Object.values(DRINK_PROPS).map((load) => load()))) as [THREE.Group, THREE.Group, THREE.Group, THREE.Group, THREE.Group, THREE.Group, THREE.Group];
  return {
    coke,
    pepsi,
    dew,
    cokeMachine,
    soda,
    juice,
    espresso,
    sevenUp: drawnCan(m, "sevenUp"),
    orange: drawnCan(m, "orange"),
    orangeJuice: bottle(m, "orangeJuice", "#f09a1a", "#2f7d3a"),
    water: bottle(m, "water", "#cfe4ea", "#2a6fb0", true),
  };
}
export type Bar = Awaited<ReturnType<typeof loadDrinks>>;

export function cooler(m: Materials, bar: Bar, w = 1.9) {
  const g = new THREE.Group();
  g.name = "Drinks fridge";
  const still = new THREE.Group();
  const [h, d, t] = [2.05, 0.66, 0.05];
  slab(w, 0.16, d, m.black, [0, 0, 0], still);
  slab(w, 0.26, d, m.black, [0, h - 0.26, 0], still);
  for (const s of [-1, 1]) slab(t, h - 0.42, d, m.black, [s * (w / 2 - t / 2), 0.16, 0], still);
  slab(w - 2 * t, h - 0.42, 0.02, m.white, [0, 0.16, -d / 2 + 0.02], still);
  slab(w - 2 * t - 0.04, 0.02, 0.03, m.panel, [0, h - 0.29, d / 2 - 0.1], still, 0.004);
  const bays = 3;
  const bw = (w - 2 * t) / bays;
  const levels = [0.2, 0.52, 0.84, 1.16, 1.48];
  for (const y of levels) slab(w - 2 * t, 0.012, d - 0.12, m.chrome, [0, y - 0.012, -0.02], still, 0.002);
  for (let i = 0; i < bays; i++) {
    const x = -w / 2 + t + bw * (i + 0.5);
    for (const s of [-1, 1]) slab(0.035, h - 0.44, 0.04, m.black, [x + s * (bw / 2 - 0.0175), 0.17, d / 2], still, 0.004);
    for (const y of [0.17, h - 0.3]) slab(bw, 0.035, 0.04, m.black, [x, y, d / 2], still, 0.004);
    pane(bw - 0.06, h - 0.5, m.glass, [x, 0.2 + (h - 0.5) / 2, d / 2], [0, 0, 0], still);
    rod([x + bw / 2 - 0.05, 0.75, d / 2 + 0.045], [x + bw / 2 - 0.05, 1.35, d / 2 + 0.045], 0.011, m.brass, still);
  }
  g.add(fuse(still, "Fridge body"));
  const stock: [THREE.Object3D, number, number][] = [];
  const order = [
    [bar.water, bar.water, bar.orangeJuice],
    [bar.orangeJuice, bar.water, bar.orangeJuice],
    [bar.sevenUp, bar.dew, bar.orange],
    [bar.pepsi, bar.pepsi, bar.sevenUp],
    [bar.coke, bar.coke, bar.pepsi],
  ];
  order.forEach((row, l) => row.forEach((o, b) => stock.push([o, l, b])));
  const spots = new Map<THREE.Object3D, THREE.Matrix4[]>();
  const roll = dice(2);
  for (const [o, l, b] of stock) {
    const x0 = -w / 2 + t + bw * b;
    const n = Math.floor((bw - 0.05) / 0.072);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 5; k++) {
        const list = spots.get(o) ?? [];
        list.push(pose([x0 + (bw - n * 0.072) / 2 + (i + 0.5) * 0.072, levels[l]!, d / 2 - 0.1 - k * 0.085], [0, roll.span(-0.25, 0.25), 0]));
        spots.set(o, list);
      }
  }
  for (const [o, list] of spots) g.add(flock(o, list));
  const head = sign(w - 0.1, 0.2, { bg: "#141518", glow: 0.7, lines: [{ text: "ICE COLD DRINKS", size: 0.5, y: 0.54, font: "Arial", weight: "700" }] });
  head.position.set(0, h - 0.13, d / 2 + 0.002);
  g.add(head);
  return g;
}

export function coffeeUrn(m: Materials) {
  const g = new THREE.Group();
  const coffee = new THREE.MeshStandardMaterial({ color: "#1d0d06", roughness: 0.15 });
  coffee.name = "coffee in the sight glass";
  for (const a of [0.8, 2.35, 3.95, 5.5]) rod([Math.cos(a) * 0.09, 0, Math.sin(a) * 0.09], [Math.cos(a) * 0.085, 0.07, Math.sin(a) * 0.085], 0.009, m.blackMatte, g, 12);
  g.add(lathe([[0, 0.06], [0.1, 0.06], [0.112, 0.068], [0.112, 0.085], [0.106, 0.09], [0.106, 0.4], [0.111, 0.404], [0.111, 0.416], [0.104, 0.42], [0.09, 0.44], [0.05, 0.456], [0, 0.46]], m.chrome, 56));
  g.add(lathe([[0, 0.456], [0.01, 0.46], [0.01, 0.475], [0.02, 0.482], [0.02, 0.494], [0.012, 0.501], [0, 0.502]], m.blackMatte, 24));
  for (const s of [-1, 1]) {
    rod([s * 0.104, 0.35, 0], [s * 0.14, 0.35, 0], 0.005, m.chrome, g, 10);
    rod([s * 0.104, 0.27, 0], [s * 0.14, 0.27, 0], 0.005, m.chrome, g, 10);
    rod([s * 0.14, 0.262, 0], [s * 0.14, 0.358, 0], 0.009, m.blackMatte, g, 12);
  }
  rod([0.05, 0.16, 0.101], [0.05, 0.31, 0.101], 0.0055, m.tumblerEdge, g, 14).castShadow = false;
  rod([0.05, 0.16, 0.101], [0.05, 0.262, 0.101], 0.0038, coffee, g, 12);
  for (const y of [0.153, 0.31]) rod([0.05, y, 0.095], [0.05, y + 0.01, 0.101], 0.008, m.chrome, g, 12);
  rod([0, 0.125, 0.1], [0, 0.125, 0.165], 0.0115, m.chrome, g, 18);
  rod([0, 0.136, 0.158], [0, 0.094, 0.158], 0.0095, m.chrome, g, 18);
  rod([0, 0.135, 0.158], [0, 0.185, 0.17], 0.0055, m.blackMatte, g, 12);
  slab(0.13, 0.014, 0.1, m.black, [0, 0, 0.165], g, 0.004);
  for (let i = -4; i <= 4; i++) slab(0.004, 0.002, 0.086, m.chrome, [i * 0.013, 0.014, 0.165], g, 0.0006);
  return fuse(g, "Coffee urn");
}

export function fillJuice(m: Materials, urn: THREE.Object3D, color: string, text: string) {
  const juice = new THREE.MeshStandardMaterial({ color, roughness: 0.15 });
  juice.name = `juice ${text}`;
  urn.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const part = (o.material as THREE.Material).name;
    o.material = /Juice/.test(part) ? juice : /Glass/.test(part) ? m.glass : /Chrome/.test(part) ? m.chrome : m.blackMatte;
    o.castShadow = !/Glass/.test(part);
  });
}
export const juiceTag = (text: string) => sign(0.15, 0.05, { bg: "#1b1c1e", pxPerM: 2400, lines: [{ text, size: 0.5, y: 0.54 }] });
export const coffeeTag = (text: string) => sign(0.1, 0.034, { bg: "#1b1c1e", pxPerM: 3000, lines: [{ text, size: 0.62, y: 0.54 }] });

export async function buildDrinks(m: Materials, bar: Bar) {
  const group = new THREE.Group();
  group.name = "Drinks wall";
  const still = new THREE.Group();
  const w = 6.2;
  const d = 0.72;
  const x0 = -0.95;
  slab(w, 0.1, d - 0.08, m.blackMatte, [x0, 0, -0.04], still);
  slab(w, TOP - 0.15, d, m.oak, [x0, 0.1, 0], still, 0.004);
  slab(w + 0.04, 0.05, d + 0.04, m.marble, [x0, TOP - 0.05, 0.01], still, 0.006);
  for (let i = 0; i < 10; i++) {
    const x = x0 - w / 2 + (i + 0.5) * (w / 10);
    slab(w / 10 - 0.012, TOP - 0.19, 0.016, m.oak, [x, 0.12, d / 2], still, 0.004);
    rod([x + (i % 2 ? -0.24 : 0.24), 0.5, d / 2 + 0.03], [x + (i % 2 ? -0.24 : 0.24), 0.7, d / 2 + 0.03], 0.007, m.brass, still, 8);
  }
  for (const y of [1.72, 2.08]) {
    slab(2.6, 0.035, 0.26, m.oak, [x0 - 1.7, y, -d / 2 + 0.16], still, 0.006);
    slab(2.5, 0.01, 0.02, m.warmGlow, [x0 - 1.7, y - 0.01, -d / 2 + 0.07], still, 0.003);
    for (const s of [-1.2, 1.2]) slab(0.02, 0.2, 0.22, m.brass, [x0 - 1.7 + s, y - 0.2, -d / 2 + 0.13], still, 0.003);
  }
  glowOn(group, "Shelf light on the wall", "fall", 2.4, [1.72, 2.08].map((y) => new THREE.Matrix4().makeScale(2.55, 0.34, 1).setPosition(x0 - 1.7, y - 0.18, -d / 2 - 0.088)));
  const at = (o: THREE.Object3D, x: number, yaw = 0, z = -0.04) => place(o, group, [x, TOP, z], yaw);
  at(bar.cokeMachine, 1.55, Math.PI / 2);
  at(bar.soda, 0.6);
  for (const [x, color, text] of [[-0.35, "#f0951a", "Orange Juice"], [-0.75, "#b3202c", "Cranberry"], [-1.15, "#e6cf6a", "Lemonade"]] as const) {
    fillJuice(m, place(bar.juice, still, [x, TOP, -0.02]), color, text);
    const tag = juiceTag(text);
    tag.position.set(x, TOP + 0.035, 0.245);
    tag.rotation.x = -0.3;
    group.add(tag);
  }
  at(bar.espresso, -3.6);
  for (const x of [-2.75, -2.45]) {
    place(coffeeUrn(m), still, [x, TOP, -0.07]);
    const tag = coffeeTag(x < -2.6 ? "Coffee" : "Decaf");
    tag.position.set(x, TOP + 0.335, 0.046);
    group.add(tag);
  }
  const empty = tumbler(m);
  const rack: THREE.Matrix4[] = [];
  for (let i = 0; i < 11; i++) for (let k = 0; k < 3; k++) rack.push(pose([-1.98 + i * 0.0 + (i % 4) * 0.085, TOP + Math.floor(i / 4) * 0.142, -0.14 + k * 0.085]));
  for (const y of [1.755, 2.115]) for (let i = 0; i < 26; i++) for (const z of [-0.26, -0.17]) rack.push(pose([x0 - 1.7 - 1.18 + i * 0.094, y, z]));
  group.add(flock(empty, rack, "Clean glasses"));
  const fridge = cooler(m, bar);
  fridge.position.set(3.45, 0, 0);
  group.add(fridge);
  const board = liveBoard(1.9, 0.8);
  board.mesh.position.set(0.55, 2.52, -d / 2 + 0.06);
  group.add(board.mesh);
  group.add(fuse(still, "Drinks counter"));
  spill(group, [3.45, 1.95, 0.75], [3.45, 0.7, 0], { colour: "#eef4ff", candela: 5, angle: 1.0, reach: 3 });
  spill(group, [-0.6, 2.45, 0.95], [-0.6, TOP, -0.1], { colour: "#ffe3c2", candela: 12, angle: 1.05, reach: 4.5 });
  return { group, board };
}
