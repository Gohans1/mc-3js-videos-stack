import { fbm, mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit, V3 } from "../kit";
import { drawnKey } from "../prints";
import { pictogram, text } from "../signs";
import { flagpole, jerseyBarrier, sandbagWall, signPost, utilityPole } from "./shared";

const smooth = THREE.MathUtils.smoothstep;

/** Shared layout of the Chinese border checkpoint, in metres. The road runs along z, the gate sits at z 0, China is at +z. */
export const CK = {
  roadHalf: 4.5,
  shoulder: 6.6,
  gateZ: 0,
  inboundZ: 5.6,
  backGateZ: -16,
  fenceL: -13.5,
  fenceR: 14.2,
  fenceBack: -16,
  fenceFront: 26,
  pad: { x0: 4.6, x1: 13.8, z0: -5.8, z1: 4.6, y: 0.03 },
  booth: { x: 6.9, z: 1.0 },
  canopy: { x: 11.1, z: -3.2 },
  sandbag: { x: -5.6, z: -3.4 },
  suv: { x: 7.6, z: 9.8, ry: 0, pad: { x0: 5.4, x1: 10.6, z0: 6.6, z1: 13.4 } },
  pickup: { x: -9.8, z: -11.0, ry: 0.12 },
  flag: { x: -11.8, z: -2.5, h: 9.2 },
  poles: { x: -8.4, zs: [20, 6.5, -4, -17.5, -28, -40, -52, -64, -76] },
  cornL: { x0: -40, x1: -16.6, z0: -44, z1: 7.5 },
  cornR: { x0: 16.6, x1: 40, z0: -44, z1: 7.5 },
  ditch: { x0: -7.45, x1: -6.75 },
} as const;

/** Rolling ground: flat across the road, fields and yard, low hills beyond the fields and behind the border road. */
export function groundAt(x: number, z: number) {
  const valley = smooth(Math.abs(x), 6.5, 18);
  const back = smooth(-z, 46, 80) * valley;
  const side = smooth(Math.abs(x), 44, 70);
  const k = Math.max(back, side);
  if (k <= 0) return 0;
  const n = fbm(x * 0.016 + 3.1, z * 0.016 - 1.7, 3, 23);
  const n2 = fbm(x * 0.045 - 2, z * 0.045 + 5, 2, 11);
  return k * (5 + 11 * n + 2.5 * n2);
}

