import * as THREE from "three";

import { type Kit, roundRect } from "../kit";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";
import { bagTag, shellGeometry } from "./luggage";
import { cushion } from "./seat";
import { rollerBed } from "./security";

/** Folding pushchair facing +z, origin on the floor under its seat; with `baby` one sleeps in it under a blanket. */
export function stroller(k: Kit, opts: { cloth?: string; baby?: boolean } = {}) {
  const { cloth = "#3b4450", baby = true } = opts;
  const FRAME = "alu#6f7477";
  const wheel = (x: number, z: number, r: number) => {
    k.geo("rubber#1b1c1e", new THREE.TorusGeometry(r - 0.016, 0.016, 10, 36).rotateY(Math.PI / 2), new THREE.Matrix4().setPosition(x, r, z));
    k.cyl("plastic#8a8e91", r - 0.026, 0.012, x, r, z, { axis: "x", sides: 28 });
    k.cyl("plastic#2a2c2e", 0.022, 0.034, x, r, z, { axis: "x", sides: 18 });
  };
  for (const s of [-1, 1]) {
    for (const d of [-0.016, 0.016]) {
      wheel(s * 0.24 + d, 0.36, 0.085);
      wheel(s * 0.26 + d, -0.3, 0.12);
    }
    k.pipe(FRAME, [[s * 0.24, 0.1, 0.36], [s * 0.24, 0.42, 0.14], [s * 0.245, 0.98, -0.42], [s * 0.245, 1.03, -0.5]], 0.012, { bend: 0.08, sides: 12 });
    k.pipe(FRAME, [[s * 0.26, 0.13, -0.3], [s * 0.245, 0.58, -0.04]], 0.011, { sides: 12 });
    k.pipe(FRAME, [[s * 0.24, 0.17, 0.3], [s * 0.26, 0.17, -0.27]], 0.009, { sides: 10 });
    k.pipe("rubber#17181a", [[s * 0.245, 0.99, -0.44], [s * 0.245, 1.035, -0.51], [s * 0.1, 1.045, -0.53]], 0.017, { bend: 0.03, sides: 14 });
  }
  k.pipe(FRAME, [[-0.26, 0.13, -0.3], [0.26, 0.13, -0.3]], 0.009, { sides: 10 });
  k.pipe("rubber#17181a", [[-0.12, 1.045, -0.53], [0.12, 1.045, -0.53]], 0.017, { sides: 14 });
  k.box("fabric#26292d", 0.4, 0.012, 0.44, 0, 0.17, 0, { bevel: 0.004 });
  for (const s of [-1, 1]) k.box("fabric#26292d", 0.012, 0.12, 0.44, s * 0.2, 0.17, 0, { bevel: 0.004 });
  k.box("fabric#26292d", 0.4, 0.1, 0.012, 0, 0.17, 0.22, { bevel: 0.004 });
  const lean = 0.62;
  k.geo(`fabric${cloth}`, cushion(0.38, 0.05, 0.3, 0.02, [14, 4, 12], () => {}), new THREE.Matrix4().makeRotationX(-0.16).setPosition(0, 0.47, 0.1));
  k.geo(`fabric${cloth}`, cushion(0.38, 0.6, 0.05, 0.02, [14, 20, 4], (v) => void (v.z += 0.9 * v.x * v.x)), new THREE.Matrix4().makeRotationX(-lean).setPosition(0, 0.7, -0.2));
  k.geo(`fabric${cloth}`, cushion(0.36, 0.18, 0.03, 0.012, [10, 6, 4], () => {}), new THREE.Matrix4().makeRotationX(-0.5).setPosition(0, 0.37, 0.3));
  /** Canopy: three folds pulled over the head end. */
  const hood = new THREE.SphereGeometry(0.31, 36, 14, 0, Math.PI, 0, 1.75);
  const p = hood.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const a = Math.atan2(p.getZ(i), p.getY(i));
    const fold = 1 - 0.035 * Math.abs(Math.sin(a * 3.4));
    p.setXYZ(i, p.getX(i) * 0.72 * fold, p.getY(i) * fold, p.getZ(i) * fold);
  }
  hood.computeVertexNormals();
  const over = new THREE.Matrix4().makeRotationX(-1.02).setPosition(0, 0.76, -0.24);
  k.geo(`fabric${cloth}`, hood, over);
  const lining = hood.clone();
  lining.setIndex([...hood.getIndex()!.array].reverse()).scale(0.985, 0.985, 0.985).computeVertexNormals();
  k.geo("fabric#8b9198", lining, over);
  if (baby) infant(k, new THREE.Matrix4().makeRotationX(Math.PI / 2 - lean).setPosition(0, 0.66, -0.13));
  k.at(0.02, 0.18, -0.02, 0.2, () => k.geo("fabric#c9b48e", shellGeometry(0.28, 0.12, 0.3, 0.05, () => 0, [12, 6, 12]), new THREE.Matrix4().setPosition(0, 0.06, 0)));
}

