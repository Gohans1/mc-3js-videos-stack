import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, OUTSIDE, skyHour, type SkyHour, type SkyLight, Stage } from "../area";
import type { Kit } from "../kit";
import { gel } from "../light";
import { model } from "../models";
import { drawnKey } from "../prints";
import { screen, text } from "../signs";
import { serviceDoor } from "../things/building";
import { openCase, padlock, shellGeometry } from "../things/luggage";
import { house } from "../things/house";
import { deskLamp, mug, PAGE, papers, workDesk } from "../things/office";
import { cashBundle, keyRing, phone, printer3d, screwdriver, tracker } from "../things/props";
import { taskChair } from "../things/security";
import { type LaySoft, softGoods } from "../things/soft";

export const DEN = { width: 4.4, depth: 3.8, height: 2.45, bench: 0.42, bed: [3.3, 0.54, 1.75] } as const;

const LAMPS: Record<SkyHour, [number, number, number]> = { day: [0, 0, 0], overcast: [0.3, 0.28, 0.26], sunset: [0.3, 0.27, 0.24], night: [1, 0.95, 0.9] };
const IN: Record<SkyHour, number> = { day: 5, overcast: 5, sunset: 2.5, night: 1.5 };
const GEL: Record<SkyHour, number> = { day: 0.8, overcast: 0.6, sunset: 0.5, night: 0 };
const outside = Object.fromEntries(
  Object.entries(OUTSIDE).map(([d, { sky, sun }]) => {
    const more = IN[d as SkyHour];
    return [d, { mood: LAMPS[d as SkyHour], sky: { ...sky!, strength: sky!.strength * more }, ...(sun ? { sun: { ...sun, irradiance: sun.irradiance * more * 0.35 } } : {}) }];
  }),
) as Record<SkyHour, SkyLight>;

const STREET_SPOT = { at: [7, 3.4, -9] as [number, number, number], to: [1.6, 0.6, 2.4] as [number, number, number], candela: 18, colour: [1, 0.78, 0.5] as [number, number, number], angle: 0.26, soft: 0.005 };
const DESK_SPOT = { at: [0.12, 1.14, 2.6] as [number, number, number], to: [0.12, 0.74, 2.6] as [number, number, number], candela: 3.5, colour: [1, 0.82, 0.6] as [number, number, number], angle: 0.75 };
const FILL_SPOT = { at: [0.6, 1.3, 2.4] as [number, number, number], to: [1.16, 1.2, 1.95] as [number, number, number], candela: 0.5, colour: [1, 0.85, 0.7] as [number, number, number], angle: 0.5, soft: 0.02 };

export const DEN_SPEC: AreaSpec = {
  name: "den",
  room: { min: [0, 0, 0], max: [DEN.width, DEN.height, DEN.depth] },
  eye: [2, 1.4, 2.4],
  spacing: 0.75,
  exposure: { day: 12, overcast: 9, sunset: 5.5, night: 2.4 },
  dark: 10,
  live: { centre: [2, 0, -14], radius: 26 },
  outside: { ...outside, night: { ...outside.night, sky: { ...OUTSIDE.night.sky!, strength: 0.05 }, spots: [STREET_SPOT, DESK_SPOT] } },
  darkSpots: [FILL_SPOT],
};

const { width: W, depth: D, height: H } = DEN;

export async function den(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  shell(stage.kit);
  street(stage.kit);
  for (const [x, h, z, ry] of [[-6.5, 11, -12, 0.4], [12.5, 9.5, -19, 2.2], [-2.4, 13, -52, 1.1], [17, 12, -46, 4]] as const) {
    const tree = await model("tree", h);
    tree.position.set(x, -2.9, z);
    tree.rotation.y = ry;
    stage.add(tree);
  }
  bench(stage);
  bed(stage, await softGoods());
  furniture(stage.kit);
  stage.add(gel(WINDOW.b - WINDOW.a, WINDOW.top - WINDOW.sill, GEL[skyHour(opts.daylight)])).position.set((WINDOW.a + WINDOW.b) / 2, (WINDOW.sill + WINDOW.top) / 2, -0.12);
  return stage.finish(renderer, DEN_SPEC, opts);
}

