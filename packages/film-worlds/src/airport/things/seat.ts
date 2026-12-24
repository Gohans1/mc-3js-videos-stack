import * as THREE from "three";

import { Kit, polygon, roundRect, type V3 } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";

/** Economy triple in metres: 0.43 between arms, 0.79 pitch, facing -z. z = 0 is where cushion and back meet, x = 0 the middle seat. */
export const SEAT_ROW = { seat: 0.43, arm: 0.05, pitch: 0.79, width: 1.49, tilt: 0.2 } as const;
export const SCREEN = { w: 0.225, h: 0.13, y: 0.925 } as const;

const SKIN = "leather#262d38";
const SHELL = "plastic#b9bcbe";

/** An upholstered block: rounded box whose points `shape` may push about; UVs in metres. */
export function cushion(w: number, h: number, d: number, r: number, cells: readonly [number, number, number], shape: (p: THREE.Vector3) => void) {
  const g = new THREE.BoxGeometry(2, 2, 2, ...cells);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const half = new THREE.Vector3(w / 2, h / 2, d / 2);
  const v = new THREE.Vector3();
  const inner = new THREE.Vector3();
  // Cells crowd towards the rounded edge.
  const ease = (t: number, s: number) => Math.sign(t) * s * (Math.abs(t) < 0.75 ? (Math.abs(t) / 0.75) * (1 - r / s) : 1 - r / s + ((Math.abs(t) - 0.75) / 0.25) * (r / s));
  for (let i = 0; i < p.count; i++) {
    const face = Math.abs(p.getX(i)) === 1 ? 0 : Math.abs(p.getY(i)) === 1 ? 1 : 2;
    v.set(ease(p.getX(i), half.x), ease(p.getY(i), half.y), ease(p.getZ(i), half.z));
    inner.copy(v).clamp(half.clone().subScalar(r).negate(), half.clone().subScalar(r));
    const out = v.clone().sub(inner);
    if (out.lengthSq() > 1e-12) v.copy(inner).add(out.normalize().multiplyScalar(r));
    uv.setXY(i, face === 0 ? v.z : v.x, face === 1 ? v.z : v.y);
    shape(v);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // Faces of the box share no vertices; weld by position for smooth normals across them.
  g.deleteAttribute("normal");
  const at = new Map<string, number>();
  const normals = Array.from({ length: p.count }, () => new THREE.Vector3());
  const id = Array.from({ length: p.count }, (_, i) => {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((c) => Math.round(c * 1e5)).join();
    if (!at.has(key)) at.set(key, i);
    return at.get(key)!;
  });
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const index = g.index!;
  for (let i = 0; i < index.count; i += 3) {
    const [x, y, z] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
    a.fromBufferAttribute(p, x);
    b.fromBufferAttribute(p, y).sub(a);
    c.fromBufferAttribute(p, z).sub(a);
    b.cross(c);
    for (const n of [x, y, z]) normals[id[n]!]!.add(b);
  }
  g.setAttribute("normal", new THREE.Float32BufferAttribute(id.flatMap((i) => normals[i]!.clone().normalize().toArray()), 3));
  return g;
}

const groove = (d: number, w: number) => Math.exp(-((d / w) ** 2));
const smooth = THREE.MathUtils.smoothstep;

const card = () =>
  drawnKey("safety_card", { w: 0.2, h: 0.1, pxPerM: 1800, draw: (c, w, h) => {
    c.fillStyle = "#16304f";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#e8a81c";
    c.fillRect(0, h * 0.62, w, h * 0.38);
    text(c, "Safety on board", w * 0.05, h * 0.3, h * 0.26);
    text(c, "737-800   Please leave on the aircraft", w * 0.05, h * 0.82, h * 0.15, { colour: "#15202b" });
  } });

const seatScreen = () =>
  drawnKey("seat_screen", { w: SCREEN.w, h: SCREEN.h, lit: 0.55, pxPerM: 2200, draw: (c, w, h) => {
    const g = c.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, "#0d2340");
    g.addColorStop(1, "#1c5273");
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    text(c, "Welcome on board", w * 0.06, h * 0.18, h * 0.12);
    for (const [i, [label, colour]] of ([["Films", "#a5392c"], ["Music", "#3b7a57"], ["Map", "#c98a1a"], ["Games", "#5a4a8a"]] as const).entries()) {
      c.fillStyle = colour;
      c.beginPath();
      c.roundRect(w * (0.06 + i * 0.225), h * 0.36, w * 0.2, h * 0.36, h * 0.04);
      c.fill();
      text(c, label, w * (0.16 + i * 0.225), h * 0.64, h * 0.075, { align: "center" });
    }
    text(c, "HVN  ->  KSV     3 h 42 min", w * 0.06, h * 0.88, h * 0.08, { weight: 400 });
  } });