/** A baby asleep on its back, wrapped to the chin; `at` puts its shoulders at the origin, feet along +z, face to +y. */
export function infant(k: Kit, at: THREE.Matrix4 = new THREE.Matrix4()) {
  k.with(at, () => {
    const head = new THREE.SphereGeometry(0.062, 40, 28);
    const p = head.getAttribute("position");
    const bump = (x: number, y: number, z: number, cx: number, cz: number, r: number, h: number) => (y > 0 ? h * Math.exp(-((x - cx) ** 2 + (z - cz) ** 2) / (r * r)) : 0);
    for (let i = 0; i < p.count; i++) {
      const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
      const face = bump(x, y, z, 0, 0.012, 0.0075, 0.0085) + bump(x, y, z, -0.026, 0.022, 0.017, 0.0055) + bump(x, y, z, 0.026, 0.022, 0.017, 0.0055) + bump(x, y, z, 0, 0.032, 0.009, 0.004) + bump(x, y, z, 0, 0.048, 0.013, 0.005) - bump(x, y, z, -0.022, 0.002, 0.012, 0.0035) - bump(x, y, z, 0.022, 0.002, 0.012, 0.0035);
      p.setXYZ(i, x * 0.94, y * 0.96 + face, z * 1.12);
    }
    head.computeVertexNormals();
    k.geo("leather#d9a184", head, new THREE.Matrix4().makeRotationY(0.35).setPosition(0, 0.055, -0.085));
    k.with(new THREE.Matrix4().makeRotationY(0.35).setPosition(0, 0.055, -0.085), () => {
      for (const s of [-1, 1]) k.strap("paint#6b3f2e", [[s * 0.0135, 0.0565, 0.0025], [s * 0.0205, 0.0545, 0.0045], [s * 0.0285, 0.0495, 0.0015]], 0.0011, [0, 1, 0], 0.0006);
      k.strap("paint#a85a50", [[-0.0095, 0.0555, 0.0315], [0, 0.0575, 0.0325], [0.0095, 0.0555, 0.0315]], 0.0026, [0, 1, 0], 0.0008);
    });
    const cap = new THREE.SphereGeometry(0.067, 32, 16, 0, Math.PI * 2, 0, 1.45).rotateX(-1.15);
    k.geo("fabric#e6dcc8", cap, new THREE.Matrix4().makeRotationY(0.35).setPosition(0, 0.052, -0.092));
    const wrap = shellGeometry(0.25, 0.13, 0.46, 0.06, () => 0, [18, 8, 28]);
    const q = wrap.getAttribute("position");
    for (let i = 0; i < q.count; i++) {
      const [x, y, z] = [q.getX(i), q.getY(i), q.getZ(i)];
      const slim = 1 - 0.28 * THREE.MathUtils.smoothstep(z, -0.02, 0.23);
      q.setXYZ(i, x * slim, y * slim + (y > 0 ? 0.006 * Math.sin(x * 40 + z * 24) + 0.004 * Math.sin(z * 52 - x * 18) : 0), z);
    }
    wrap.computeVertexNormals();
    k.geo("fabric#b9c8cf", wrap, new THREE.Matrix4().setPosition(0, 0.05, 0.2));
    k.geo("fabric#cfd9dc", new THREE.TorusGeometry(0.062, 0.014, 10, 32).scale(1.25, 1, 1.15), new THREE.Matrix4().makeRotationX(0.25).setPosition(0, 0.062, -0.02));
  });
}

/** The cot airlines hook on the wall ahead of a front row; the wall is at z 0, the cot hangs towards +z. */
export function bassinet(k: Kit, baby = true) {
  const [w, h, d] = [0.76, 0.2, 0.36];
  for (const x of [-0.24, 0.24]) k.box("alu#a5a8aa", 0.05, 0.12, 0.022, x, 0.1, 0.011, { bevel: 0.004 });
  const outline = roundRect(w, d, 0.08);
  outline.holes.push(roundRect(w - 0.036, d - 0.036, 0.064));
  k.extrude("fabric#5c6c80", outline, h, { bevel: 0.004, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0, 0.03 + d / 2) });
  k.extrude("plastic#c9ccc9", roundRect(w, d, 0.08), 0.014, { bevel: 0.004, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, -0.006, 0.03 + d / 2) });
  k.box("fabric#e7e3d8", w - 0.06, 0.05, d - 0.06, 0, 0.01, 0.03 + d / 2, { bevel: 0.022 });
  k.pipe("alu#b4b7b9", [[-w / 2 + 0.03, h + 0.004, 0.05], [-w / 2 + 0.03, h + 0.004, d], [w / 2 - 0.03, h + 0.004, d], [w / 2 - 0.03, h + 0.004, 0.05]], 0.009, { bend: 0.07, sides: 12 });
  if (baby) infant(k, new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(-0.17, 0.062, 0.03 + d / 2));
  for (const x of [-0.12, 0.1]) k.strap("fabric#2f3a48", [[x, h, 0.05], [x, h + 0.012, 0.03 + d / 2], [x, h, d]], 0.035, [0, 1, 0], 0.003);
}