export function terrain(k: Kit) {
  const axis: number[] = [-170, -140, -112, -92];
  for (let v = -90; v <= 90; v += 2.5) axis.push(v);
  axis.push(92, 112, 140, 170);
  const n = axis.length;
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (const z of axis)
    for (const x of axis) {
      position.push(x, groundAt(x, z), z);
      uv.push(x, -z);
    }
  for (let j = 0; j + 1 < n; j++)
    for (let i = 0; i + 1 < n; i++) {
      const p = j * n + i;
      index.push(p, p + n, p + 1, p + 1, p + n, p + n + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo("field#4f5a3a", g);
}

function arrowMark(k: Kit, x: number, z: number, towardMinusZ: boolean) {
  const shape = new THREE.Shape();
  shape.moveTo(-0.09, -1.3);
  shape.lineTo(0.09, -1.3);
  shape.lineTo(0.09, 0.15);
  shape.lineTo(0.34, 0.15);
  shape.lineTo(0, 0.95);
  shape.lineTo(-0.34, 0.15);
  shape.lineTo(-0.09, 0.15);
  shape.closePath();
  const m = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  if (!towardMinusZ) m.premultiply(new THREE.Matrix4().makeRotationY(Math.PI));
  m.setPosition(x, 0.031, z);
  k.extrude("paint#d8d8d0", shape, 0.006, { bevel: 0, matrix: m });
}

export function road(k: Kit) {
  const R = CK.roadHalf;
  const S = CK.shoulder;
  k.floor("asphalt#4a4a48", -R, -150, R, 170, 0.02);
  k.floor("gravel#8a8272", -S, -150, -R, 170, 0.012);
  k.floor("gravel#8a8272", R, -150, S, 170, 0.012);
  // concrete apron in front of the booth and canopy
  k.floor("concrete#9a968c", CK.pad.x0, CK.pad.z0, CK.pad.x1, CK.pad.z1, CK.pad.y);
  k.floor("concrete#8f8b82", CK.suv.pad.x0, CK.suv.pad.z0, CK.suv.pad.x1, CK.suv.pad.z1, 0.028);
  // drainage ditch along the left verge
  k.floor("mud#3a332a", CK.ditch.x0, -150, CK.ditch.x1, 170, 0.006);
  for (const x of [CK.ditch.x0 - 0.05, CK.ditch.x1 + 0.05]) k.box("concrete#8a867c", 0.12, 0.07, 320, x, 0, 10, { bevel: 0.012 });
  for (let z = -12; z <= 22; z += 4.2) k.box("concrete#8a867c", 0.86, 0.045, 0.5, (CK.ditch.x0 + CK.ditch.x1) / 2, 0.004, z, { bevel: 0.01 });

  // lane markings
  const mark = (mat: string, w: number, d: number, x: number, z: number) => k.box(mat, w, 0.006, d, x, 0.026, z, { bevel: 0 });
  mark("paint#d8b21c", 0.13, 320, -0.16, 10);
  mark("paint#d8b21c", 0.13, 320, 0.16, 10);
  mark("paint#d8d8d0", 0.15, 320, -3.9, 10);
  mark("paint#d8d8d0", 0.15, 320, 3.9, 10);
  mark("paint#d8d8d0", 3.45, 0.4, 2.05, 4.0);
  mark("paint#d8d8d0", 3.45, 0.4, -2.05, 7.4);
  arrowMark(k, 2.0, 11.5, true);
  arrowMark(k, -2.0, 13.5, false);
  arrowMark(k, 2.0, -8.5, true);
  arrowMark(k, -2.0, -6.5, false);

  // patches, cracks, stains
  k.floor("asphalt#3a3a38", 0.6, 14.5, 3.3, 17.8, 0.022);
  k.floor("asphalt#3f3f3c", -3.6, -6.2, -1.2, -2.6, 0.022);
  k.floor("asphalt#3d3d3b", 1.0, -3.4, 3.6, -1.2, 0.022);
  k.box("asphalt#2c2c2a", 0.035, 0.004, 4.2, -2.5, 0.024, 12.5, { ry: 0.16, bevel: 0 });
  k.box("asphalt#2c2c2a", 0.03, 0.004, 2.6, 1.4, 0.024, 16.5, { ry: -0.3, bevel: 0 });
  k.box("asphalt#2c2c2a", 0.03, 0.004, 3.4, 3.0, 0.024, -6.5, { ry: 0.1, bevel: 0 });
  k.stain("stain_tyre", 3.4, 22, 2.0, 8, 0.026);
  k.stain("stain_tyre", 3.4, 24, -2.0, 2, 0.026);
  k.stain("stain_tyre", 3.4, 18, 2.0, -14, 0.026);
  k.stain("stain_oil", 2.6, 2.6, 1.9, 3.0, 0.0265);
  k.stain("stain_oil", 2.2, 2.2, -1.8, 9.6, 0.0265);
  k.stain("stain_oil", 2.0, 2.0, 2.2, -6.0, 0.0265);
  k.stain("stain_grime", 7, 7, 6.6, 3.2, 0.031);
  k.stain("stain_grime", 6, 6, 8.2, 9.2, 0.029);
  k.stain("stain_grime", 5, 5, 10.5, -3.0, 0.031);
  k.stain("stain_grime", 4, 10, 2.0, 0.5, 0.0265);

  // manhole cover
  k.cyl("steel#4a4a46", 0.36, 0.014, 2.7, 0.02, 10.4, { sides: 24, bevel: 0.002 });
  k.cyl("steel#3a3a36", 0.27, 0.016, 2.7, 0.02, 10.4, { sides: 24, bevel: 0.002 });

  // speed bump across both lanes
  k.box("rubber#262624", 8.5, 0.05, 0.36, 0, 0.02, 7.0, { bevel: 0.022 });
  for (let i = 0; i < 8; i++) k.box("paint#e0b21c", 0.55, 0.054, 0.365, -3.6 + i * 1.03, 0.02, 7.0, { bevel: 0.02 });
}

export function boomGate(k: Kit, x: number, z: number, ry: number, len: number, opts: { stop?: boolean; catchAt?: number } = {}) {
  const seg = 0.55;
  const n = Math.max(2, Math.round(len / seg));
  const L = n * seg;
  const armY = 1.06;
  k.at(x, 0, z, ry, () => {
    k.box("steel#55595c", 0.62, 0.07, 0.56, 0, 0, 0, { bevel: 0.012 });
    k.box("paint#e2b21e", 0.44, 1.1, 0.38, 0, 0.07, 0, { bevel: 0.025 });
    k.box("paint#1e2022", 0.46, 0.2, 0.4, 0, 0.07, 0, { bevel: 0.02 });
    k.box("paint#2a2c2e", 0.48, 0.05, 0.42, 0, 1.17, 0, { bevel: 0.015 });
    k.print("print_hazard", 0.38, 0.06, 0, 1.07, 0.193);
    k.print("print_hazard", 0.38, 0.06, 0, 1.07, -0.193, { ry: Math.PI });
    k.print("print_hazard", 0.32, 0.05, 0.223, 1.075, 0, { ry: Math.PI / 2 });
    k.print("print_hazard", 0.32, 0.05, -0.223, 1.075, 0, { ry: -Math.PI / 2 });
    k.box("steel#6a6f72", 0.2, 0.28, 0.14, 0.3, 0.92, 0, { bevel: 0.02 });
    k.cyl("steel#8a9093", 0.035, 0.2, 0.36, armY + 0.05, 0, { axis: "z", sides: 12 });
    k.box("plastic#1c1e20", 0.13, 0.1, 0.13, -0.12, 1.22, 0, { bevel: 0.02 });
    k.cyl("glow2.6#ff2a1e", 0.045, 0.11, -0.12, 1.32, 0, { sides: 12 });
    for (let i = 0; i < n; i++) {
      const mat = i % 2 ? "paint#f0efe8" : "paint#c8201c";
      k.box(mat, seg, 0.11, 0.065, 0.42 + (i + 0.5) * seg, armY, 0, { bevel: 0.012 });
    }
    k.box("steel#4a4e50", L, 0.02, 0.075, 0.42 + L / 2, armY, 0, { bevel: 0.004 });
    k.box("paint#c8201c", 0.06, 0.13, 0.08, 0.42 + L + 0.02, armY - 0.01, 0, { bevel: 0.015 });
    k.box("glow2.2#ff3020", 0.02, 0.08, 0.05, 0.42 + L + 0.055, armY + 0.025, 0, { bevel: 0.004 });
    if (opts.stop !== false) {
      const sx = 0.42 + L * 0.52;
      k.cyl("steel#7a8083", 0.012, 0.14, sx - 0.12, armY - 0.14, 0, { sides: 6 });
      k.cyl("steel#7a8083", 0.012, 0.14, sx + 0.12, armY - 0.14, 0, { sides: 6 });
      k.box("paint#c8201c", 0.58, 0.58, 0.025, sx, armY - 0.72, 0, { bevel: 0.006 });
      k.print("print_drawn_ck_stop", 0.56, 0.56, sx, armY - 0.43, 0.016);
      k.print("print_drawn_ck_stop", 0.56, 0.56, sx, armY - 0.43, -0.016, { ry: Math.PI });
    }
    const rx = opts.catchAt ?? 0.42 + L + 0.06;
    k.box("concrete#8f8b82", 0.34, 0.1, 0.34, rx, 0, 0, { bevel: 0.02 });
    k.cyl("steel#7a8083", 0.045, 0.9, rx, 0.1, 0, { sides: 10 });
    k.box("steel#7a8083", 0.2, 0.05, 0.15, rx, 1.0, 0, { bevel: 0.01 });
    k.box("steel#7a8083", 0.05, 0.16, 0.15, rx - 0.075, 1.0, 0, { bevel: 0.008 });
    k.box("steel#7a8083", 0.05, 0.16, 0.15, rx + 0.075, 1.0, 0, { bevel: 0.008 });
  });
}

export function guardBooth(k: Kit, x: number, z: number, ry = 0) {
  const W = 2.5;
  const D = 2.3;
  const H = 2.34;
  const P = 0.16;
  const [hw, hd, t] = [W / 2, D / 2, 0.1];
  k.at(x, 0, z, ry, () => {
    k.box("concrete#8f8b82", W + 0.3, P, D + 0.3, 0, 0, 0, { bevel: 0.02 });
    k.wall("paint#e6e6e0", -hw, hd, hw, hd, P, H, t, [{ u0: 0.55, u1: 1.95, v0: 0.95, v1: 1.95 }]);
    k.wall("paint#e6e6e0", -hw, -hd, -hw, hd, P, H, t, [{ u0: 0.55, u1: 1.75, v0: 0.95, v1: 1.95 }]);
    k.wall("paint#e6e6e0", hw, hd, hw, -hd, P, H, t, [{ u0: 0.7, u1: 1.6, v0: 1.1, v1: 1.9 }]);
    k.wall("paint#e6e6e0", hw, -hd, -hw, -hd, P, H, t, [
      { u0: 0.2, u1: 1.05, v0: 0, v1: 2.0 },
      { u0: 0.9, u1: 1.6, v0: 1.0, v1: 1.85 },
    ]);
    // blue lower band and corner pilasters
    const band = (w: number, d: number, px: number, pz: number) => k.box("paint#245a9e", w, 0.86, d, px, P, pz, { bevel: 0.008 });
    band(W + 0.04, 0.025, 0, hd + t / 2 + 0.006);
    band(W + 0.04, 0.025, 0, -hd - t / 2 - 0.006);
    band(0.025, D + 0.04, hw + t / 2 + 0.006, 0);
    band(0.025, D + 0.04, -hw - t / 2 - 0.006, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("paint#245a9e", 0.14, H, 0.14, sx * hw, P, sz * hd, { bevel: 0.012 });

    const win = (w: number, h: number, px: number, py: number, pz: number, wry: number, glow: number) => {
      k.at(px, py, pz, wry, () => {
        k.box("alu#c8ccce", w + 0.12, 0.06, 0.15, 0, h / 2 - 0.03, 0, { bevel: 0.008 });
        k.box("alu#c8ccce", w + 0.12, 0.06, 0.15, 0, -h / 2 - 0.03, 0, { bevel: 0.008 });
        k.box("alu#c8ccce", 0.06, h, 0.15, -w / 2 - 0.02, -h / 2, 0, { bevel: 0.008 });
        k.box("alu#c8ccce", 0.06, h, 0.15, w / 2 + 0.02, -h / 2, 0, { bevel: 0.008 });
        k.box("alu#c8ccce", 0.045, h, 0.07, 0, -h / 2, 0, { bevel: 0.006 });
        k.sheet("glass", w, h, 0, 0, 0.012);
        k.sheet(`glow${glow}#ffd9a0`, w + 0.5, h + 0.5, 0, 0, -0.55);
      });
    };
    win(1.4, 1.0, 0, P + 1.45, hd, 0, 1.15);
    win(1.2, 1.0, -hw, P + 1.45, 0, -Math.PI / 2, 1.1);
    win(0.9, 0.8, hw, P + 1.5, 0, Math.PI / 2, 0.95);
    win(0.7, 0.85, 0, P + 1.42, -hd, Math.PI, 0.95);

    // silhouettes inside, in front of the warm glow
    k.box("plastic#2a2c2e", 1.5, 0.05, 0.42, 0, 1.0, 0.86, { bevel: 0.01 });
    k.box("plastic#2a2c2e", 0.42, 0.3, 0.035, 0.32, 1.08, 0.9, { bevel: 0.008 });
    k.box("plastic#2a2c2e", 0.1, 0.06, 0.1, 0.32, 1.05, 0.9, { bevel: 0.01 });
    k.box("plastic#2a2c2e", 0.5, 0.55, 0.07, -0.35, 1.02, 0.78, { bevel: 0.02 });
    k.box("plastic#2c2e30", 0.28, 0.05, 1.2, -0.98, 1.05, 0, { bevel: 0.01 });
    k.cyl("steel#b8bcbe", 0.045, 0.28, -0.98, 1.1, 0.3, { sides: 12 });
    k.box("plastic#2a2c2e", 0.16, 0.12, 0.24, -0.98, 1.1, -0.25, { bevel: 0.015 });

    // roof slab, blue fascia, corrugated top
    k.box("concrete#9a968c", W + 0.44, 0.14, D + 0.44, 0, P + H, 0, { bevel: 0.02 });
    k.box("paint#245a9e", W + 0.48, 0.2, 0.06, 0, P + H - 0.03, hd + 0.25, { bevel: 0.012 });
    k.box("paint#245a9e", W + 0.48, 0.2, 0.06, 0, P + H - 0.03, -hd - 0.25, { bevel: 0.012 });
    k.box("paint#245a9e", 0.06, 0.2, D + 0.48, hw + 0.25, P + H - 0.03, 0, { bevel: 0.012 });
    k.box("paint#245a9e", 0.06, 0.2, D + 0.48, -hw - 0.25, P + H - 0.03, 0, { bevel: 0.012 });
    k.box("corrugated#8a8f92", W + 0.5, 0.035, D + 0.5, 0, P + H + 0.14, 0, { bevel: 0.008 });

    // roof sign
    k.box("paint#f0efe8", 2.3, 0.56, 0.05, 0, 2.7, 1.38, { bevel: 0.012 });
    k.box("paint#1f4f9a", 2.22, 0.48, 0.06, 0, 2.74, 1.39, { bevel: 0.012 });
    k.print("print_drawn_ck_booth", 2.1, 0.441, 0, 2.98, 1.425);
    for (const sx of [-0.8, 0.8]) k.box("steel#7d8487", 0.05, 0.32, 0.05, sx, 2.64, 1.36, { bevel: 0.006 });

    // roof strobe, CCTV, AC unit, wall lamp
    k.box("plastic#1c1e20", 0.17, 0.06, 0.17, -1.15, 2.68, 1.1, { bevel: 0.02 });
    k.cyl("glow2.4#ff2a1e", 0.065, 0.12, -1.15, 2.74, 1.1, { sides: 12 });
    k.pipe("steel#7d8487", [[1.3, 2.32, 1.2], [1.42, 2.5, 1.32], [1.46, 2.56, 1.4]], 0.022, { bend: 0.08, sides: 8 });
    k.box("paint#e6e6e0", 0.13, 0.13, 0.34, 1.46, 2.44, 1.44, { bevel: 0.02, rx: 0.32, ry: -0.45 });
    k.cyl("glassDark#1a2024", 0.045, 0.03, 1.52, 2.45, 1.6, { axis: "z", sides: 12, ry: -0.45 });
    k.box("paint#dcdcd6", 0.34, 0.62, 0.86, hw + t / 2 + 0.19, 1.72, -0.35, { bevel: 0.025 });
    k.cyl("plastic#2a2c2e", 0.24, 0.03, hw + t / 2 + 0.37, 2.03, -0.35, { axis: "x", sides: 20 });
    for (const sz of [-0.6, -0.1]) k.box("steel#7d8487", 0.36, 0.04, 0.04, hw + t / 2 + 0.18, 1.66, sz, { bevel: 0.006 });
    k.pipe("steel#7d8487", [[-1.3, 2.42, 1.2], [-1.3, 2.5, 1.42]], 0.02, { bend: 0.06, sides: 8 });
    k.box("glow1.8#ffe4b4", 0.18, 0.06, 0.22, -1.3, 2.42, 1.44, { bevel: 0.02 });

    // back door and step
    k.box("paint#2f5f8f", 0.85, 2.0, 0.05, 0.625, P, -hd, { bevel: 0.012 });
    k.box("steel#b8bcbe", 0.04, 0.16, 0.06, 0.32, 1.1, -hd - 0.04, { bevel: 0.01 });
    k.box("concrete#8f8b82", 1.1, 0.14, 0.5, 0.625, 0, -hd - 0.32, { bevel: 0.02 });
  });
}

function chair(k: Kit, x: number, z: number, ry: number, colour: string) {
  k.at(x, 0, z, ry, () => {
    k.box(`paint${colour}`, 0.42, 0.04, 0.42, 0, 0.44, 0, { bevel: 0.015 });
    k.box(`paint${colour}`, 0.42, 0.42, 0.035, 0, 0.48, -0.2, { bevel: 0.015, rx: -0.12 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("steel#7d8487", 0.025, 0.44, 0.025, sx * 0.17, 0, sz * 0.17, { bevel: 0.004 });
  });
}

export function canopy(k: Kit, x: number, z: number, ry = 0) {
  const W = 4.6;
  const D = 4.0;
  const H = 3.3;
  const [hw, hd] = [W / 2, D / 2];
  k.at(x, 0, z, ry, () => {
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        k.box("concrete#8f8b82", 0.32, 0.12, 0.32, sx * (hw - 0.12), 0, sz * (hd - 0.12), { bevel: 0.02 });
        k.box("steel#8a9093", 0.1, H, 0.1, sx * (hw - 0.12), 0.12, sz * (hd - 0.12), { bevel: 0.012 });
      }
    for (const sz of [-1, 1]) k.box("steel#7d8487", W, 0.12, 0.08, 0, H, sz * (hd - 0.12), { bevel: 0.01 });
    for (const sx of [-1, 1]) k.box("steel#7d8487", 0.08, 0.12, D, sx * (hw - 0.12), H, 0, { bevel: 0.01 });
    for (const i of [-1, 0, 1]) k.box("steel#7d8487", 0.06, 0.1, D, i * (hw - 0.12) * 0.55, H + 0.02, 0, { bevel: 0.008 });
    k.box("corrugated#8f9497", W + 0.5, 0.05, D + 0.6, 0, H + 0.14, 0, { bevel: 0.01, rx: 0.07 });
    k.box("paint#245a9e", W + 0.52, 0.2, 0.05, 0, H + 0.05, hd + 0.3, { bevel: 0.01 });
    k.box("paint#245a9e", W + 0.52, 0.2, 0.05, 0, H + 0.2, -hd - 0.3, { bevel: 0.01 });
    k.cyl("steel#7d8487", 0.015, 0.35, 0, H - 0.25, 0, { sides: 6 });
    k.cyl("paint#2a2c2e", 0.22, 0.12, 0, H - 0.37, 0, { r2: 0.08, sides: 16 });
    k.cyl("glow2.2#fff0d0", 0.09, 0.03, 0, H - 0.4, 0, { sides: 12 });
    k.pipe("plastic#3a3d40", [[hw + 0.2, H + 0.08, hd + 0.3], [hw + 0.2, 0.2, hd + 0.3], [hw + 0.2, 0.05, hd + 0.45]], 0.035, { bend: 0.12, sides: 8 });

    // inspection table and kit under the canopy
    k.box("paint#d8d8d2", 1.6, 0.05, 0.72, 0.1, 0.74, 0.3, { bevel: 0.012 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("steel#7d8487", 0.04, 0.74, 0.04, 0.1 + sx * 0.72, 0, 0.3 + sz * 0.3, { bevel: 0.006 });
    k.box("paint#2a5a9a", 0.34, 0.035, 0.26, -0.3, 0.79, 0.3, { bevel: 0.008, ry: 0.2 });
    k.box("paint#f0efe8", 0.3, 0.012, 0.22, -0.3, 0.825, 0.3, { bevel: 0.002, ry: 0.2 });
    k.cyl("steel#b8bcbe", 0.045, 0.28, 0.45, 0.79, 0.22, { sides: 12 });
    k.cyl("paint#2a6a3a", 0.05, 0.06, 0.45, 1.07, 0.22, { sides: 12 });
    k.box("plastic#1c1e20", 0.2, 0.13, 0.1, 0.72, 0.79, 0.36, { bevel: 0.015, ry: -0.25 });
    k.cyl("steel#8a9093", 0.008, 0.42, 0.72, 0.92, 0.32, { sides: 5 });
    chair(k, -0.85, 0.75, 0.5, "#2a5a9a");
    chair(k, 1.15, -0.25, -1.2, "#b23a2a");
    // water dispenser
    k.box("paint#e6e6e0", 0.32, 0.92, 0.32, -1.75, 0, -1.2, { bevel: 0.02 });
    k.cyl("paint#4a8ac8", 0.13, 0.42, -1.75, 0.92, -1.2, { sides: 16 });
    k.cyl("paint#e6e6e0", 0.05, 0.1, -1.75, 0.92, -1.2, { sides: 12 });
    // standing inspection board
    k.box("steel#7d8487", 0.06, 1.5, 0.06, 1.55, 0, 1.5, { bevel: 0.01 });
    k.box("steel#7d8487", 0.7, 0.05, 0.5, 1.55, 0, 1.5, { bevel: 0.012 });
    k.box("paint#f0efe8", 1.3, 0.92, 0.04, 1.55, 1.42, 1.53, { bevel: 0.012 });
    k.print("print_drawn_ck_inspect", 1.24, 0.86, 1.55, 1.88, 1.556);
    // fire extinguisher by the front-left post
    k.cyl("paint#c8201c", 0.075, 0.46, -2.0, 0.03, 1.72, { sides: 14 });
    k.cyl("plastic#1c1e20", 0.03, 0.1, -2.0, 0.49, 1.72, { sides: 8 });
  });
}

export function sandbagPost(k: Kit, x: number, z: number, ry = 0) {
  k.at(x, 0, z, ry, () => {
    sandbagWall(k, 0, 0, 0, 2.4, 5);
    sandbagWall(k, 1.2, -0.55, Math.PI / 2, 1.1, 4);
    sandbagWall(k, -1.2, -0.5, Math.PI / 2, 1.0, 3);
    k.box("timber#8a6a45", 0.62, 0.34, 0.4, 0.55, 0, -0.85, { bevel: 0.015, ry: 0.15 });
    k.box("timber#6f5436", 0.64, 0.05, 0.42, 0.55, 0.34, -0.85, { bevel: 0.01, ry: 0.15 });
    k.cyl("steel#b8bcbe", 0.045, 0.28, 0.42, 0.39, -0.82, { sides: 12 });
    k.cyl("paint#2a6a3a", 0.05, 0.06, 0.42, 0.67, -0.82, { sides: 12 });
    k.box("paint#2a5a9a", 0.36, 0.04, 0.32, -0.55, 0.42, -0.8, { bevel: 0.01 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("steel#7d8487", 0.025, 0.42, 0.025, -0.55 + sx * 0.15, 0, -0.8 + sz * 0.13, { bevel: 0.004, rz: sx * 0.12 });
  });
}

export function flagArea(k: Kit, x: number, z: number, h: number) {
  k.box("brick#7d5a4d", 1.9, 0.34, 1.9, x, 0, z, { bevel: 0.03 });
  k.floor("dirt#4a3f30", x - 0.85, z - 0.85, x + 0.85, z + 0.85, 0.345);
  k.box("concrete#8f8b82", 0.8, 0.28, 0.8, x, 0.34, z, { bevel: 0.03 });
  k.at(x, 0.62, z, 0, () => flagpole(k, 0, 0, h, "print_china_flag"));
  for (const [dx, dz, r] of [[-0.65, -0.6, 0.28], [0.6, -0.65, 0.3], [-0.62, 0.62, 0.26], [0.65, 0.55, 0.3], [0, -0.72, 0.24], [0.05, 0.72, 0.26]] as const)
    bush(k, x + dx, 0.34, z + dz, r, Math.round((dx + dz) * 100) + 5, "grass#3f5a2c", 1);
}

export function bush(k: Kit, x: number, y: number, z: number, r: number, seed: number, mat = "grass#46592f", detail: 0 | 1 = 1) {
  const rand = mulberry32(seed);
  for (let i = 0; i < 3; i++) {
    const g = new THREE.IcosahedronGeometry(r * (0.7 + rand() * 0.5), detail);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x + (rand() - 0.5) * r * 1.2, y + r * 0.55 + rand() * r * 0.3, z + (rand() - 0.5) * r * 1.2),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rand(), rand() * 6.28, rand())),
      new THREE.Vector3(1, 0.72 + rand() * 0.3, 1),
    );
    k.geo(mat, g, m);
  }
}

export function poplar(k: Kit, x: number, z: number, h: number, seed: number) {
  const rand = mulberry32(seed);
  const y0 = groundAt(x, z);
  k.cyl("bark#5a4a3a", 0.16 * (h / 10), h * 0.55, x, y0 - 0.15, z, { r2: 0.06 * (h / 10), sides: 7 });
  const blobs = 10;
  for (let i = 0; i < blobs; i++) {
    const t = i / (blobs - 1);
    const y = y0 + h * (0.26 + 0.7 * t);
    const rad = h * (0.055 + 0.045 * Math.sin(t * Math.PI)) * (0.85 + rand() * 0.3);
    const g = new THREE.IcosahedronGeometry(rad, 1);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x + (rand() - 0.5) * rad * 0.9, y, z + (rand() - 0.5) * rad * 0.9),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rand() * 0.5, rand() * 6.28, rand() * 0.5)),
      new THREE.Vector3(1, 1.9 + rand() * 0.4, 1),
    );
    k.geo(i % 3 === 0 ? "grass#3f5730" : "grass#33492a", g, m);
  }
}