const WINDOW = { a: 1.45, b: 2.75, sill: 0.85, top: 2.1 } as const;

function shell(k: Kit) {
  for (let i = 0; i * 0.14 < W; i++) {
    let z = -((i * 7) % 5) * 0.3;
    for (let j = 0; z < D; j++) {
      const l = 1.5 + ((i * 3 + j * 5) % 4) * 0.35;
      const [z0, z1] = [Math.max(0, z), Math.min(D, z + l)];
      if (z1 > z0) k.box(`wood${["#9a7148", "#8f6840", "#a57b50", "#94703f"][(i * 5 + j * 3) % 4]}`, 0.1385, 0.02, z1 - z0 - 0.0015, i * 0.14 + 0.07, -0.02, (z0 + z1) / 2, { bevel: 0.0012 });
      z += l;
    }
  }
  k.box("paint#1a1510", W + 0.4, 0.2, D + 0.4, W / 2, -0.221, D / 2, { bevel: 0 });
  const wall = "wall#b9c0b6";
  k.wall(wall, -0.1, -0.06, W + 0.1, -0.06, 0, H, 0.12, [{ u0: WINDOW.a + 0.1, u1: WINDOW.b + 0.1, v0: WINDOW.sill, v1: WINDOW.top }]);
  k.wall(wall, -0.1, D + 0.06, W + 0.1, D + 0.06, 0, H, 0.12, [{ u0: 0.55, u1: 1.4, v0: 0, v1: 2.05 }]);
  k.wall(wall, -0.06, 0, -0.06, D, 0, H, 0.12);
  k.wall(wall, W + 0.06, 0, W + 0.06, D, 0, H, 0.12);
  k.floor("wall#e2dfd6", -0.1, -0.1, W + 0.1, D + 0.1, H, true);
  k.box("wall#e2dfd6", W + 0.4, 0.2, D + 0.4, W / 2, H + 0.02, D / 2, { bevel: 0 });
  for (const [x, z, l, ry] of [[W / 2, 0.009, W, 0], [0.009, D / 2, D, Math.PI / 2], [W - 0.009, D / 2, D, Math.PI / 2], [(1.35 + W) / 2, D - 0.009, W - 1.35, 0]] as const) {
    k.box("gloss#e4e1d8", l, 0.13, 0.018, x, 0, z, { ry, bevel: 0.005 });
    k.box("gloss#e4e1d8", l, 0.05, 0.03, x, H - 0.052, z, { ry, bevel: 0.014 });
  }
  k.at(0.875, 0, D + 0.02, Math.PI, () => serviceDoor(k, 0, 0, { w: 0.8, h: 2.02, colour: "#dcd9cf" }));
  const [c, w, h] = [(WINDOW.a + WINDOW.b) / 2, WINDOW.b - WINDOW.a, WINDOW.top - WINDOW.sill];
  k.at(c, WINDOW.sill, -0.06, 0, () => {
    const white = "gloss#e8e6de";
    for (const s of [-1, 1]) k.box(white, 0.045, h, 0.13, s * (w / 2 - 0.0225), 0, 0, { bevel: 0.004 });
    for (const y of [0, h - 0.045]) k.box(white, w, 0.045, 0.13, 0, y, 0, { bevel: 0.004 });
    for (const [y, z] of [[0.03, 0.018], [h / 2 - 0.02, -0.018]] as const) {
      const sh = h / 2 - 0.02;
      for (const s of [-1, 1]) k.box(white, 0.045, sh, 0.032, s * (w / 2 - 0.065), y, z, { bevel: 0.004 });
      for (const v of [0, sh - 0.045]) k.box(white, w - 0.09, 0.045, 0.032, 0, y + v, z, { bevel: 0.004 });
      k.box(white, 0.022, sh, 0.026, 0, y, z, { bevel: 0.003 });
      k.box("glass#d3e2df", w - 0.17, sh - 0.08, 0.004, 0, y + 0.04, z, { bevel: 0 });
    }
    k.box(white, w + 0.16, 0.028, 0.2, 0, -0.028, 0.12, { bevel: 0.008 });
    for (const s of [-1, 1]) k.box(white, 0.075, h + 0.09, 0.018, s * (w / 2 + 0.036), 0, 0.068, { bevel: 0.006 });
    k.box(white, w + 0.15, 0.085, 0.02, 0, h, 0.069, { bevel: 0.006 });
    k.box("steel#b79a55", 0.05, 0.016, 0.03, 0, h / 2 + 0.02, 0.03, { bevel: 0.004 });
    k.cyl("wood#5c4028", 0.013, w + 0.6, 0, h + 0.17, 0.13, { axis: "x", sides: 16 });
    for (const s of [-1, 1]) {
      k.geo("wood#5c4028", new THREE.SphereGeometry(0.026, 16, 10), new THREE.Matrix4().setPosition(s * (w / 2 + 0.32), h + 0.17, 0.13));
      drape(k, s * (w / 2 + 0.03), h + 0.16, 0.13, 0.42, 1.72, s);
    }
  });
}