export function skiBag(k: Kit, colour = "#1f4c7a") {
  const g = shellGeometry(0.3, 0.17, 1.85, 0.07, () => 0, [10, 6, 40]);
  const p = g.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const u = Math.abs(p.getZ(i)) / 0.925;
    p.setXYZ(i, p.getX(i) * (1 - 0.3 * u ** 3) + 0.008 * Math.sin(p.getZ(i) * 15), p.getY(i) * (1 - 0.25 * u ** 4) + 0.004 * Math.sin(p.getZ(i) * 27), p.getZ(i));
  }
  g.computeVertexNormals();
  k.geo(`fabric${colour}`, g, new THREE.Matrix4().setPosition(0, 0.085, 0));
  for (const z of [-0.42, 0.42]) k.box("fabric#17181b", 0.312, 0.176, 0.04, 0, 0, z, { bevel: 0.06 });
  k.pipe("fabric#17181b", [[0.02, 0.15, -0.24], [0.05, 0.24, 0], [0.02, 0.15, 0.24]], 0.012, { bend: 0.1, sides: 10 });
  k.box("chrome", 0.006, 0.004, 1.5, -0.03, 0.171, 0, { bevel: 0 });
  bagTag(k, 0.12, 0.16, 0.36, 5);
}

export function golfBag(k: Kit) {
  k.lathe("fabric#22262b", [[0, 0], [0.14, 0], [0.155, 0.03], [0.15, 0.62], [0.17, 0.86], [0.15, 1.1], [0.07, 1.2], [0, 1.21]], 0, 0, 0, { sides: 30 });
  for (const [y, h, w] of [[0.1, 0.36, 0.2], [0.55, 0.22, 0.17]] as const) k.box("fabric#7a1f22", w, h, 0.07, 0, y, 0.15, { bevel: 0.03 });
  k.pipe("fabric#17181b", [[0.12, 0.3, -0.08], [0.2, 0.55, -0.1], [0.14, 0.86, -0.08]], 0.014, { bend: 0.15, sides: 10 });
  for (const s of [-1, 1]) k.cyl("rubber#1a1b1d", 0.035, 0.03, s * 0.11, 0.035, -0.13, { axis: "x", sides: 18 });
}

export function bikeBox(k: Kit) {
  k.box("wall#b08a5c", 1.38, 0.8, 0.22, 0, 0, 0, { bevel: 0.006 });
  k.print(drawnKey("bike_box", { w: 1.2, h: 0.62, pxPerM: 500, roughness: 0.8, draw: (c, w, h) => {
    c.fillStyle = "#b08a5c";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#2a2f33";
    c.lineWidth = h * 0.02;
    for (const x of [0.29, 0.71]) {
      c.beginPath();
      c.arc(w * x, h * 0.62, h * 0.23, 0, 7);
      c.stroke();
    }
    c.beginPath();
    for (const [i, [x, y]] of ([[0.29, 0.62], [0.4, 0.33], [0.61, 0.33], [0.48, 0.64], [0.4, 0.33], [0.48, 0.64], [0.29, 0.62]] as const).entries()) if (i) c.lineTo(w * x, h * y); else c.moveTo(w * x, h * y);
    c.moveTo(w * 0.59, h * 0.25);
    c.lineTo(w * 0.71, h * 0.62);
    c.moveTo(w * 0.36, h * 0.27);
    c.lineTo(w * 0.44, h * 0.27);
    c.stroke();
    text(c, "THIS WAY UP", w * 0.5, h * 0.1, h * 0.11, { align: "center", colour: "#2a2f33", weight: 800 });
  } }), 1.2, 0.62, 0, 0.42, 0.1115);
  for (const x of [-0.45, 0.45]) k.box("gloss#c9b27c", 0.05, 0.802, 0.223, x, 0, 0, { bevel: 0.002 });
}