function leafBlade(k: Kit, a: number, y: number, len: number, rise: number, droop: number, width: number, mat: string) {
  const [dx, dz] = [Math.cos(a), Math.sin(a)];
  const [sx, sz] = [-dz, dx];
  const at = (r: number, h: number, w: number, side: number) => [dx * r + sx * w * side, y + h, dz * r + sz * w * side] as const;
  const p0l = at(0.02, 0, width / 2, -1);
  const p0r = at(0.02, 0, width / 2, 1);
  const p1l = at(len * 0.55, rise, width * 0.34, -1);
  const p1r = at(len * 0.55, rise, width * 0.34, 1);
  const p2 = at(len, rise - droop, 0, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([...p0l, ...p0r, ...p1r, ...p1l, ...p2], 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 0.55, 0, 0.55, 0.5, 1], 2));
  g.setIndex([0, 1, 2, 0, 2, 3, 3, 2, 4]);
  k.geo(mat, g);
}

function stalk(k: Kit, mat: string, r0: number, r1: number, h: number, sides = 3) {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  for (let s = 0; s < sides; s++) {
    const a = (s / sides) * Math.PI * 2;
    position.push(Math.cos(a) * r0, 0, Math.sin(a) * r0, Math.cos(a) * r1, h, Math.sin(a) * r1);
    uv.push(s, 0, s, h);
  }
  for (let s = 0; s < sides; s++) {
    const [b0, t0, b1, t1] = [s * 2, s * 2 + 1, ((s + 1) % sides) * 2, ((s + 1) % sides) * 2 + 1];
    index.push(b0!, t1!, b1!, b0!, t0!, t1!);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo(mat, g);
}

export function cornPlant(k: Kit, h: number, seed: number) {
  const rand = mulberry32(seed);
  stalk(k, "reed#9aa25a", 0.026, 0.009, h, 3);
  const leaves = 6;
  for (let i = 0; i < leaves; i++) {
    const a = (i / leaves) * Math.PI * 2 + rand() * 0.7;
    const y = h * (0.26 + 0.62 * (i / leaves)) + rand() * 0.08;
    leafBlade(k, a, y, 0.5 + rand() * 0.28, 0.26 + rand() * 0.2, 0.28 + rand() * 0.2, 0.09, i % 2 ? "reed#7f9440" : "reed#8ea046");
  }
  k.at(0, h, 0, 0, () => stalk(k, "reed#b8a860", 0.012, 0.002, 0.26, 3));
}

function bigSign(k: Kit, x: number, z: number, ry: number, print: string, w: number, h: number, top: number) {
  k.at(x, 0, z, ry, () => {
    for (const sx of [-1, 1]) {
      k.box("concrete#8f8b82", 0.34, 0.16, 0.34, sx * (w / 2 - 0.22), 0, 0, { bevel: 0.02 });
      k.cyl("steel#8a9093", 0.055, top + h / 2 + 0.12, sx * (w / 2 - 0.22), 0.1, 0, { sides: 10 });
    }
    k.box("steel#7d8487", w + 0.08, h + 0.08, 0.035, 0, top - h / 2 - 0.04, 0.03, { bevel: 0.008 });
    k.print(print, w, h, 0, top, 0.052);
    k.box("steel#7d8487", w + 0.08, 0.04, 0.09, 0, top + h / 2 + 0.02, 0.03, { bevel: 0.008 });
  });
}

export function signs(k: Kit) {
  bigSign(k, -8.7, 2.6, 0, "print_china_border", 2.2, 0.7, 2.75);
  signPost(k, -8.0, 8.2, 0, "print_china_warning", 1.8, 0.9, { height: 2.15 });
  // guidance signs for inbound traffic on the right verge, clear of the SUV pad and the last barrier
  signPost(k, 5.7, 16.0, 0, "print_road_sign", 1.6, 0.9, { height: 2.5 });
  signPost(k, 6.4, 14.3, 0, "print_drawn_ck_speed", 0.62, 0.62, { height: 2.0 });
  // border zone board on the back fence, right of the gate
  k.at(8.6, 0, CK.fenceBack + 0.12, 0, () => {
    for (const sx of [-1, 1]) k.cyl("steel#8a9093", 0.045, 2.5, sx * 0.75, 0, 0, { sides: 8 });
    k.box("steel#7d8487", 1.88, 0.98, 0.035, 0, 1.5, 0.02, { bevel: 0.008 });
    k.print("print_drawn_ck_gate", 1.8, 0.9, 0, 1.99, 0.042);
  });
}

/** Low-poly tube along a polyline: 2 triangles per side per segment, so wires and barbed strands stay cheap. */
function tube(k: Kit, mat: string, pts: readonly V3[], r: number, sides = 4) {
  const position: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const n = pts.length;
  const up = new THREE.Vector3(0, 1, 0);
  let run = 0;
  for (let i = 0; i < n; i++) {
    const p = new THREE.Vector3(...pts[i]!);
    const a = new THREE.Vector3(...pts[Math.max(0, i - 1)]!);
    const b = new THREE.Vector3(...pts[Math.min(n - 1, i + 1)]!);
    const dir = b.sub(a).normalize();
    const side = new THREE.Vector3().crossVectors(dir, up).normalize();
    const nrm = new THREE.Vector3().crossVectors(side, dir).normalize();
    if (i) run += p.distanceTo(new THREE.Vector3(...pts[i - 1]!));
    for (let s = 0; s <= sides; s++) {
      const ang = (s / sides) * Math.PI * 2;
      const v = p.clone().addScaledVector(side, Math.cos(ang) * r).addScaledVector(nrm, Math.sin(ang) * r);
      position.push(v.x, v.y, v.z);
      uv.push(run, s / sides);
    }
  }
  for (let i = 0; i + 1 < n; i++)
    for (let s = 0; s < sides; s++) {
      const a = i * (sides + 1) + s;
      const b = a + sides + 1;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  k.geo(mat, g);
}

function coil(k: Kit, x0: number, z0: number, x1: number, z1: number, y: number, opts: { radius?: number; pitch?: number; seed?: number } = {}) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const ry = -Math.atan2(z1 - z0, x1 - x0);
  const radius = opts.radius ?? 0.36;
  const pitch = opts.pitch ?? 0.34;
  const random = mulberry32(opts.seed ?? 17);
  const rings = Math.max(2, Math.round(len / pitch));
  const ring = new THREE.TorusGeometry(radius, 0.0045, 4, 12);
  k.at(x0, y, z0, ry, () => {
    for (let i = 0; i < rings; i++) {
      const m = new THREE.Matrix4()
        .makeRotationFromEuler(new THREE.Euler((random() - 0.5) * 0.35, Math.PI / 2 + (random() - 0.5) * 0.25, (random() - 0.5) * 0.3))
        .setPosition((i + 0.5) * (len / rings), (random() - 0.5) * 0.08, (random() - 0.5) * 0.08);
      k.geo("steel#9aa0a3", ring, m);
    }
    for (const dy of [-radius * 0.55, 0, radius * 0.55]) {
      const pts: V3[] = [];
      for (let i = 0; i <= 8; i++) pts.push([(i / 8) * len, dy + Math.sin(i * 1.7) * 0.03, Math.cos(i * 1.3) * 0.04]);
      tube(k, "steel#9aa0a3", pts, 0.004, 4);
    }
  });
}

/** Chain-link perimeter fence: steel posts, mesh sheet, rails, three barbed strands and an optional concertina coil. */
function fence(k: Kit, x0: number, z0: number, x1: number, z1: number, opts: { height?: number; postEvery?: number; coil?: boolean; seed?: number } = {}) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const ry = -Math.atan2(z1 - z0, x1 - x0);
  const height = opts.height ?? 2.3;
  const n = Math.max(1, Math.round(len / (opts.postEvery ?? 3)));
  const random = mulberry32(opts.seed ?? 3);
  k.at(x0, 0, z0, ry, () => {
    for (let i = 0; i <= n; i++) {
      const x = (i / n) * len;
      k.cyl("steel#7d8588", 0.045, height + 0.15, x, 0, 0, { sides: 8 });
      k.box("steel#7d8588", 0.12, 0.05, 0.12, x, height + 0.12, 0, { bevel: 0.006 });
      if (i < n) {
        const mid = x + len / n / 2;
        k.sheet("mesh#8f979a", len / n, height - 0.12, mid, height / 2 + 0.02, 0);
        for (const y of [0.25, height * 0.5, height - 0.12]) k.box("steel#7d8588", len / n, 0.022, 0.022, mid, y, 0.02, { bevel: 0.002 });
      }
    }
    for (const y of [height * 0.35, height * 0.62, height * 0.9]) {
      const pts: V3[] = [];
      for (let i = 0; i <= 8; i++) pts.push([(i / 8) * len, y + Math.sin(i * 2.1 + random()) * 0.015, 0.035]);
      tube(k, "steel#8f979a", pts, 0.0035, 4);
    }
    for (const y of [height + 0.05, height + 0.2, height + 0.35]) {
      const pts: V3[] = [];
      for (let i = 0; i <= 8; i++) pts.push([(i / 8) * len, y + Math.sin(i * 1.9) * 0.025, 0.03]);
      tube(k, "steel#8f979a", pts, 0.003, 4);
    }
    if (opts.coil) coil(k, 0, 0, len, 0, height + 0.55, { seed: opts.seed });
  });
}

