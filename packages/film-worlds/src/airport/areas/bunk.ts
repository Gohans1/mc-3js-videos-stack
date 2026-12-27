import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, type SkyLight, Stage } from "../area";
import type { Kit } from "../kit";
import { plateKey } from "../prints";
import { shellGeometry } from "../things/luggage";
import { foldedQuilt, pillow, quilt } from "../things/bedding";

export const BUNK = { half: 1.95, length: 6.3, height: 1.32, aisle: 0.34, bed: 1.95, bedX: 1.115, sleepers: [1, 2, 4] } as const;

export const berthAt = (n: number) => 0.22 + Math.floor(n / 2) * (BUNK.bed + 0.06);
const spots: SkyLight["spots"] = [0, 3].map((n) => {
  const side = n % 2 ? 1 : -1;
  return { at: [side * 1.28 - 0.095, 0.7, berthAt(n) + 0.122], to: [side * 1.2, 0.3, berthAt(n) + 0.55], candela: 0.35, colour: [1, 0.85, 0.66], angle: 0.5, shadow: false };
});

export const BUNK_SPEC: AreaSpec = {
  name: "bunk",
  room: { min: [-BUNK.half, 0, 0], max: [BUNK.half, BUNK.height, BUNK.length] },
  eye: [0, 0.8, 0.9],
  spacing: 0.6,
  exposure: { day: 2.6, sunset: 3, night: 5 },
  outside: { day: { mood: [1, 0.92, 0.82], spots }, sunset: { mood: [0.5, 0.36, 0.28], spots }, night: { mood: [0.05, 0.09, 0.2], spots } },
};

const { half: X, length: L, height: H, aisle: A, bed: B } = BUNK;
const ARCH = new THREE.SplineCurve([[0, H], [0.55, H - 0.02], [1.05, H - 0.12], [1.45, H - 0.32], [1.75, H - 0.6], [X, H - 0.92]].map(([x, y]) => new THREE.Vector2(x, y))).getPoints(40).map(({ x, y }) => [x, y] as const);
const ROOF: readonly (readonly [number, number])[] = [...ARCH, [X, 0]];
const LINING = "paint#d9d6cc";

export async function bunk(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  for (let i = 0; i < 3; i++) for (const s of [-1, 1]) berth(k, s, berthAt(i * 2), i * 2 + (s > 0 ? 1 : 0));
  entry(k);
  return stage.finish(renderer, BUNK_SPEC, opts);
}

function roofStrip(k: Kit, side: number, z0: number, z1: number, mat: string, inset = 0) {
  const n = 2;
  const pts = ROOF.flatMap((p, i) => (i + 1 < ROOF.length ? Array.from({ length: n }, (_, j) => [p[0] + ((ROOF[i + 1]![0] - p[0]) * j) / n, p[1] + ((ROOF[i + 1]![1] - p[1]) * j) / n] as const) : [p]));
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  let run = 0;
  for (const [i, [x, y]] of pts.entries()) {
    if (i) run += Math.hypot(x - pts[i - 1]![0], y - pts[i - 1]![1]);
    for (const z of [z0, z1]) {
      position.push(side * (x - inset * 0.7), y - inset, z);
      uv.push(z, run);
    }
    if (i) {
      const p = i * 2;
      const quad = [p - 2, p - 1, p, p, p - 1, p + 1];
      index.push(...(side > 0 ? quad.reverse() : quad));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo(mat, g);
}

function shell(k: Kit) {
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const [a, b] = [i ? 0.19 + (i - 1) * (B + 0.06) : 0, i === 3 ? L : 0.19 + i * (B + 0.06)];
      roofStrip(k, s, a, b, LINING);
      if (i) roofStrip(k, s, a - 0.012, a + 0.012, "plastic#b9b6ab", 0.004);
    }
    k.box("mood5#ffffff", 0.008, 0.012, L - 0.5, s * (A - 0.004), 0.135, L / 2, { bevel: 0 });
    k.box("mood9#ffffff", 0.03, 0.006, L - 0.4, s * 0.5, H - 0.034, L / 2, { bevel: 0 });
    k.box("plastic#c9c6bb", 0.055, 0.02, L - 0.36, s * 0.5, H - 0.03, L / 2, { bevel: 0.006 });
  }
  k.box("carpet#3a434d", A * 2, 0.03, L, 0, 0, L / 2, { bevel: 0.004 });
  k.box("paint#33383c", X * 2, 0.02, L, 0, -0.02, L / 2, { bevel: 0 });
  for (const z of [-0.02, L + 0.02]) k.box(LINING, X * 2 + 0.1, H + 0.1, 0.04, 0, 0, z, { bevel: 0 });
  k.pipe("steel#a9adaf", [[0, H - 0.02, 0.6], [0, H - 0.075, 0.68], [0, H - 0.075, L - 0.68], [0, H - 0.02, L - 0.6]], 0.012, { bend: 0.04 });
  for (const z of [1.2, 3.2, 5.2]) {
    k.box("plastic#c9c6bb", 0.24, 0.012, 0.12, 0.24, H - 0.022, z, { bevel: 0.004 });
    for (let i = 0; i < 8; i++) k.box("rubber#26282a", 0.2, 0.002, 0.005, 0.24, H - 0.0235, z - 0.042 + i * 0.012, { bevel: 0 });
  }
  k.lathe("plastic#e6e4dc", [[0, -0.035], [0.035, -0.035], [0.052, -0.02], [0.055, 0]], -0.24, H - 0.008, 2.2, { sides: 32 });
}