export interface TripleOptions {
  /** Seats (0 to 2) without a screen, because the area hangs its own there. */
  bare?: readonly number[];
  /** Which of three ways the belts were left. */
  belts?: number;
  /** Tray table folded down at this seat's back (for the passenger behind). */
  tray?: number;
}

/** Three seats with everything on them. */
export function triple(k: Kit, opts: TripleOptions = {}) {
  const step = SEAT_ROW.seat + SEAT_ROW.arm;
  for (const i of [0, 1, 2]) k.at((i - 1) * step, 0, 0, 0, () => seat(k, { screen: !opts.bare?.includes(i), belt: (opts.belts ?? 0) + i, tray: opts.tray === i }));
  for (const i of [0, 1, 2, 3]) k.at((i - 1.5) * step, 0, 0, 0, () => armrest(k, i === 0 || i === 3 ? (i ? 1 : -1) : 0));
  frame(k);
}

function seat(k: Kit, opts: { screen: boolean; belt: number; tray: boolean }) {
  const w = SEAT_ROW.seat + 0.02;
  k.geo(SKIN, cushion(w, 0.12, 0.47, 0.045, [16, 5, 16], (v) => {
    if (v.y > 0) {
      v.y += 0.014 * smooth(Math.abs(v.x), 0.1, 0.19) - 0.012 * groove(v.z - 0.1, 0.16) * (1 - smooth(Math.abs(v.x), 0.12, 0.2));
      v.y -= 0.006 * (groove(Math.abs(v.x) - 0.15 + v.z * 0.05, 0.006) + groove(v.z + 0.13 - v.x * v.x, 0.006));
    }
    if (v.z < -0.1) v.y -= 0.03 * smooth(-v.z, 0.1, 0.235);
  }), new THREE.Matrix4().makeRotationX(0.05).setPosition(0, 0.4, -0.225));
  k.with(new THREE.Matrix4().makeRotationX(SEAT_ROW.tilt).setPosition(0, 0.43, 0), () => {
    k.geo(SKIN, cushion(w, 0.62, 0.085, 0.036, [16, 20, 3], (v) => {
      if (v.z < 0) {
        v.z -= 0.022 * smooth(Math.abs(v.x), 0.1, 0.2) + 0.014 * groove(v.y + 0.14, 0.13);
        v.z += 0.007 * (groove(Math.abs(v.x) - 0.125 - 0.03 * v.y, 0.006) + groove(v.y - 0.12, 0.006) * (Math.abs(v.x) < 0.13 ? 1 : 0) + groove(v.y + 0.09 + v.x * v.x * 1.4, 0.006) * (Math.abs(v.x) < 0.13 ? 1 : 0));
      }
      v.x *= 1 - 0.07 * smooth(v.y, 0.1, 0.31);
    }), new THREE.Matrix4().setPosition(0, 0.31, 0));
    // Headrest with folding wings.
    k.geo(SKIN, cushion(w * 0.93, 0.2, 0.1, 0.045, [18, 10, 4], (v) => {
      v.z -= 0.035 * smooth(Math.abs(v.x), 0.1, 0.2);
      if (v.z < 0) v.z += 0.006 * groove(Math.abs(v.x) - 0.115, 0.006);
    }), new THREE.Matrix4().setPosition(0, 0.685, -0.01));
    // Cloth over it, printed with the airline's two bars.
    const cloth: V3[] = [[0, 0.6, -0.066], [0, 0.66, -0.0665], [0, 0.72, -0.066], [0, 0.765, -0.056], [0, 0.787, -0.034], [0, 0.791, -0.008], [0, 0.785, 0.02], [0, 0.765, 0.04], [0, 0.73, 0.045]];
    k.strap("fabric#d79a1c", cloth, 0.22, [0, 0, -1], 0.0016);
    for (const x of [-0.013, 0.013]) k.box("fabric#16304f", 0.011, 0.05, 0.001, x, 0.625, -0.0682, { rz: -0.25, bevel: 0 });
    // Hard shell, table, pocket, screen.
    k.geo(SHELL, cushion(w * 0.94, 0.6, 0.035, 0.016, [12, 12, 3], (v) => {
      v.x *= 1 - 0.06 * smooth(v.y, 0.1, 0.3);
    }), new THREE.Matrix4().setPosition(0, 0.36, 0.045));
    if (opts.tray) {
      k.with(new THREE.Matrix4().makeRotationX(-SEAT_ROW.tilt).setPosition(0, 0.25, 0.06), () => {
        k.box("plastic#c6c8c8", 0.4, 0.018, 0.25, 0, 0, 0.17, { bevel: 0.007 });
        for (const s of [-1, 1]) k.box("plastic#8f9395", 0.016, 0.022, 0.2, s * 0.206, -0.004, 0.08, { bevel: 0.005 });
      });
    } else k.box("plastic#c3c5c6", 0.385, 0.235, 0.018, 0, 0.27, 0.068, { bevel: 0.007 });
    k.box("plastic#8d9193", 0.05, 0.036, 0.012, 0, 0.51, 0.066, { bevel: 0.004 });
    k.box("plastic#2b2d30", 0.014, 0.05, 0.012, 0, 0.482, 0.08, { bevel: 0.004 });
    if (opts.screen) {
      k.box("gloss#121416", 0.268, 0.168, 0.012, 0, SCREEN.y - 0.43 + 0.068 - 0.084 + 0.03, 0.062, { bevel: 0.005 });
      k.print(seatScreen(), SCREEN.w, SCREEN.h, 0, SCREEN.y - 0.43 + 0.102, 0.0752);
    }
    k.geo("fabric#1c222b", cushion(0.4, 0.2, 0.03, 0.013, [10, 8, 2], (v) => {
      if (v.z > 0) v.z += 0.012 * groove(v.y - 0.03, 0.07) * (1 - (v.x / 0.2) ** 2);
    }), new THREE.Matrix4().setPosition(0, 0.12, 0.06));
    k.pipe("rubber#17191c", [[-0.19, 0.222, 0.066], [0, 0.216, 0.084], [0.19, 0.222, 0.066]], 0.005, { bend: 0.1, sides: 6 });
    k.print(card(), 0.2, 0.1, -0.03, 0.246, 0.0785, { rx: -0.05, rz: 0.03 });
  });
  belt(k, opts.belt % 3);
}