export function utilityLine(k: Kit) {
  const { x, zs } = CK.poles;
  const h = 9;
  for (const z of zs) utilityPole(k, x, z, 0, { height: h });
  const tops: [number, number][] = [
    [-0.85, h - 0.7 + 0.26],
    [-0.35, h - 0.7 + 0.26],
    [0.35, h - 0.7 + 0.26],
    [0.85, h - 0.7 + 0.26],
    [-0.85, h - 1.35 + 0.26],
    [-0.35, h - 1.35 + 0.26],
    [0.35, h - 1.35 + 0.26],
    [0.85, h - 1.35 + 0.26],
  ];
  for (let i = 0; i + 1 < zs.length; i++) {
    const z0 = zs[i]!;
    const z1 = zs[i + 1]!;
    for (const [dx, y] of tops) {
      const pts: V3[] = [];
      const sag = 0.55 + Math.abs(dx) * 0.1;
      for (let s = 0; s <= 8; s++) {
        const t = s / 8;
        pts.push([x + dx, y - sag * 4 * t * (1 - t), z0 + (z1 - z0) * t]);
      }
      tube(k, "steel#3a3d3f", pts, 0.011, 4);
    }
  }
  // street lamp on the pole at z 6.5, arm reaching over the road
  const lz = 6.5;
  k.pipe("steel#7d8487", [[x, 8.1, lz], [x + 1.5, 8.6, lz], [x + 3.3, 8.7, lz]], 0.035, { bend: 0.25, sides: 8 });
  k.box("paint#d8d8d2", 0.62, 0.1, 0.26, x + 3.55, 8.61, lz, { bevel: 0.03 });
  k.box("glow1.4#fff0d0", 0.5, 0.03, 0.2, x + 3.55, 8.59, lz, { bevel: 0.01 });
}