function street(k: Kit) {
  k.at(0, -2.9, 0, 0, () => {
    k.floor("grass#465228", -60, -90, 60, -0.2, 0);
    for (const [x, z, siding, door, lit] of [[-13, -32, "#c4b28d", "#2f4f3f", [1, 3]], [4.5, -31, "#a9b7bd", "#7b2320", [0, 4]], [22, -32, "#b7a894", "#28506e", [2]]] as const) k.at(x, 0, z, Math.PI, () => house(k, { siding, door, lit }));
    k.floor("asphalt", -60, -62, 60, -55, 0.01);
    for (let x = -14; x < 20; x += 0.16) k.box("timber#8d7a5f", 0.15, 1.75 + Math.sin(x * 9) * 0.012, 0.018, x, 0, -7, { bevel: 0.002 });
    for (let x = -14; x < 20; x += 2.4) k.box("timber#7d6b52", 0.09, 1.86, 0.09, x, 0, -6.94, { bevel: 0.004 });
    for (const y of [0.4, 1.35]) k.box("timber#7d6b52", 34, 0.09, 0.04, 3, y, -6.96, { bevel: 0.003 });
  });
}

function drape(k: Kit, x: number, y: number, z: number, width: number, drop: number, side: number) {
  const [n, m] = [72, 12];
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= m; j++)
    for (let i = 0; i <= n; i++) {
      const [u, v] = [i / n, j / m];
      const fold = Math.sin(u * Math.PI * 13 + Math.sin(v * 2.2 + u * 5) * 0.35);
      position.push(x + side * (u - 0.5) * width * (1 + 0.1 * v), y - v * drop, z + fold * (0.018 + 0.016 * v));
      uv.push(u * width * 2.4, v * drop);
    }
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const p = j * (n + 1) + i;
    const quad = [p, p + n + 1, p + 1, p + 1, p + n + 1, p + n + 2];
    const [front, back] = side > 0 ? [quad, [...quad].reverse()] : [[...quad].reverse(), quad];
    index.push(...front, ...back.map((q) => q + (n + 1) * (m + 1)));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([...position, ...position.map((v, i) => (i % 3 === 2 ? v - 0.004 : v))], 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute([...uv, ...uv], 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo("fabric#a99a82", g);
}

const NOTES = drawnKey("den_rota", {
  w: 0.3,
  h: 0.42,
  pxPerM: 1500,
  roughness: 0.9,
  draw(c, w, h) {
    c.fillStyle = "#f2efe4";
    c.fillRect(0, 0, w, h);
    text(c, "ROTA  MAY", w * 0.08, h * 0.07, h * 0.05, { colour: "#8f1d1d" });
    c.strokeStyle = "#8a8d90";
    for (let r = 0; r <= 5; r++) c.strokeRect(w * 0.06, h * (0.12 + r * 0.16), w * 0.88, 0.1);
    for (let i = 0; i < 31; i++) {
      const [x, y] = [w * (0.075 + (i % 7) * 0.126), h * (0.145 + Math.floor(i / 7) * 0.16)];
      text(c, String(i + 1), x, y, h * 0.026, { colour: "#33383c", weight: 400 });
      if ([3, 4, 9, 10, 17, 18, 23, 24].includes(i)) {
        c.fillStyle = "rgba(47,90,160,0.3)";
        c.fillRect(x - w * 0.008, y + h * 0.02, w * 0.11, h * 0.07);
        text(c, "NIGHT", x, y + h * 0.055, h * 0.02, { colour: "#1f3170" });
      }
    }
    c.strokeStyle = "#b3221c";
    c.lineWidth = h * 0.007;
    c.beginPath();
    c.ellipse(w * 0.36, h * 0.67, w * 0.08, h * 0.075, 0.2, 0, 7);
    c.stroke();
  },
});

function bench(stage: Stage) {
  const k = stage.kit;
  k.at(DEN.bench, 0, 1.95, Math.PI / 2, () => {
    workDesk(k, 2.3, 0.75, "#b89a72");
    k.at(-0.93, 0.74, -0.2, 0.35, () => deskLamp(k, 70, "#7d2420"));
    k.at(0.36, 0.74, 0.16, 0.2, () => papers(k, 4, 6));
    k.at(-0.55, 0.74, -0.26, 0, () => mug(k, "#d9b21c"));
    for (let i = 0; i < 2; i++) k.lathe(`gloss${["#2f6fb0", "#e7e8e6"][i]}`, [[0.03, 0], [0.1, 0], [0.1, 0.004], [0.075, 0.004], [0.075, 0.056], [0.1, 0.056], [0.1, 0.06], [0.03, 0.06]], 1.02, 0.74 + i * 0.061, -0.22, { sides: 40 });
    for (let i = 0; i < 6; i++) k.box(`plastic${["#c9cdd0", "#e0b010", "#2f5a86"][i % 3]}`, 0.1, 0.055, 0.15, -0.28 + (i % 3) * 0.105, 0.74 + Math.floor(i / 3) * 0.056, -0.27, { bevel: 0.004 });
    k.box("mat#2f5f4a", 0.46, 0.003, 0.32, -0.3, 0.74, 0.12, { bevel: 0.001 });
    k.at(-0.18, 0.743, 0.13, 0.5, () => screwdriver(k));
    k.at(0.1, 0, 0.72, Math.PI + 0.35, () => taskChair(k, "#3a3a3c"));
  });
  printer3d(stage, [DEN.bench - 0.06, 0.74, 1.42], Math.PI / 2, 0.6);
  const lap = stage.piece("Laptop", (p) => {
    p.box("alu#8f9497", 0.325, 0.014, 0.225, 0, 0, 0, { bevel: 0.004 });
    p.box("plastic#1a1c1e", 0.28, 0.0008, 0.1, 0, 0.0138, -0.035, { bevel: 0 });
    for (let r = 0; r < 5; r++) for (let c = 0; c < 14; c++) p.box("plastic#2a2d30", 0.0165, 0.0016, 0.0165, -0.127 + c * 0.0196, 0.0142, -0.075 + r * 0.0195, { bevel: 0.0005 });
    p.box("alu#7f8487", 0.105, 0.0004, 0.065, 0, 0.014, 0.065, { bevel: 0 });
    p.box("alu#8f9497", 0.325, 0.216, 0.006, 0, 0.01, -0.15, { bevel: 0.003, rx: -0.3 });
  }, [DEN.bench + 0.02, 0.74, 2.42], Math.PI / 2 + 0.12);
  const s = screen(0.305, 0.19, (c, w, h, t) => sliceView(c, w, h, t), { x: 0, y: 0.12, z: -0.1455, rx: -0.3 }, { lit: 1, pxPerM: 2600, key: (t) => Math.floor(t * 2) });
  lap.add(s.mesh);
  stage.tick(s.update);
  for (const [y, z, l] of [[1.45, 1.75, 1.3], [1.8, 1.75, 1.3]] as const) {
    k.box("wood#b08a5e", 0.24, 0.024, l, 0.12, y, z, { bevel: 0.003 });
    for (const s2 of [-1, 1]) k.box("steel#54595c", 0.2, 0.02, 0.02, 0.1, y - 0.02, z + s2 * (l / 2 - 0.12), { bevel: 0.002 });
  }
  k.at(0.13, 1.474, 1.3, Math.PI / 2, () => {
    for (let i = 0; i < 4; i++) k.box(`paint${["#b08e63", "#8d9599", "#a98457", "#33383c"][i]}`, 0.2 + (i % 2) * 0.06, 0.13 + (i % 3) * 0.04, 0.17, -0.1 - i * 0.27 + 0.12, 0, 0, { bevel: 0.004, ry: (i % 3 - 1) * 0.05 });
  });
  k.at(0.13, 1.824, 1.3, Math.PI / 2, () => {
    for (let i = 0; i < 11; i++) k.box(`paint${["#7b2320", "#22364f", "#d8d2c0", "#3d5c3f", "#c98a2c"][(i * 3) % 5]}`, 0.026 + (i % 3) * 0.008, 0.2 + (i % 4) * 0.018, 0.15, -0.02 - i * 0.037, 0, 0, { bevel: 0.002, rz: i > 9 ? 0.2 : 0 });
    k.lathe("gloss#c9c2b0", [[0, 0], [0.05, 0], [0.055, 0.09], [0.05, 0.09]], -0.75, 0, 0, { sides: 28 });
    for (let i = 0; i < 9; i++) k.box("paint#4f7a3a", 0.012, 0.09 + (i % 3) * 0.03, 0.002, -0.75 + Math.sin(i * 2.4) * 0.02, 0.08, Math.cos(i * 2.4) * 0.02, { rx: Math.cos(i * 2.4) * 0.5, rz: -Math.sin(i * 2.4) * 0.5, bevel: 0 });
  });
  k.print(NOTES, 0.3, 0.42, 0.002, 1.32, 2.78, { ry: Math.PI / 2, rz: 0.012 });
  k.print(PAGE.table, 0.21, 0.297, 0.002, 1.36, 3.1, { ry: Math.PI / 2, rz: -0.03 });
  stage.piece("Keys", (p) => keyRing(p, 9), [DEN.bench + 0.13, 0.7432, 2.12], 0.6);
  stage.piece("Red padlock", (p) => p.with(new THREE.Matrix4().makeRotationX(-Math.PI / 2), () => padlock(p, "#b3161a", true)), [DEN.bench + 0.2, 0.752, 2.3], 0.3);
}

const sliceView = (c: CanvasRenderingContext2D, w: number, h: number, t: number) => {
  c.fillStyle = "#20262b";
  c.fillRect(0, 0, w, h);
  c.fillStyle = "#e9ecee";
  c.fillRect(w * 0.74, 0, w * 0.26, h);
  c.strokeStyle = "rgba(160,180,190,0.35)";
  for (let i = 0; i <= 10; i++) {
    c.beginPath();
    c.moveTo(w * (0.12 + i * 0.05), h * 0.82);
    c.lineTo(w * (0.02 + i * 0.07), h * 0.95);
    c.stroke();
  }
  const layers = Math.min(34, 21 + Math.floor(t * 0.3));
  for (let j = 0; j < layers; j++) {
    c.strokeStyle = j === layers - 1 ? "#ffd27a" : "#d9722b";
    c.lineWidth = h * 0.012;
    c.beginPath();
    c.ellipse(w * 0.37, h * (0.84 - j * 0.0135), w * (0.15 + j * 0.0015), h * (0.05 + j * 0.0004), 0, 0, Math.PI);
    c.stroke();
  }
  for (const [i, l] of ["Toy boat", "Layer 42 of 70", "0.2 mm", "Time left 1 h 12"].entries()) text(c, l, w * 0.76, h * (0.12 + i * 0.12), h * (i ? 0.045 : 0.06), { colour: "#22282c", weight: i ? 400 : 700, max: w * 0.22 });
  c.fillStyle = "#c4cace";
  c.fillRect(w * 0.76, h * 0.62, w * 0.21, h * 0.04);
  c.fillStyle = "#3a86b8";
  c.fillRect(w * 0.76, h * 0.62, w * 0.21 * 0.6, h * 0.04);
};

function bed(stage: Stage, lay: LaySoft) {
  const k = stage.kit;
  const [x, y, z] = DEN.bed;
  const [bw, bl] = [1.3, 2.0];
  const oak = "wood#8a6540";
  k.box(oak, bw + 0.08, 0.95, 0.04, x, 0, z - bl / 2 - 0.03, { bevel: 0.008 });
  k.box(oak, bw + 0.08, 0.5, 0.04, x, 0, z + bl / 2 + 0.03, { bevel: 0.008 });
  for (const s of [-1, 1]) k.box(oak, 0.03, 0.14, bl, x + s * (bw / 2 + 0.01), 0.24, z, { bevel: 0.004 });
  const lying = (cy: number, cx: number = x, cz: number = z, ry = 0) => new THREE.Matrix4().makeRotationY(ry).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).setPosition(cx, cy, cz);
  k.geo("fabric#d9d5ca", shellGeometry(bw, bl, 0.2, 0.05, () => 0, [16, 20, 5]), lying(0.37));
  const wrinkle = (px: number, py: number) => 0.006 * Math.sin(px * 9 + Math.sin(py * 5) * 2) + 0.005 * Math.sin(py * 14 + px * 6) + 0.003 * Math.sin(px * 31 + py * 23);
  k.geo("fabric#3f5a63", shellGeometry(bw + 0.06, 1.55, 0.15, 0.05, (px, py, face) => (face === 2 ? wrinkle(px, py) : 0.012 * Math.sin((px + py) * 24)), [60, 70, 8]), lying(y - 0.085, x, z + 0.24));
  k.geo("fabric#d9d5ca", shellGeometry(bw + 0.05, 0.24, 0.07, 0.03, (px, py) => wrinkle(px, py) * 0.7, [50, 14, 5]), lying(y - 0.01, x, z - 0.42));
  k.at(x + 0.05, 0.472, z - 0.74, 0.08, () => lay(k, "pillow_slept", "fabric#e2dfd6"));
  openCase(stage, { kind: "hard", size: [0.45, 0.67, 0.27], colour: "#23486b", ribs: "vertical" }, [x + 0.16, y + 0.004, z + 0.5], 0.1);
  for (let i = 0; i < 3; i++) stage.piece(i ? "" : "Cash", (p) => cashBundle(p, i + 5, i === 1), [x - 0.42 + (i === 2 ? 0.02 : 0), y + 0.012 + (i === 2 ? 0.0145 : 0), z + 0.38 + (i % 2) * 0.09], 0.25 + i * 0.2);
  stage.piece("Tracker", tracker, [x - 0.4, y + 0.006, z + 0.18]);
  phone(stage, [DEN.bench + 0.18, 0.7432, 2.7], Math.PI / 2 - 0.2);
}