/** Lap belt as passengers leave it: crossed on the cushion, hanging, or fastened. */
function belt(k: Kit, way: number) {
  const web = "fabric#5c6670";
  const y = 0.468;
  const left: V3[] = way === 1 ? [[-0.2, 0.44, -0.03], [-0.16, y + 0.012, -0.1], [-0.03, y - 0.002, -0.2], [0.05, y - 0.003, -0.26]] : [[-0.2, 0.44, -0.03], [-0.15, y + 0.014, -0.1], [-0.07, y, -0.15], [0.0, y - 0.004, -0.17]];
  const right: V3[] = way === 2 ? [[0.2, 0.44, -0.03], [0.17, y + 0.012, -0.12], [0.16, y + 0.008, -0.26], [0.13, y - 0.012, -0.38]] : [[0.2, 0.44, -0.03], [0.15, y + 0.014, -0.1], [0.08, y, -0.15], [0.02, y - 0.003, -0.172 - (way === 1 ? -0.05 : 0)]];
  k.strap(web, left, 0.046, [0, 1, 0], 0.002);
  k.strap(web, right, 0.046, [0, 1, 0], 0.002);
  const [bx, bz] = way === 1 ? [0.07, -0.28] : [0.01, -0.172];
  k.at(bx, 0, bz, way === 1 ? -0.65 : 0.1, () => {
    k.box("steel#c9cccd", 0.062, 0.016, 0.05, 0, y - 0.002, 0, { bevel: 0.004 });
    k.box("steel#b1b5b7", 0.036, 0.006, 0.042, 0.004, y + 0.013, 0, { bevel: 0.002, rz: 0.06 });
  });
}

function armrest(k: Kit, end: number) {
  const pad = polygon([[-0.41, 0.618], [-0.405, 0.638], [-0.38, 0.648], [0, 0.655], [0.05, 0.645], [0.05, 0.618]]);
  const arm = polygon([[-0.4, 0.622], [-0.4, 0.602], [-0.37, 0.59], [-0.05, 0.578], [0.03, 0.56], [0.08, 0.585], [0.07, 0.64], [0.02, 0.645]]);
  const side = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
  k.extrude("plastic#1d2023", pad, 0.048, { bevel: 0.007, matrix: side });
  k.extrude(SHELL, arm, 0.038, { bevel: 0.006, matrix: side });
  k.cyl("steel", 0.009, 0.004, 0.02, 0.604, -0.34, { axis: "x", sides: 16 });
  k.cyl("plastic#8d9193", 0.026, 0.044, 0, 0.605, 0.045, { axis: "x", sides: 22 });
  if (!end) return;
  // Outer shroud from the arm's root down round the cushion.
  const s = new THREE.Shape();
  s.moveTo(0.1, 0.6);
  s.quadraticCurveTo(0.12, 0.36, -0.03, 0.315);
  s.lineTo(-0.42, 0.33);
  s.quadraticCurveTo(-0.455, 0.345, -0.44, 0.4);
  s.lineTo(-0.12, 0.41);
  s.quadraticCurveTo(-0.02, 0.42, 0, 0.6);
  s.closePath();
  k.extrude(SHELL, s, 0.03, { bevel: 0.008, matrix: side.clone().setPosition(end * 0.006, 0, 0) });
}