export function perimeter(k: Kit) {
  const { fenceL, fenceR, fenceBack, fenceFront } = CK;
  fence(k, fenceL, fenceBack, fenceL, fenceFront, { height: 2.3, postEvery: 3, seed: 31 });
  fence(k, fenceR, fenceBack, fenceR, fenceFront, { height: 2.3, postEvery: 3, seed: 32 });
  fence(k, fenceL, fenceBack, -5.4, fenceBack, { height: 2.3, postEvery: 2.8, seed: 33, coil: true });
  fence(k, 5.4, fenceBack, fenceR, fenceBack, { height: 2.3, postEvery: 2.8, seed: 34, coil: true });
  for (const sx of [-1, 1]) {
    const px = sx * 5.2;
    k.box("concrete#9a968c", 0.55, 2.7, 0.55, px, 0, fenceBack, { bevel: 0.03 });
    k.box("concrete#8f8b82", 0.68, 0.16, 0.68, px, 2.7, fenceBack, { bevel: 0.03 });
    for (let i = 0; i < 4; i++) k.box(i % 2 ? "paint#f0efe8" : "paint#c8201c", 0.57, 0.3, 0.57, px, 0.25 + i * 0.42, fenceBack, { bevel: 0.01 });
  }
  boomGate(k, 4.55, fenceBack, Math.PI, 9.0, { stop: false, catchAt: 9.5 });
}