function berth(k: Kit, s: number, z0: number, n: number) {
  const [x0, x1] = [A, X - 0.06];
  const [cx, w, cz] = [(s * (x0 + x1)) / 2, x1 - x0, z0 + B / 2];
  const lying = (y: number, x = cx, z = cz, ry = 0) => new THREE.Matrix4().makeRotationY(ry).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).setPosition(x, y, z);
  k.box("laminate#cfcabd", w, 0.16, B, cx, 0, cz, { bevel: 0.01 });
  k.geo("fabric#3b4d63", shellGeometry(w - 0.03, B - 0.04, 0.12, 0.035, (x, y, face) => (face === 2 ? 0.004 * Math.sin(y * 6.5) * Math.sin(x * 9) : 0), [30, 34, 5]), lying(0.215));
  const asleep = (BUNK.sleepers as readonly number[]).includes(n);
  const used = asleep || n === 3;
  k.at(cx, 0.278, z0 + 0.26, Math.PI + ((n % 3) - 1) * 0.07, () => pillow(k, "fabric#e4e1d8", 0.6, 0.38, 0.13, n + 2, used ? 0.05 : 0.01));
  if (used) k.at(cx + (asleep ? 0 : s * 0.12), 0.276, z0 + 0.07, Math.PI + (asleep ? 0 : 0.16), () => quilt(k, "fabric#7f8ea3", { w: 1.02, from: asleep ? 0.42 : 0.86, to: 1.84, body: asleep, seed: n + 3 }));
  else {
    k.at(cx, 0.276, z0 + B - 0.34, 0.04 * s, () => foldedQuilt(k, "fabric#7f8ea3", 0.62, 0.42, 0.1, n + 1));
    k.strap("fabric#22262b", [[s * (x0 + 0.02), 0.284, cz - 0.05], [cx - s * 0.1, 0.3, cz - 0.07], [cx, 0.302, cz - 0.05]], 0.048, [0, 1, 0], 0.002);
    k.strap("fabric#22262b", [[cx + s * 0.02, 0.3, cz - 0.02], [cx + s * 0.3, 0.298, cz + 0.05], [s * (x1 - 0.02), 0.284, cz - 0.02]], 0.048, [0, 1, 0], 0.002);
    k.box("steel", 0.07, 0.016, 0.052, cx + s * 0.01, 0.298, cz - 0.04, { bevel: 0.004, ry: 0.2 });
  }
  const px = s * 1.28;
  k.at(px, 0.62, z0 - 0.018, 0, () => {
    k.box("plastic#c9c6bb", 0.4, 0.2, 0.024, 0, 0, 0, { bevel: 0.006 });
    k.box("plastic#d6d3c8", 0.15, 0.14, 0.004, 0.1, 0.03, 0.0135, { bevel: 0.0015 });
    k.print(plateKey("OXYGEN", 0.09, 0.016, "#d6d3c8", "#1f7a45"), 0.09, 0.016, 0.1, 0.1, 0.0165);
    k.lathe("rubber#1c1d1f", [[0.022, 0], [0.024, 0.01], [0.01, 0.014], [0, 0.012]], 0, 0, 0, { sides: 24 });
    for (let i = 0; i < 3; i++) k.box(i ? "plastic#8b8f90" : "glow1.4#8fd0ff", 0.018, 0.018, 0.005, -0.15 + i * 0.027, 0.05, 0.013, { bevel: 0.002 });
    k.pipe("rubber#1c1d1f", [[-0.12, 0.13, 0.012], [-0.12, 0.17, 0.06], [-0.1, 0.13, 0.13]], 0.006, { bend: 0.05, sides: 8 });
    k.cyl("plastic#26282a", 0.017, 0.05, -0.095, 0.095, 0.14, { r2: 0.012, sides: 18 });
    k.cyl(n % 3 ? "plastic#8d9294" : "glow60#ffd9a8", 0.012, 0.004, -0.095, 0.093, 0.14, { sides: 16, bevel: 0 });
  });
  if (n < 2) k.box(LINING, 0.02, 0.5, 0.3, s * (X - 0.03), 0.3, z0 + 0.2, { bevel: 0.004 });
  if (z0 > 1) {
    const wall = new THREE.Shape([[0.62, 0.16] as const, [X - 0.02, 0.16] as const, ...ARCH.filter(([x]) => x > 0.62).reverse().map(([x, y]) => [x - 0.02, y - 0.03] as const)].map(([x, y]) => new THREE.Vector2(s * x, y)));
    k.extrude("laminate#d3d0c5", wall, 0.03, { bevel: 0.004, matrix: new THREE.Matrix4().setPosition(0, 0, z0 - 0.035) });
    k.pipe("steel#a9adaf", [[s * 0.7, 0.55, z0 - 0.05], [s * 0.7, 0.55, z0 - 0.085], [s * 0.7, 0.8, z0 - 0.085], [s * 0.7, 0.8, z0 - 0.05]], 0.009, { bend: 0.02 });
  }
  k.pipe("alu#a5a9ab", [[s * (A + 0.13), H - 0.03, z0 + 0.03], [s * (A + 0.13), H - 0.03, z0 + B - 0.03]], 0.006);
  const drawn = n === 4 ? 1.75 : 0.32;
  const folds = 90;
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= 6; j++) for (let i = 0; i <= folds; i++) {
    const u = i / folds;
    position.push(s * (A + 0.13) + Math.sin(u * Math.PI * (n === 4 ? 26 : 17) + j * 0.1) * (0.02 + j * 0.002), H - 0.04 - (j / 6) * (H - 0.22), z0 + B - 0.05 - u * drawn);
    uv.push(u * 1.8, j / 6);
  }
  for (let j = 0; j < 6; j++) for (let i = 0; i < folds; i++) {
    const p = j * (folds + 1) + i;
    const quad = [p, p + folds + 1, p + 1, p + 1, p + folds + 1, p + folds + 2];
    index.push(...quad, ...[...quad].reverse().map((q) => q + 7 * (folds + 1)));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([...position, ...position], 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute([...uv, ...uv], 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo("fabric#46586d", g);
  k.print(plateKey(`${n + 1}`, 0.05, 0.05, "#d3d0c5", "#33383c"), 0.05, 0.05, s * 0.72, H - 0.2, z0 - 0.0185);
}

function entry(k: Kit) {
  k.box("paint#e0b010", 0.6, 0.004, 0.02, 0, 0.0305, 0.62, { bevel: 0 });
  k.box("rubber#101112", 0.56, 0.003, 0.56, 0, 0.0305, 0.32, { bevel: 0 });
  for (let i = 0; i < 2; i++) k.box("tread#8d9195", 0.5, 0.004, 0.2, 0, 0.033, 0.19 + i * 0.26, { bevel: 0.001 });
  k.pipe("steel#a9adaf", [[-0.3, 0.03, 0.04], [-0.3, 0.52, 0.05], [-0.3, 0.52, 0.6], [-0.3, 0.03, 0.62]], 0.012, { bend: 0.06 });
  k.print(plateKey(["CREW REST", "Fasten belt when the sign is lit", "No smoking"], 0.42, 0.16, "#d9d6cc", "#7b2320"), 0.42, 0.16, 0, H - 0.3, 0.003);
  k.box("glow1.8#ffb84a", 0.13, 0.034, 0.004, 0, H - 0.17, 0.004, { bevel: 0.001 });
  k.box("plastic#d8d6cd", 0.06, 0.21, 0.045, 0.5, 0.62, 0.024, { bevel: 0.014 });
  k.cyl("paint#a3161a", 0.045, 0.28, -0.72, 0.17, 0.07, { sides: 24, bevel: 0.012 });
  k.box("steel", 0.1, 0.012, 0.1, -0.72, 0.36, 0.06, { bevel: 0.003 });
}