function frame(k: Kit) {
  const l = SEAT_ROW.width - 0.06;
  for (const [y, z] of [[0.3, -0.07], [0.3, -0.36]] as const) k.cyl("steel#9a9ea0", 0.021, l, 0, y, z, { axis: "x", sides: 18 });
  k.box("paint#4d5356", l, 0.012, 0.38, 0, 0.325, -0.22, { bevel: 0.003 });
  for (const s of [-1, 1]) {
    const x = s * 0.44;
    k.pipe("steel#a5a9ab", [[x, 0.012, 0.13], [x, 0.03, 0.1], [x, 0.3, -0.07]], 0.013, { bend: 0.02, sides: 12 });
    k.pipe("steel#a5a9ab", [[x, 0.3, -0.36], [x, 0.03, -0.3], [x, 0.018, -0.24]], 0.013, { bend: 0.02, sides: 12 });
    k.pipe("steel#a5a9ab", [[x, 0.03, 0.09], [x, 0.29, -0.34]], 0.009, { sides: 10 });
    k.box("steel#8b8f91", 0.028, 0.014, 0.46, x, 0.003, -0.08, { bevel: 0.003 });
  }
  // Baggage bar, power box, life vests under the cushions.
  k.pipe("steel#a5a9ab", [[-l / 2, 0.29, -0.36], [-l / 2, 0.13, -0.43], [l / 2, 0.13, -0.43], [l / 2, 0.29, -0.36]], 0.009, { bend: 0.06, sides: 10 });
  k.box("paint#2f3336", 0.26, 0.07, 0.2, 0.2, 0.22, -0.2, { bevel: 0.008 });
  for (const i of [-1, 0, 1]) k.geo("fabric#4a5157", cushion(0.3, 0.06, 0.24, 0.02, [4, 2, 4], () => {}), new THREE.Matrix4().setPosition(i * 0.48, 0.285, -0.24));
}

/** Where the screen of a seat sits, in the triple's frame: position of its face and lean about x. */
export const screenPose = (seat: 0 | 1 | 2) => {
  const [up, back] = [0.597, 0.068];
  const [c, s] = [Math.cos(SEAT_ROW.tilt), Math.sin(SEAT_ROW.tilt)];
  return { x: (seat - 1) * (SEAT_ROW.seat + SEAT_ROW.arm), y: 0.43 + up * c - back * s, z: up * s + back * c, rx: SEAT_ROW.tilt };
};

/** What the screen hides: a tray in the shell with its loom, in the frame of `screenPose`. */
export function screenBay(k: Kit) {
  k.box("rubber#0d0e10", 0.252, 0.152, 0.004, 0, -0.076, -0.0065, { bevel: 0 });
  for (const s of [-1, 1]) {
    k.box("plastic#6f7376", 0.006, 0.156, 0.01, s * 0.128, -0.078, -0.004, { bevel: 0.001 });
    k.box("plastic#6f7376", 0.256, 0.006, 0.01, 0, s * 0.077 - 0.003, -0.004, { bevel: 0.001 });
  }
  k.box("steel#8f9496", 0.09, 0.05, 0.006, -0.05, -0.03, -0.003, { bevel: 0.001 });
  k.box("plastic#1f5a3a", 0.05, 0.03, 0.003, 0.06, 0.02, -0.004, { bevel: 0 });
  for (const [i, c] of ["#b3221c", "#d9d6cc", "#2b5fa0", "#26282b", "#c98a1a"].entries())
    k.pipe(`plastic${c}`, [[-0.03 + i * 0.004, -0.005, -0.004], [i * 0.004, 0.03 + i * 0.002, -0.003], [0.045, 0.03 + i * 0.004, -0.003]], 0.0011, { bend: 0.02, sides: 6 });
}

/** The screen of one seat as its own thing, face to +z, with the four screws of its bezel out when `open`. */
export function screenBezel(k: Kit, open = false) {
  k.extrude("gloss#121416", (() => {
    const s = roundRect(0.268, 0.168, 0.012);
    s.holes.push(roundRect(SCREEN.w - 0.004, SCREEN.h - 0.004, 0.003));
    return s;
  })(), 0.012, { bevel: 0.0025 });
  k.box("plastic#1b1d20", 0.25, 0.15, 0.022, 0, -0.075, -0.012, { bevel: 0.003 });
  for (const [x, y] of [[-0.123, 0.073], [0.123, 0.073], [-0.123, -0.073], [0.123, -0.073]] as const) {
    if (open) k.cyl("rubber#050506", 0.0022, 0.001, x, y, 0.0056, { axis: "z", sides: 12, bevel: 0 });
    else k.cyl("chrome", 0.0034, 0.0016, x, y, 0.0062, { axis: "z", sides: 14, bevel: 0.0004 });
  }
}