export function guitarCase(k: Kit) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.bezierCurveTo(0.26, 0, 0.26, 0.4, 0.15, 0.44);
  s.bezierCurveTo(0.12, 0.5, 0.2, 0.7, 0.08, 0.78);
  s.lineTo(0.075, 1.16);
  s.lineTo(-0.075, 1.16);
  s.lineTo(-0.08, 0.78);
  s.bezierCurveTo(-0.2, 0.7, -0.12, 0.5, -0.15, 0.44);
  s.bezierCurveTo(-0.26, 0.4, -0.26, 0, 0, 0);
  k.extrude("plastic#1c1d20", s, 0.13, { bevel: 0.022, curveSegments: 18 });
  k.pipe("leather#2b211b", [[0.19, 0.2, 0.065], [0.235, 0.22, 0.065], [0.235, 0.32, 0.065], [0.18, 0.34, 0.065]], 0.009, { bend: 0.02, sides: 10 });
  for (const [x, y] of [[0.2, 0.12], [0.13, 0.52], [-0.2, 0.12], [-0.13, 0.52]] as const) k.box("chrome", 0.03, 0.04, 0.05, x, y, 0.045, { bevel: 0.005 });
}

/** Counter for skis, prams and bicycles: a wide roller table through a shutter in the wall behind, front to +z, 4 m wide. */
export function oversizeCounter(k: Kit) {
  k.box("rubber#0e0f10", 1.9, 2, 0.02, -0.75, 0.1, 0.012, { bevel: 0 });
  for (let i = 0; i < 5; i++) k.box("alu#b9bdbe", 1.9, 0.1, 0.03, -0.75, 1.72 + i * 0.102, 0.05, { bevel: 0.006 });
  k.box("alu", 2.1, 0.3, 0.26, -0.75, 2.2, 0.14, { bevel: 0.01 });
  for (const s of [-1, 1]) k.box("alu", 0.1, 2.2, 0.12, -0.75 + s * 1, 0, 0.07, { bevel: 0.006 });
  for (let i = 0; i < 12; i++) k.box("rubber#1b1c1e", 0.15, 1.16, 0.006, -1.62 + i * 0.158, 0.56, 0.1 + (i % 2) * 0.008, { bevel: 0.001 });
  k.at(-0.75, 0, 0, 0, () => rollerBed(k, 1.9, 0.12, { width: 1.5, top: 0.52, rails: true }));
  k.box("print_hazard", 1.56, 0.06, 0.004, -0.75, 0.4, 1.905, { bevel: 0 });
  k.at(1.15, 0, 0.75, 0, () => {
    k.box("laminate#e7e7e2", 1.3, 1, 0.06, 0, 0.06, 0.3, { bevel: 0.004 });
    k.box("laminate#1d3a5c", 1.1, 0.5, 0.012, 0, 0.3, 0.336, { bevel: 0.003 });
    k.box("steel", 1.4, 0.035, 0.42, 0, 1.06, 0.2, { bevel: 0.008 });
    k.box("laminate#cdcdc8", 1.28, 0.03, 0.55, 0, 0.76, 0, { bevel: 0.005 });
    for (const s of [-1, 1]) k.box("laminate#e7e7e2", 0.035, 1, 0.75, s * 0.64, 0.06, -0.05, { bevel: 0.004 });
    k.box("plastic#1b1c1e", 0.5, 0.31, 0.03, -0.1, 0.9, 0.02, { rx: -0.12, bevel: 0.006 });
    k.box("plastic#d8d8d3", 0.17, 0.19, 0.26, 0.42, 0.79, 0.05, { bevel: 0.012 });
    k.print(plateKey(["PLEASE EMPTY", "PRAM BASKETS"], 0.36, 0.16, "#f2f1eb", "#8c1b1b"), 0.36, 0.16, 0.2, 0.62, 0.3435);
  });
  k.print(drawnKey("oversize_sign", { w: 4, h: 0.46, lit: 0.9, pxPerM: 320, draw: (c, w, h) => {
    c.fillStyle = "#1d3a5c";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#e8a81c";
    c.fillRect(0, 0, h, h);
    c.strokeStyle = "#15202b";
    c.lineWidth = h * 0.06;
    for (const x of [0.4, 0.58]) {
      c.beginPath();
      c.moveTo(h * x, h * 0.12);
      c.lineTo(h * (x + 0.02), h * 0.88);
      c.stroke();
    }
    text(c, "Oversize baggage", h * 1.25, h * 0.4, h * 0.44, { weight: 700 });
    text(c, "Skis   Prams   Bicycles   Instruments", h * 1.25, h * 0.78, h * 0.2, { weight: 500, colour: "#cfdae4" });
  } }), 4, 0.46, 0, 2.78, 0.09);
  k.box("laminate#1d3a5c", 4.06, 0.52, 0.08, 0, 2.52, 0.045, { bevel: 0.006 });
}