export function cone(k: Kit, x: number, z: number, ry = 0) {
  k.at(x, 0, z, ry, () => {
    k.box("rubber#262624", 0.36, 0.035, 0.36, 0, 0, 0, { bevel: 0.012 });
    k.cyl("paint#d8402a", 0.15, 0.3, 0, 0.035, 0, { r2: 0.105, sides: 14, bevel: 0.004 });
    k.cyl("paint#f0efe8", 0.105, 0.12, 0, 0.335, 0, { r2: 0.078, sides: 14, bevel: 0.004 });
    k.cyl("paint#d8402a", 0.078, 0.26, 0, 0.455, 0, { r2: 0.028, sides: 14, bevel: 0.004 });
  });
}

export function clutter(k: Kit) {
  // cones marking the outbound lane and the booth corner
  for (const [x, z] of [[0.55, 2.6], [4.1, 3.2], [4.15, -1.4], [0.6, -1.6], [5.95, 5.4], [8.9, 6.2], [-0.55, 8.6], [-4.1, 9.2]] as const) cone(k, x, z, x * 0.7);
  // jersey barriers along both road edges, with a gap at the booth
  for (let z = -14; z <= 14; z += 2.06) {
    if (z > -1.2 && z < 3.4) continue;
    jerseyBarrier(k, 5.05, z, Math.PI / 2, "concrete#9a9790");
  }
  for (let z = -14; z <= 16; z += 2.06) {
    if (z > -4.8 && z < -0.6) continue;
    jerseyBarrier(k, -5.05, z, Math.PI / 2, "concrete#9a9790");
  }
  // red/white reflective bands on a few barriers
  for (const [x, z] of [[5.05, -3.7], [5.05, 6.6], [-5.05, 0.42], [-5.05, 10.72]] as const) {
    k.print("print_redwhite", 1.7, 0.16, x - 0.11, 0.86, z, { ry: -Math.PI / 2 });
    k.print("print_redwhite", 1.7, 0.16, x + 0.11, 0.86, z, { ry: Math.PI / 2 });
  }
  // trash bin by the booth
  k.cyl("paint#2a6a3a", 0.24, 0.72, 6.2, 0.03, 3.4, { r2: 0.28, sides: 16 });
  k.cyl("plastic#1c1e20", 0.3, 0.06, 6.2, 0.75, 3.4, { sides: 16 });
  // spare barrier stack on the pad corner
  k.at(12.6, 0.03, 3.6, 0.25, () => {
    jerseyBarrier(k, 0, 0, 0, "concrete#8f8c84");
    jerseyBarrier(k, 0.1, 0.8, 0.06, "concrete#8f8c84");
  });
}