function furniture(k: Kit) {
  k.at(2.35, 0, 0.42, 0, () => {
    k.box("wood#8a6540", 0.42, 0.03, 0.36, 0, 0.5, 0, { bevel: 0.006 });
    k.box("wood#8a6540", 0.38, 0.17, 0.32, 0, 0.33, 0, { bevel: 0.004 });
    k.box("wood#96704a", 0.35, 0.13, 0.012, 0, 0.35, 0.163, { bevel: 0.004 });
    k.geo("steel#b79a55", new THREE.SphereGeometry(0.013, 16, 10), new THREE.Matrix4().setPosition(0, 0.415, 0.18));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl("wood#8a6540", 0.014, 0.33, sx * 0.17, 0, sz * 0.14, { r2: 0.02, sides: 12 });
    k.lathe("gloss#6f8f94", [[0, 0.53], [0.055, 0.53], [0.075, 0.58], [0.06, 0.66], [0.02, 0.7], [0.012, 0.76]], 0, 0, 0, { sides: 36 });
    k.lathe("mood3#ffc98a", [[0.15, 0.72], [0.1, 0.93]], 0, 0, 0, { sides: 40 });
    k.lathe("fabric#d9c9a8", [[0.151, 0.72], [0.101, 0.93], [0.099, 0.93]], 0, 0, 0, { sides: 40 });
    k.box("paint#5c2f2a", 0.12, 0.024, 0.18, 0.12, 0.53, 0.05, { bevel: 0.003, ry: 0.4 });
  });
  k.at(2.35, 0, D - 0.29, Math.PI, () => {
    k.box("wood#7a5636", 0.94, 0.05, 0.46, 0, 0, 0, { bevel: 0.004 });
    k.box("wood#7a5636", 1.0, 0.77, 0.5, 0, 0.05, 0, { bevel: 0.006 });
    k.box("wood#86603d", 1.04, 0.026, 0.54, 0, 0.82, 0, { bevel: 0.008 });
    for (let i = 0; i < 4; i++) {
      k.box("wood#86603d", 0.95, 0.172, 0.016, 0, 0.068 + i * 0.186, 0.255, { bevel: 0.005 });
      for (const s of [-1, 1]) k.geo("steel#b79a55", new THREE.SphereGeometry(0.014, 16, 10), new THREE.Matrix4().setPosition(s * 0.27, 0.155 + i * 0.186, 0.275));
    }
    k.box("paint#a98457", 0.42, 0.24, 0.34, -0.24, 0.846, -0.02, { bevel: 0.006, ry: 0.06 });
    k.box("fabric#2b3f38", 0.34, 0.2, 0.3, 0.27, 0.846, 0, { bevel: 0.07 });
  });
  for (let i = 0; i < 44; i++) k.box(`carpet${["#7a3b33", "#8a4a3a", "#d0bf9c", "#33424d", "#7a3b33", "#a06a45"][Math.floor(i / 3) % 6]}`, 1.7, 0.009, 0.0295, 1.85, 0, 1.45 + i * 0.03, { bevel: 0.003 });
  k.cyl("fabric#e6e2d8", 0.0025, 0.32, 2.2, H - 0.32, 2.0, { sides: 6 });
  k.cyl("plastic#e6e2d8", 0.045, 0.02, 2.2, H - 0.02, 2.0, { sides: 24 });
  k.geo("mood4#ffdcae", new THREE.SphereGeometry(0.2, 36, 24), new THREE.Matrix4().makeScale(1, 0.92, 1).setPosition(2.2, H - 0.5, 2.0));
  k.box("gloss#1b1d20", 0.02, 0.62, 0.46, W - 0.012, 1.3, 2.9, { bevel: 0.004 });
  k.print(POSTER, 0.42, 0.58, W - 0.0225, 1.61, 2.9, { ry: -Math.PI / 2 });
  k.box("gloss#e8e6de", 0.012, 0.085, 0.15, 0.006, 0.25, 0.62, { bevel: 0.004 });
  k.pipe("rubber#17181a", [[0.03, 0.29, 0.6], [0.09, 0.05, 0.68], [0.08, 0.01, 1.0], [0.07, 0.35, 1.2], [0.08, 0.7, 1.3]], 0.0035, { bend: 0.12, sides: 6 });
  k.pipe("rubber#17181a", [[0.03, 0.29, 0.65], [0.14, 0.03, 0.8], [0.12, 0.006, 1.6], [0.1, 0.4, 2.3], [0.1, 0.72, 2.4]], 0.003, { bend: 0.15, sides: 6 });
}

const POSTER = drawnKey("den_poster", {
  w: 0.42,
  h: 0.58,
  pxPerM: 1500,
  roughness: 0.35,
  draw(c, w, h) {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#1f3f5c");
    g.addColorStop(0.55, "#d98a4a");
    g.addColorStop(0.72, "#e9b46c");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#f3dfae";
    c.beginPath();
    c.arc(w * 0.62, h * 0.56, w * 0.14, 0, 7);
    c.fill();
    c.fillStyle = "#1a2a36";
    c.beginPath();
    c.moveTo(0, h * 0.72);
    for (const [x, y] of [[0.15, 0.66], [0.3, 0.71], [0.48, 0.62], [0.7, 0.7], [0.86, 0.65], [1, 0.7], [1, 1], [0, 1]] as const) c.lineTo(x * w, y * h);
    c.fill();
    text(c, "KESTREL BAY", w / 2, h * 0.85, h * 0.075, { align: "center", colour: "#f3e6c8", weight: 700 });
    text(c, "by sea, by rail, by air", w / 2, h * 0.92, h * 0.032, { align: "center", colour: "#f3e6c8", weight: 400 });
  },
});