export function patrolKit(k: Kit) {
  // light bar on the SUV roof (local origin at the SUV centre on the ground, front towards +z)
  k.box("plastic#1c1e20", 1.18, 0.07, 0.26, 0, 1.69, 0.12, { bevel: 0.02 });
  k.box("glow2.6#ff2a20", 0.44, 0.1, 0.22, -0.3, 1.75, 0.12, { bevel: 0.025 });
  k.box("glow2.6#2a6cff", 0.44, 0.1, 0.22, 0.3, 1.75, 0.12, { bevel: 0.025 });
  k.box("plastic#1c1e20", 0.08, 0.12, 0.24, 0, 1.74, 0.12, { bevel: 0.02 });
  k.cyl("steel#3a3d3f", 0.008, 0.5, -0.5, 1.73, 0.55, { sides: 5 });
  // plates: front at +z, rear at -z
  k.print("print_drawn_ck_plate", 0.44, 0.14, 0, 0.62, 2.32);
  k.print("print_drawn_ck_plate", 0.44, 0.14, 0, 0.5, -2.32, { ry: Math.PI });
}

export function registerPrints() {
  drawnKey("ck_plate", {
    w: 0.44,
    h: 0.14,
    pxPerM: 2400,
    draw(c, w, h) {
      c.fillStyle = "#f2f2ee";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#17191b";
      c.lineWidth = w * 0.025;
      c.strokeRect(w * 0.02, h * 0.08, w * 0.96, h * 0.84);
      text(c, "吉H·D7392", w * 0.4, h * 0.54, h * 0.4, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "警", w * 0.88, h * 0.54, h * 0.4, { align: "center", colour: "#c81e1e", weight: 800 });
    },
  });
  drawnKey("ck_booth", {
    w: 2.0,
    h: 0.42,
    pxPerM: 1000,
    draw(c, w, h) {
      c.fillStyle = "#1f4f9a";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#f2f2ee";
      c.lineWidth = w * 0.008;
      c.strokeRect(w * 0.012, h * 0.08, w * 0.976, h * 0.84);
      c.fillStyle = "#f2f2ee";
      c.beginPath();
      c.arc(h * 0.52, h * 0.5, h * 0.27, 0, 7);
      c.fill();
      pictogram.star!(c, h * 0.52, h * 0.5, h * 0.44, "#c81e1e");
      text(c, "边防检查", w * 0.56, h * 0.42, h * 0.44, { align: "center", colour: "#fff", weight: 800 });
      text(c, "BORDER INSPECTION", w * 0.56, h * 0.8, h * 0.15, { align: "center", colour: "#fff", weight: 700 });
    },
  });
  drawnKey("ck_stop", {
    w: 0.6,
    h: 0.6,
    pxPerM: 1200,
    draw(c, w, h) {
      c.fillStyle = "#c81e1e";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#f4f2ec";
      c.lineWidth = w * 0.05;
      c.strokeRect(w * 0.06, h * 0.06, w * 0.88, h * 0.88);
      text(c, "停", w / 2, h * 0.42, h * 0.5, { align: "center", colour: "#fff", weight: 800 });
      text(c, "STOP", w / 2, h * 0.8, h * 0.15, { align: "center", colour: "#fff", weight: 800 });
    },
  });
  drawnKey("ck_speed", {
    w: 0.62,
    h: 0.62,
    pxPerM: 1200,
    draw(c, w, h) {
      c.fillStyle = "#f4f2ec";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#c81e1e";
      c.beginPath();
      c.arc(w / 2, h / 2, w * 0.48, 0, 7);
      c.fill();
      c.fillStyle = "#f4f2ec";
      c.beginPath();
      c.arc(w / 2, h / 2, w * 0.37, 0, 7);
      c.fill();
      text(c, "30", w / 2, h * 0.47, h * 0.42, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "限速", w / 2, h * 0.74, h * 0.11, { align: "center", colour: "#17191b", weight: 700 });
    },
  });
  drawnKey("ck_inspect", {
    w: 1.3,
    h: 0.9,
    pxPerM: 900,
    draw(c, w, h) {
      c.fillStyle = "#f2f0ea";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#1f4f9a";
      c.fillRect(0, 0, w, h * 0.2);
      text(c, "边防检查", w / 2, h * 0.1, h * 0.14, { align: "center", colour: "#fff", weight: 800 });
      text(c, "停车受检", w / 2, h * 0.42, h * 0.22, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "请出示有效证件", w / 2, h * 0.63, h * 0.11, { align: "center", colour: "#17191b", weight: 700 });
      text(c, "STOP FOR INSPECTION", w / 2, h * 0.8, h * 0.085, { align: "center", colour: "#c81e1e", weight: 800 });
      c.strokeStyle = "#1f4f9a";
      c.lineWidth = w * 0.012;
      c.strokeRect(w * 0.015, h * 0.02, w * 0.97, h * 0.96);
    },
  });
  drawnKey("ck_gate", {
    w: 1.8,
    h: 0.9,
    pxPerM: 800,
    draw(c, w, h) {
      c.fillStyle = "#1f4f9a";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#f2f2ee";
      c.lineWidth = w * 0.012;
      c.strokeRect(w * 0.02, h * 0.05, w * 0.96, h * 0.9);
      text(c, "边境管理区", w / 2, h * 0.3, h * 0.24, { align: "center", colour: "#fff", weight: 800 });
      text(c, "禁止非法越界", w / 2, h * 0.56, h * 0.17, { align: "center", colour: "#ffd84a", weight: 800 });
      text(c, "BORDER CONTROL ZONE · NO ENTRY", w / 2, h * 0.8, h * 0.085, { align: "center", colour: "#fff", weight: 700 });
    },
  });
}
