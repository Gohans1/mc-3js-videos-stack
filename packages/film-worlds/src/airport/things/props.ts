import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Stage } from "../area";
import { type Kit, roundRect, type V3 } from "../kit";
import { model } from "../models";
import { AIRLINE } from "../flights";
import { barcode, drawnKey, idPhoto } from "../prints";
import { screen, text } from "../signs";
import { shellGeometry } from "./luggage";

type Pen = CanvasRenderingContext2D;

/** A key lying flat, bow at the origin, blade along +x: the cut edge is made up and opens nothing. */
function key(k: Kit, seed: number, brass = true) {
  const random = mulberry32(seed);
  const metal = brass ? "steel#b79a55" : "steel#b4b7ba";
  const bow = new THREE.Shape();
  bow.absellipse(0, 0, 0.0125, 0.0115, 0, Math.PI * 2, false, 0);
  bow.holes.push(new THREE.Path().absellipse(-0.006, 0, 0.0026, 0.0026, 0, Math.PI * 2, true, 0));
  const flat = new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0.0011, 0);
  k.extrude(metal, bow, 0.0022, { bevel: 0.0004, matrix: flat });
  const blade = new THREE.Shape();
  blade.moveTo(0.011, -0.004);
  blade.lineTo(0.052, -0.004);
  blade.lineTo(0.055, 0);
  let x = 0.052;
  blade.lineTo(x, 0.0025);
  while (x > 0.02) {
    x -= 0.0035;
    blade.lineTo(x, 0.0008 + random() * 0.003);
  }
  blade.lineTo(0.016, 0.0042);
  blade.lineTo(0.011, 0.0042);
  k.extrude(metal, blade, 0.002, { bevel: 0.0003, matrix: flat });
}

/** Ring of keys with a plastic tag, fanned out on a table. */
export function keyRing(k: Kit, count = 7, tag = "#b3221c") {
  k.geo("steel#c3c6c8", new THREE.TorusGeometry(0.016, 0.0011, 8, 40), new THREE.Matrix4().makeRotationX(Math.PI / 2 - 0.05).setPosition(0, 0.0045, 0));
  for (let i = 0; i < count; i++) {
    const a = -1.1 + (i / Math.max(1, count - 1)) * 2.6;
    k.at(Math.cos(a) * 0.0225, 0.0002 + (i % 3) * 0.0021, -Math.sin(a) * 0.0225, a, () => key(k, i + 3, i % 3 !== 1));
  }
  k.at(-0.026, 0.001, 0.012, Math.PI + 0.4, () => {
    k.box(`plastic${tag}`, 0.052, 0.0035, 0.024, 0.024, 0, 0, { bevel: 0.0015 });
    k.box("paint#f0eee6", 0.032, 0.0003, 0.016, 0.028, 0.0035, 0, { bevel: 0 });
  });
}

/** Coin-sized location tracker, 32 mm across. */
export function tracker(k: Kit) {
  k.lathe("steel#c3c6c8", [[0, 0], [0.0145, 0], [0.0158, 0.0012], [0.016, 0.004]], 0, 0, 0, { sides: 48 });
  k.lathe("gloss#eef0f0", [[0.016, 0.004], [0.0158, 0.0056], [0.0148, 0.0068], [0.011, 0.0077], [0, 0.008]], 0, 0, 0, { sides: 48 });
  k.cyl("plastic#aeb4b8", 0.0032, 0.0002, 0, 0.00795, 0, { sides: 20, bevel: 0 });
}

/** The map a tracker shows on a phone: streets, the airport, and a dot that travels with t. */
export function trackerMap(c: Pen, w: number, h: number, t: number) {
  c.fillStyle = "#e9ebe6";
  c.fillRect(0, 0, w, h);
  const random = mulberry32(19);
  c.fillStyle = "#cfe3c0";
  for (let i = 0; i < 6; i++) c.fillRect(random() * w * 0.9, random() * h * 0.8, w * 0.24, h * 0.08);
  c.fillStyle = "#b4d5e6";
  c.beginPath();
  c.ellipse(w * 1.02, h * 0.2, w * 0.34, h * 0.24, 0.4, 0, 7);
  c.fill();
  c.strokeStyle = "#ffffff";
  for (let i = 0; i < 26; i++) {
    c.lineWidth = w * (i < 4 ? 0.03 : 0.012);
    c.beginPath();
    const p = random();
    if (i % 2) {
      c.moveTo(p * w, 0);
      c.lineTo((p + 0.12) * w, h);
    } else {
      c.moveTo(0, p * h);
      c.lineTo(w, (p - 0.09) * h);
    }
    c.stroke();
  }
  const path = [[0.2, 0.62], [0.36, 0.585], [0.4, 0.48], [0.62, 0.43], [0.66, 0.33], [0.78, 0.31]] as const;
  c.strokeStyle = "#2f7de0";
  c.lineWidth = w * 0.018;
  c.setLineDash([w * 0.03, w * 0.022]);
  c.beginPath();
  for (const [x, y] of path) c.lineTo(x * w, y * h);
  c.stroke();
  c.setLineDash([]);
  const f = Math.min(path.length - 1.001, 1.2 + t * 0.12);
  const [a, b] = [path[Math.floor(f)]!, path[Math.floor(f) + 1]!];
  const [x, y] = [a[0] + (b[0] - a[0]) * (f % 1), a[1] + (b[1] - a[1]) * (f % 1)];
  c.fillStyle = "rgba(47,125,224,0.22)";
  c.beginPath();
  c.arc(x * w, y * h, w * (0.07 + 0.03 * (t % 1)), 0, 7);
  c.fill();
  c.fillStyle = "#ffffff";
  c.beginPath();
  c.arc(x * w, y * h, w * 0.045, 0, 7);
  c.fill();
  c.fillStyle = "#2f7de0";
  c.beginPath();
  c.arc(x * w, y * h, w * 0.032, 0, 7);
  c.fill();
  c.fillStyle = "#ffffff";
  c.beginPath();
  c.roundRect(w * 0.04, h * 0.76, w * 0.92, h * 0.2, w * 0.05);
  c.fill();
  text(c, "Blue suitcase", w * 0.1, h * 0.81, h * 0.032, { colour: "#15181b" });
  text(c, "Seen 1 min ago", w * 0.1, h * 0.85, h * 0.022, { colour: "#5b646b", weight: 400 });
  text(c, "Halven Intl, Cargo road", w * 0.1, h * 0.9, h * 0.022, { colour: "#5b646b", weight: 400 });
  text(c, "14:12", w * 0.09, h * 0.026, h * 0.022, { colour: "#15181b" });
}

/** Phone lying on its back (screen up, top edge to -z) or, given `rx`, tilted; its picture runs with t. */
export function phone(stage: Stage, at: V3, ry = 0, picture: (c: Pen, w: number, h: number, t: number) => void = trackerMap) {
  const body = stage.piece("Phone", (k) => {
    const shape = new THREE.Shape();
    const [w, h, r] = [0.0745, 0.154, 0.011];
    shape.moveTo(-w / 2 + r, -h / 2);
    shape.lineTo(w / 2 - r, -h / 2);
    shape.quadraticCurveTo(w / 2, -h / 2, w / 2, -h / 2 + r);
    shape.lineTo(w / 2, h / 2 - r);
    shape.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2);
    shape.lineTo(-w / 2 + r, h / 2);
    shape.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r);
    shape.lineTo(-w / 2, -h / 2 + r);
    shape.quadraticCurveTo(-w / 2, -h / 2, -w / 2 + r, -h / 2);
    k.extrude("paint#25282b", shape, 0.0078, { bevel: 0.0018, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0, 0.0039, 0) });
    k.box("gloss#0a0b0c", 0.0716, 0.0006, 0.151, 0, 0.0076, 0, { bevel: 0.0002 });
    k.box("gloss#1a1c1f", 0.032, 0.002, 0.032, -0.016, -0.002, -0.054, { bevel: 0.0009 });
  }, at, ry);
  const s = screen(0.0685, 0.1475, picture, { x: 0, y: 0.00845, z: 0, rx: -Math.PI / 2 }, { lit: 1.1, pxPerM: 6000, key: (t) => Math.floor(t * 12) });
  body.add(s.mesh);
  stage.tick(s.update);
  return body;
}

const BILL = drawnKey("bill", {
  w: 0.156,
  h: 0.066,
  pxPerM: 4000,
  roughness: 0.85,
  draw(c, w, h) {
    c.fillStyle = "#cdd4bd";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "#4f6a4a";
    c.lineWidth = h * 0.02;
    c.strokeRect(w * 0.025, h * 0.055, w * 0.95, h * 0.89);
    c.lineWidth = 1;
    for (let i = 0; i < 60; i++) {
      c.beginPath();
      c.ellipse(w * 0.5, h * 0.5, w * (0.05 + i * 0.0025), h * (0.18 + i * 0.0035), i * 0.105, 0, 7);
      c.stroke();
    }
    c.fillStyle = "#93a786";
    c.beginPath();
    c.ellipse(w * 0.5, h * 0.5, w * 0.1, h * 0.34, 0, 0, 7);
    c.fill();
    text(c, "CALDER UNION BANK", w * 0.5, h * 0.13, h * 0.09, { align: "center", colour: "#33492f", font: "Georgia, serif" });
    for (const [x, y] of [[0.09, 0.2], [0.91, 0.82]] as const) text(c, "50", x * w, y * h, h * 0.2, { align: "center", colour: "#33492f", font: "Georgia, serif", weight: 700 });
    text(c, "KC 4471 0926 B", w * 0.77, h * 0.24, h * 0.08, { align: "center", colour: "#8f1d1d", weight: 500, font: "Courier New, monospace" });
  },
});

/** Bundle of invented banknotes in a paper band; `ink` marks it as traced money with a splash of dye. */
export function cashBundle(k: Kit, seed = 1, ink = false) {
  const random = mulberry32(seed);
  for (let i = 0; i < 9; i++) k.box("paint#c6cdb6", 0.156 - random() * 0.001, 0.0013, 0.066 - random() * 0.001, (random() - 0.5) * 0.0016, i * 0.00142, (random() - 0.5) * 0.0014, { bevel: 0, ry: (random() - 0.5) * 0.012 });
  k.print(BILL, 0.156, 0.066, 0, 0.0131, 0, { rx: -Math.PI / 2 });
  k.box("paint#e9e2d0", 0.03, 0.0138, 0.0668, 0, -0.0001, 0, { bevel: 0.0004 });
  k.box("paint#2f5a86", 0.004, 0.0002, 0.0668, -0.009, 0.0137, 0, { bevel: 0 });
  if (ink) k.geo("paint#a11d6a", new THREE.CircleGeometry(0.017, 18), new THREE.Matrix4().makeRotationX(-Math.PI / 2).scale(new THREE.Vector3(1, 0.6, 1)).setPosition(0.045, 0.0135, 0.008));
}

/** Broadsheet newspaper folded in half, 380 x 285 mm, front page up, its masthead towards -z. */
export function newspaper(k: Kit) {
  for (let i = 0; i < 7; i++) k.box("paint#d6d2c4", 0.38 - (i % 3) * 0.0015, 0.0012, 0.285 - ((i * 2) % 3) * 0.002, (i % 2) * 0.0008, i * 0.0013, 0, { bevel: 0 });
  k.pipe("paint#d6d2c4", [[-0.19, 0.0048, 0.1425], [0.19, 0.0048, 0.1425]], 0.0046, { sides: 10 });
  k.print(drawnKey("newspaper", { w: 0.38, h: 0.285, pxPerM: 4200, roughness: 0.92, pictures: ["cctv/baggage.jpg"], draw: (c, w, h, [photo]) => {
    const ink = "#1f1e1b";
    const serif = "Georgia, serif";
    c.fillStyle = "#dcd8cb";
    c.fillRect(0, 0, w, h);
    text(c, "The Harbour Courier", w / 2, h * 0.095, h * 0.115, { align: "center", colour: ink, font: serif, weight: 700 });
    c.fillStyle = ink;
    c.fillRect(w * 0.035, h * 0.17, w * 0.93, 3);
    text(c, "Friday 24 May          City edition          No. 21,408", w / 2, h * 0.192, h * 0.022, { align: "center", colour: ink, font: serif, weight: 400 });
    c.fillRect(w * 0.035, h * 0.212, w * 0.93, 1);
    text(c, "Airport opens its bag rooms to cameras", w / 2, h * 0.275, h * 0.082, { align: "center", colour: ink, font: serif, weight: 700, max: w * 0.93 });
    c.filter = "grayscale(1) contrast(0.85) sepia(0.12)";
    c.drawImage(photo!, w * 0.035, h * 0.34, w * 0.6, h * 0.52);
    c.filter = "none";
    text(c, "The make-up hall at Halven International, where 9,000 bags pass on a working day.", w * 0.035, h * 0.885, h * 0.021, { colour: ink, font: serif, weight: 400, max: w * 0.6 });
    const random = mulberry32(4);
    const column = (x: number, y0: number, y1: number, cw: number) => {
      for (let y = y0; y < y1; y += 0.0215) {
        c.fillStyle = `rgba(31,30,27,${0.62 + random() * 0.2})`;
        const last = random() < 0.12;
        for (let at = 0; at < (last ? 0.4 + random() * 0.4 : 1); ) {
          const word = 0.05 + random() * 0.13;
          c.fillRect(w * (x + at * cw), h * y, w * cw * Math.min(word, 1 - at), h * 0.0095);
          at += word + 0.022;
        }
      }
    };
    text(c, "Port strike enters second week", w * 0.66, h * 0.365, h * 0.034, { colour: ink, font: serif, weight: 700, max: w * 0.305 });
    column(0.66, 0.41, 0.98, 0.145);
    column(0.822, 0.41, 0.98, 0.145);
    for (let i = 0; i < 4; i++) column(0.035 + i * 0.153, 0.915, 0.98, 0.142);
  } }), 0.38, 0.285, 0, 0.0096, 0, { rx: -Math.PI / 2 });
}

/** Whose staff pass it is: `face` is a role of the cast. */
export interface Holder {
  face: string;
  name: string;
  job: string;
}

const passKey = ({ face, name, job }: Holder) =>
  drawnKey(`pass_${face}`, { w: 0.054, h: 0.086, pxPerM: 6000, roughness: 0.3, pictures: [`faces/${face}.jpg`], draw: (c, w, h, [photo]) => {
    c.fillStyle = "#f5f6f6";
    c.fillRect(0, 0, w, h);
    c.fillStyle = AIRLINE.navy;
    c.fillRect(0, 0, w, h * 0.2);
    text(c, "HALVEN INTL", w / 2, h * 0.07, h * 0.06, { align: "center" });
    text(c, "AIRSIDE", w / 2, h * 0.145, h * 0.05, { align: "center", weight: 500 });
    idPhoto(c, photo!, w * 0.25, h * 0.225, w * 0.5, h * 0.375);
    text(c, name, w / 2, h * 0.65, h * 0.06, { align: "center", colour: "#15181b", max: w * 0.9 });
    text(c, job, w / 2, h * 0.715, h * 0.042, { align: "center", colour: "#15181b", weight: 400, max: w * 0.9 });
    barcode(c, w * 0.15, h * 0.77, w * 0.7, h * 0.1, 3);
    text(c, "EXP 03/28", w / 2, h * 0.93, h * 0.045, { align: "center", colour: "#a01b1b" });
  } });

/** Staff pass in a holder with a clip; print side up, or worn when stood upright. */
export function badge(k: Kit, holder: Holder = { face: "handler", name: "R. DORAN", job: "Ramp services" }) {
  k.box("plastic#dfe2e4", 0.06, 0.003, 0.094, 0, 0, 0, { bevel: 0.001 });
  k.print(passKey(holder), 0.054, 0.086, 0, 0.00325, 0.001, { rx: -Math.PI / 2 });
  k.box("rubber#d7dadb", 0.012, 0.0015, 0.04, 0, 0.002, -0.062, { bevel: 0.0005 });
  k.box("chrome", 0.013, 0.007, 0.022, 0, 0.001, -0.084, { bevel: 0.0025 });
}

/** Open leather wallet standing on its lower edge: a gold shield with an invented seal in the upper half, the agent's card below. */
export function agentBadge(k: Kit) {
  k.box("leather#17181a", 0.076, 0.104, 0.007, 0, 0.106, 0, { bevel: 0.003 });
  k.box("leather#17181a", 0.076, 0.104, 0.007, 0, 0, 0, { bevel: 0.003 });
  k.box("leather#17181a", 0.07, 0.006, 0.004, 0, 0.102, -0.001, { bevel: 0.001 });
  k.print(drawnKey("agent_card", { w: 0.066, h: 0.09, pxPerM: 6000, roughness: 0.35, pictures: ["faces/agent.jpg"], draw: (c, w, h, [photo]) => {
    c.fillStyle = "#eef0ea";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#1d3a5c";
    c.fillRect(0, 0, w, h * 0.17);
    text(c, "FEDERAL AVIATION CRIMES UNIT", w / 2, h * 0.09, h * 0.055, { align: "center", max: w * 0.92 });
    idPhoto(c, photo!, w * 0.08, h * 0.22, w * 0.38, h * 0.4);
    for (const [i, line] of ["SPECIAL AGENT", "D. HOLLAND", "No. 4471"].entries()) text(c, line, w * 0.5, h * (0.28 + i * 0.12), h * 0.06, { colour: "#15181b", max: w * 0.44, weight: i === 1 ? 700 : 500 });
    text(c, "is an officer of this unit and is to be", w / 2, h * 0.72, h * 0.042, { align: "center", colour: "#33383d", weight: 400, max: w * 0.88 });
    text(c, "given every assistance in that duty", w / 2, h * 0.79, h * 0.042, { align: "center", colour: "#33383d", weight: 400, max: w * 0.88 });
    c.strokeStyle = "#20304a";
    c.lineWidth = h * 0.008;
    c.beginPath();
    for (let i = 0; i <= 40; i++) c.lineTo(w * (0.3 + i * 0.01), h * (0.91 - Math.sin(i * 0.9) * 0.022 * (1 - i / 50)));
    c.stroke();
  } }), 0.066, 0.09, 0, 0.051, 0.0045);
  const shield = new THREE.Shape();
  shield.moveTo(0, 0.034);
  shield.bezierCurveTo(0.008, 0.028, 0.018, 0.027, 0.025, 0.031);
  shield.bezierCurveTo(0.03, 0.012, 0.03, -0.018, 0, -0.034);
  shield.bezierCurveTo(-0.03, -0.018, -0.03, 0.012, -0.025, 0.031);
  shield.bezierCurveTo(-0.018, 0.027, -0.008, 0.028, 0, 0.034);
  k.extrude("chrome#d6a23c", shield, 0.0025, { bevel: 0.0015, matrix: new THREE.Matrix4().makeTranslation(0, 0.158, 0.0055), curveSegments: 20 });
  k.cyl("chrome#d6a23c", 0.0155, 0.0015, 0, 0.158, 0.0085, { axis: "z", sides: 40, bevel: 0.0008 });
  k.cyl("gloss#1d3a5c", 0.0135, 0.0006, 0, 0.158, 0.0096, { axis: "z", sides: 40, bevel: 0.0002 });
  const star = new THREE.Shape(Array.from({ length: 10 }, (_, i) => new THREE.Vector2(Math.sin((i * Math.PI) / 5), Math.cos((i * Math.PI) / 5)).multiplyScalar(i % 2 ? 0.0046 : 0.0112)));
  k.extrude("chrome#e6c06a", star, 0.0006, { bevel: 0.0003, matrix: new THREE.Matrix4().makeTranslation(0, 0.158, 0.0104) });
  for (const [y, w] of [[0.1805, 0.03], [0.1355, 0.022]] as const) k.box("gloss#1d3a5c", w, 0.0042, 0.0012, 0, y, 0.0085, { bevel: 0.0005 });
}

/** Lanyard ribbon for a badge lying on a desk, in a loose loop. */
export function lanyard(k: Kit, colour = "#1d4b7c") {
  const loop = new THREE.CatmullRomCurve3([[0, 0.004, -0.095], [0.04, 0.003, -0.16], [0.11, 0.003, -0.19], [0.17, 0.003, -0.15], [0.16, 0.003, -0.05], [0.1, 0.003, 0], [0.05, 0.004, -0.04], [0.012, 0.0055, -0.095]].map((p) => new THREE.Vector3(...(p as [number, number, number]))));
  k.strap(`fabric${colour}`, loop.getSpacedPoints(48).map((p) => p.toArray()), 0.014, [0, 1, 0], 0.0012);
}

/** Captain's peaked cap on a table, peak to +z. */
export function pilotHat(k: Kit) {
  const crown = new THREE.LatheGeometry([[0.1, 0.044], [0.112, 0.062], [0.13, 0.078], [0.1365, 0.087], [0.134, 0.094], [0.12, 0.098], [0.06, 0.097], [0, 0.096]].map(([r, h]) => new THREE.Vector2(r, h)), 64);
  const c = crown.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < c.count; i++) {
    const [x, y, z] = [c.getX(i), c.getY(i), c.getZ(i)];
    // The front stands up over the badge, the back sags, the cloth pulls between.
    const lift = Math.max(0, y - 0.044) / 0.05;
    c.setXYZ(i, x, y + lift * (z * 0.2 + 0.004 * Math.sin(Math.atan2(z, x) * 7)), z * 1.06);
  }
  crown.computeVertexNormals();
  k.geo("fabric#161a24", crown);
  k.lathe("fabric#14171f", [[0.098, 0], [0.102, 0.002], [0.1025, 0.044], [0.101, 0.05]], 0, 0, 0, { sides: 56 });
  k.lathe("steel#c2a04a", [[0.1035, 0.014], [0.1045, 0.016], [0.1045, 0.024], [0.1035, 0.026]], 0, 0, 0, { sides: 56 });
  const peak = new THREE.RingGeometry(0.1, 0.158, 40, 6, Math.PI + 0.55, Math.PI - 1.1);
  const p = peak.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const [x, y] = [p.getX(i), p.getY(i)];
    p.setXYZ(i, x, 0.018 - (Math.hypot(x, y) - 0.1) * 0.62 - x * x * 0.7, -y);
  }
  const flipped = peak.clone();
  flipped.index!.array.reverse();
  for (const g of [peak, flipped]) {
    g.computeVertexNormals();
    k.geo("gloss#0f1012", g);
  }
  k.geo("steel#c2a04a", new THREE.SphereGeometry(0.014, 20, 12), new THREE.Matrix4().makeScale(1, 1.15, 0.35).setPosition(0, 0.068, 0.121));
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) k.geo("steel#c2a04a", new THREE.SphereGeometry(0.006, 10, 6), new THREE.Matrix4().makeRotationZ(-s * 0.9).scale(new THREE.Vector3(0.6, 1.7, 0.4)).setPosition(s * (0.018 + i * 0.008), 0.058 + i * 0.006, 0.118 + i * 0.002));
}

/** Screwdriver along +x lying on its side, tip at +x. */
export function screwdriver(k: Kit) {
  k.cyl("plastic#c8261c", 0.0145, 0.1, -0.05, 0.0145, 0, { axis: "x", sides: 8, bevel: 0.005 });
  k.cyl("rubber#1a1c1e", 0.0152, 0.04, -0.045, 0.0145, 0, { axis: "x", sides: 24, bevel: 0.003 });
  k.cyl("chrome", 0.003, 0.11, 0.055, 0.0145, 0, { axis: "x", sides: 16 });
  k.box("steel#6d7173", 0.008, 0.0028, 0.005, 0.112, 0.0131, 0, { bevel: 0.0006 });
}

/** Desk gyroscope: the wheel is its own piece so it can spin and lean. */
export function gyroscope(stage: Stage, at: V3) {
  const brass = "steel#b79a55";
  stage.piece("Gyroscope stand", (k) => {
    k.lathe("wood#5c4028", [[0, 0], [0.04, 0], [0.04, 0.006], [0.032, 0.012], [0, 0.012]], 0, 0, 0, { sides: 40 });
    k.lathe(brass, [[0.009, 0.012], [0.004, 0.02], [0.0035, 0.045], [0.006, 0.05], [0, 0.051]], 0, 0, 0, { sides: 24 });
  }, at);
  const lean = new THREE.Group();
  lean.position.set(at[0], at[1] + 0.051, at[2]);
  const frame = stage.piece("Gyroscope", (k) => {
    k.geo(brass, new THREE.TorusGeometry(0.034, 0.0016, 10, 56), new THREE.Matrix4().setPosition(0, 0.036, 0));
    k.geo(brass, new THREE.TorusGeometry(0.034, 0.0016, 10, 56), new THREE.Matrix4().makeRotationX(Math.PI / 2).setPosition(0, 0.036, 0));
    k.cyl(brass, 0.0016, 0.074, 0, 0, 0, { sides: 12 });
  });
  const wheel = stage.piece("", (k) => {
    k.lathe("steel#c3c6c8", [[0.021, -0.004], [0.028, -0.0045], [0.029, -0.003], [0.029, 0.003], [0.028, 0.0045], [0.021, 0.004]], 0, 0, 0, { sides: 56 });
    for (let i = 0; i < 4; i++) k.box("steel#c3c6c8", 0.044, 0.002, 0.005, 0, -0.001, 0, { ry: (i * Math.PI) / 4, bevel: 0.0005 });
  }, [0, 0.036, 0]);
  frame.add(wheel);
  lean.add(frame);
  stage.add(lean);
  stage.tick((t) => {
    wheel.rotation.y = t * 40;
    lean.rotation.set(0.22 * Math.cos(t * 1.4), 0, 0.22 * Math.sin(t * 1.4));
  });
  return lean;
}

const BLUEPRINT = drawnKey("blueprint", {
  w: 0.84,
  h: 0.594,
  pxPerM: 1900,
  roughness: 0.9,
  draw(c, w, h) {
    c.fillStyle = "#234a77";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = "rgba(214,228,240,0.22)";
    c.lineWidth = 1;
    for (let i = 1; i < 42; i++) c.strokeRect((i * w) / 42, 0, 0.1, h);
    for (let i = 1; i < 30; i++) c.strokeRect(0, (i * h) / 30, w, 0.1);
    c.strokeStyle = "#dbe7f1";
    c.lineWidth = 2.5;
    c.strokeRect(w * 0.03, h * 0.04, w * 0.94, h * 0.92);
    // Side view and plan of a small propeller aircraft, drawn as a museum print.
    const body = (y: number, plan: boolean) => {
      c.beginPath();
      c.moveTo(w * 0.12, y);
      c.bezierCurveTo(w * 0.16, y - h * 0.06, w * 0.3, y - h * 0.065, w * 0.45, y - h * 0.045);
      c.lineTo(w * 0.72, y - h * 0.012);
      if (!plan) {
        c.lineTo(w * 0.76, y - h * 0.1);
        c.lineTo(w * 0.8, y - h * 0.1);
        c.lineTo(w * 0.79, y + h * 0.004);
      }
      c.lineTo(w * 0.72, y + h * 0.012);
      c.lineTo(w * 0.45, y + h * 0.045);
      c.bezierCurveTo(w * 0.3, y + h * 0.065, w * 0.16, y + h * 0.06, w * 0.12, y);
      c.stroke();
    };
    body(h * 0.24, false);
    body(h * 0.63, true);
    for (const s of [-1, 1]) {
      c.beginPath();
      c.moveTo(w * 0.26, h * 0.63 + s * h * 0.06);
      c.lineTo(w * 0.29, h * 0.63 + s * h * 0.28);
      c.lineTo(w * 0.37, h * 0.63 + s * h * 0.28);
      c.lineTo(w * 0.4, h * 0.63 + s * h * 0.05);
      c.moveTo(w * 0.7, h * 0.63 + s * h * 0.013);
      c.lineTo(w * 0.73, h * 0.63 + s * h * 0.1);
      c.lineTo(w * 0.77, h * 0.63 + s * h * 0.1);
      c.lineTo(w * 0.78, h * 0.63);
      c.stroke();
    }
    c.lineWidth = 1.5;
    for (const y of [0.36, 0.93]) {
      c.strokeRect(w * 0.12, h * y, w * 0.67, 0.1);
      for (const x of [0.12, 0.79]) c.strokeRect(w * x, h * (y - 0.015), 0.1, h * 0.03);
    }
    text(c, "8 240", w * 0.45, h * 0.345, h * 0.022, { align: "center", weight: 400, font: "Consolas, monospace" });
    c.strokeRect(w * 0.72, h * 0.82, w * 0.24, h * 0.13);
    text(c, "TRAINER TYPE 4", w * 0.735, h * 0.85, h * 0.026);
    text(c, "GENERAL ARRANGEMENT", w * 0.735, h * 0.885, h * 0.018, { weight: 400 });
    text(c, "SHEET 1 OF 6     SCALE 1:20", w * 0.735, h * 0.925, h * 0.016, { weight: 400 });
  },
});

/** Drawing sheet, flat with one curling end held by its own roll. */
export function blueprint(k: Kit) {
  k.print(BLUEPRINT, 0.84, 0.594, 0, 0.001, 0, { rx: -Math.PI / 2 });
  k.cyl("paint#e7ebee", 0.016, 0.594, 0.43, 0.016, 0, { axis: "z", sides: 24 });
}

/** Sealed code card in its red-edged plastic sleeve. */
export function sealedCard(k: Kit) {
  k.box("gloss#b3221c", 0.075, 0.003, 0.115, 0, 0, 0, { bevel: 0.001 });
  k.print(drawnKey("sealed_card", {
    w: 0.067,
    h: 0.105,
    pxPerM: 4500,
    roughness: 0.25,
    draw(c, w, h) {
      c.fillStyle = "#f2efe4";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#b3221c";
      c.fillRect(0, h * 0.06, w, h * 0.17);
      text(c, "SEALED", w / 2, h * 0.148, h * 0.12, { align: "center", weight: 800 });
      text(c, "FLIGHT DECK", w / 2, h * 0.32, h * 0.075, { align: "center", colour: "#15181b" });
      text(c, "Open only in", w / 2, h * 0.46, h * 0.058, { align: "center", colour: "#15181b", weight: 400 });
      text(c, "an emergency", w / 2, h * 0.53, h * 0.058, { align: "center", colour: "#15181b", weight: 400 });
      c.setLineDash([5, 4]);
      c.strokeStyle = "#15181b";
      c.strokeRect(0, h * 0.64, w, 0.1);
      c.setLineDash([]);
      text(c, "No. 0417", w / 2, h * 0.82, h * 0.08, { align: "center", colour: "#b3221c", font: "Courier New, monospace" });
    },
  }), 0.067, 0.105, 0, 0.0032, 0, { rx: -Math.PI / 2 });
}

const label = (name: string, w: number, h: number, back: string, lines: readonly (readonly [string, number, number, string])[]) =>
  drawnKey(`meal_${name}`, { w, h, pxPerM: 4000, roughness: 0.45, draw: (c, pw, ph) => {
    c.fillStyle = back;
    c.fillRect(0, 0, pw, ph);
    for (const [words, y, size, colour] of lines) text(c, words, pw / 2, ph * y, ph * size, { align: "center", colour, max: pw * 0.9 });
  } });

/** Foil pressed over a dish: ridges that wander, sharper towards the crimped edge. Its rim lies at y = 0. */
function foilLid(w: number, d: number, seed: number) {
  const g = new THREE.PlaneGeometry(w, d, 60, 38).rotateX(-Math.PI / 2);
  const p = g.getAttribute("position");
  const fold = (a: number, b: number) => 1 - Math.abs(Math.sin(a + 1.7 * Math.sin(b * 0.7 + seed)));
  for (let i = 0; i < p.count; i++) {
    const [x, z] = [p.getX(i), p.getZ(i)];
    const rim = Math.max(Math.abs(x) / (w / 2), Math.abs(z) / (d / 2));
    const inner = THREE.MathUtils.smoothstep(1 - rim, 0.05, 0.22);
    const crease = 0.0016 * fold(x * 95 + z * 40, z * 120) ** 3 + 0.0012 * fold(z * 110 - x * 60, x * 100 + 2) ** 3;
    const crimp = 0.0011 * Math.sin((Math.abs(x) / w > Math.abs(z) / d ? z : x) * 900 + seed);
    p.setXYZ(i, x, 0.004 * inner + crease * (0.25 + 0.75 * inner) + crimp * (1 - inner), z);
  }
  g.computeVertexNormals();
  return g;
}

/** Economy tray as it is handed over, 33 x 23 cm: hot dish under foil, ring cake, croissant, sealed water, wrapped cutlery, cup. */
export async function mealTray(stage: Stage, at: V3 = [0, 0, 0], ry = 0) {
  const tray = stage.piece("Meal tray", (k) => {
    const [w, d] = [0.33, 0.23];
    k.extrude("plastic#8f979c", roundRect(w, d, 0.02), 0.0025, { bevel: 0.0006, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2) });
    const rim = roundRect(w, d, 0.02);
    rim.holes.push(roundRect(w - 0.007, d - 0.007, 0.0165));
    k.extrude("plastic#8f979c", rim, 0.014, { bevel: 0.0012, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2) });
    k.print(label("liner", 0.31, 0.21, "#e9e7df", [["northway", 0.5, 0.09, "#c9cdcc"]]), 0.31, 0.21, 0, 0.0034, 0, { rx: -Math.PI / 2 });
    // Hot dish: a pressed foil tub under its crimped lid, with the kitchen's sticker.
    const tub = roundRect(0.168, 0.108, 0.016);
    k.extrude("alu#c4c7c9", tub, 0.028, { bevel: 0.0015, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(0.062, 0.005, 0.05) });
    k.geo("alu#d9dcdd", foilLid(0.178, 0.118, 3), new THREE.Matrix4().makeRotationY(0.015).setPosition(0.062, 0.0355, 0.05));
    k.print(label("dish", 0.05, 0.032, "#f4f3ee", [["CHICKEN & RICE", 0.36, 0.22, "#1d2a35"], ["contains milk, celery", 0.7, 0.15, "#5a646c"]]), 0.05, 0.032, 0.085, 0.0428, 0.062, { rx: -Math.PI / 2, rz: 0.12 });
    // Square dish for the cake, napkin under the croissant.
    const dish = roundRect(0.092, 0.092, 0.012);
    k.extrude("gloss#f0f1ef", dish, 0.0035, { bevel: 0.001, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(-0.098, 0.004, 0.052) });
    const wall = roundRect(0.096, 0.096, 0.014);
    wall.holes.push(roundRect(0.09, 0.09, 0.011));
    k.extrude("gloss#f0f1ef", wall, 0.02, { bevel: 0.0008, matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(-0.098, 0.004, 0.052) });
    k.box("fabric#e4e5e2", 0.13, 0.0016, 0.085, -0.092, 0.004, -0.052, { ry: 0.05, bevel: 0.0006 });
    // Sealed water with a peel tab.
    k.lathe("glass#dfeaf0", [[0, 0.005], [0.028, 0.005], [0.033, 0.04], [0.036, 0.041]], 0.128, 0, -0.06, { sides: 36 });
    k.geo("alu#dfe1e1", new THREE.CylinderGeometry(0.0375, 0.0375, 0.0006, 40), new THREE.Matrix4().setPosition(0.128, 0.0415, -0.06));
    k.print(label("water", 0.044, 0.03, "#2f6ea3", [["Still water", 0.4, 0.26, "#ffffff"], ["100 ml", 0.74, 0.18, "#d6e6f2"]]), 0.044, 0.03, 0.128, 0.0422, -0.06, { rx: -Math.PI / 2, rz: -0.2 });
    k.box("alu#dfe1e1", 0.014, 0.0005, 0.016, 0.128, 0.0412, -0.0235, { rx: 0.25, bevel: 0 });
    // Cutlery and napkin rolled in a paper sleeve, butter, creamer.
    k.with(new THREE.Matrix4().makeRotationY(-0.04).setPosition(0.036, 0.004, -0.07), () => {
      k.box("paint#f1efe7", 0.028, 0.009, 0.074, 0, 0, 0, { bevel: 0.004 });
      k.box("paint#1d3a5c", 0.0286, 0.0094, 0.022, 0, -0.0002, 0.005, { bevel: 0.004 });
      for (const [x, wide] of [[-0.007, 0.006], [0.001, 0.0075], [0.008, 0.005]] as const) k.box("chrome", wide, 0.0015, 0.022, x, 0.004, -0.043, { bevel: 0.0006 });
    });
    k.box("alu#c9a545", 0.026, 0.008, 0.019, 0.078, 0.004, -0.094, { ry: 0.3, bevel: 0.0022 });
    k.lathe("gloss#eceeed", [[0, 0.004], [0.011, 0.004], [0.015, 0.018], [0.0175, 0.0185]], 0.077, 0, -0.055, { sides: 26 });
    k.geo("alu#dfe1e1", new THREE.CylinderGeometry(0.0178, 0.0178, 0.0004, 28), new THREE.Matrix4().setPosition(0.077, 0.0188, -0.055));
  }, at, ry);
  for (const [name, height, x, y, z, turn] of [["croissant", 0.042, -0.092, 0.006, -0.052, 0.3], ["carrot_cake", 0.032, -0.098, 0.0075, 0.052, 1.1]] as const) {
    const food = await model(name, height);
    food.position.set(x, y, z);
    food.rotation.y = turn;
    tray.add(food);
  }
  return tray;
}

/** Ear defenders standing on a table on their cups; the band is an arch over a head 0.155 wide. Origin between the cups. */
export function earDefenders(k: Kit, colour = "#c8261c") {
  for (const s of [-1, 1]) {
    k.geo(`plastic${colour}`, shellGeometry(0.068, 0.096, 0.036, 0.016, () => 0, [14, 18, 6]), new THREE.Matrix4().makeRotationY((s * Math.PI) / 2).setPosition(s * 0.093, 0, 0));
    k.geo("rubber#17181a", shellGeometry(0.066, 0.092, 0.02, 0.009, () => 0, [14, 18, 5]), new THREE.Matrix4().makeRotationY((s * Math.PI) / 2).setPosition(s * 0.077, 0, 0));
    k.pipe("steel#8d9295", [[s * 0.118, -0.012, 0], [s * 0.118, 0.055, 0], [s * 0.1, 0.095, 0]], 0.002, { bend: 0.03, sides: 8 });
  }
  const arch = new THREE.Shape();
  arch.absellipse(0, 0.06, 0.11, 0.095, Math.PI * 0.1, Math.PI * 0.9, false, 0);
  arch.absellipse(0, 0.06, 0.103, 0.088, Math.PI * 0.9, Math.PI * 0.1, true, 0);
  k.extrude("rubber#17181a", arch, 0.026, { bevel: 0.0015, curveSegments: 28 });
}

/** Desk 3D printer, 0.44 wide, front to +z; it lays down a small toy boat, head and bed moving with t. */
export function printer3d(stage: Stage, at: V3, ry = 0, progress = 0.55) {
  const group = new THREE.Group();
  group.position.set(...at);
  group.rotation.y = ry;
  const dark = "alu#4a4e52";
  const frame = stage.piece("", (k) => {
    k.box("paint#2a2d30", 0.4, 0.06, 0.38, 0, 0.012, 0, { bevel: 0.008 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl("rubber", 0.016, 0.012, sx * 0.17, 0, sz * 0.15, { sides: 20 });
    for (const s of [-1, 1]) {
      k.box(dark, 0.02, 0.42, 0.04, s * 0.205, 0.05, -0.02, { bevel: 0.002 });
      k.cyl("steel", 0.004, 0.37, s * 0.18, 0.07, -0.04, { sides: 12 });
      k.box("paint#17191b", 0.042, 0.042, 0.04, s * 0.18, 0.06, -0.04, { bevel: 0.004 });
    }
    k.box(dark, 0.43, 0.02, 0.04, 0, 0.47, -0.02, { bevel: 0.002 });
    for (const s of [-1, 1]) k.box(dark, 0.02, 0.02, 0.4, s * 0.07, 0.072, 0, { bevel: 0.002 });
    // Control knob and screen, spool of filament on the top bar.
    k.box("paint#1b1d20", 0.13, 0.07, 0.025, 0.12, 0.006, 0.2, { bevel: 0.005, rx: -0.4 });
    k.box("glow1.6#7fc0ff", 0.062, 0.036, 0.002, 0.1, 0.028, 0.214, { bevel: 0, rx: -0.4 });
    k.cyl("plastic#d4d5d2", 0.011, 0.014, 0.16, 0.044, 0.215, { axis: "z", sides: 24 });
    for (const s of [-1, 1]) k.pipe("steel", [[s * 0.03, 0.49, -0.02], [0, 0.58, -0.02]], 0.004, { sides: 8 });
    k.cyl("plastic#1b1d20", 0.1, 0.004, -0.032, 0.58, -0.02, { axis: "x", sides: 48 });
    k.cyl("plastic#1b1d20", 0.1, 0.004, 0.032, 0.58, -0.02, { axis: "x", sides: 48 });
    k.cyl("gloss#d9722b", 0.082, 0.058, 0, 0.58, -0.02, { axis: "x", sides: 48 });
  });
  const base = 0.1;
  const layer = 0.0006;
  const total = 70;
  const made = Math.round(total * progress);
  // Outline of the toy boat at height f (0 to 1).
  const hull = (f: number, a: number) => {
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const l = 0.03 + f * 0.008;
    return [l * c * (c > 0 ? 1.15 : 0.85), (0.013 + f * 0.004) * s * (c > 0.3 ? 1 - ((c - 0.3) / 0.7) ** 2 * 0.85 : 1)] as const;
  };
  const bed = stage.piece("", (k) => {
    k.box("steel#54595c", 0.235, 0.004, 0.235, 0, base - 0.008, 0, { bevel: 0.001 });
    k.box("rubber#26292b", 0.235, 0.003, 0.235, 0, base - 0.0035, 0, { bevel: 0.001 });
    for (let j = 0; j < made; j++)
      k.pipe("plastic#d9722b", Array.from({ length: 36 }, (_, i) => {
        const [x, z] = hull(j / total, (i / 36) * Math.PI * 2);
        return [x, base + j * layer, z] as const;
      }), 0.00045, { closed: true, sides: 5, bend: 0 });
    k.box("plastic#d9722b", 0.05, 0.001, 0.02, 0, base + (made - 1.6) * layer, 0, { bevel: 0 });
  });
  const beam = stage.piece("", (k) => {
    k.box(dark, 0.4, 0.02, 0.02, 0, 0.035, 0.012, { bevel: 0.002 });
    for (const s of [-1, 1]) k.box("paint#17191b", 0.045, 0.06, 0.05, s * 0.19, 0.015, 0, { bevel: 0.006 });
    k.strap("rubber#17181a", [[-0.18, 0.045, 0.023], [0.18, 0.045, 0.023]], 0.006, [0, 0, 1], 0.001);
  });
  const head = stage.piece("", (k) => {
    k.box("paint#1b1d20", 0.05, 0.06, 0.04, 0, 0.014, 0.046, { bevel: 0.006 });
    k.cyl("rubber#0c0d0e", 0.018, 0.004, 0, 0.044, 0.068, { axis: "z", sides: 24 });
    k.box("alu#9da2a5", 0.02, 0.01, 0.016, 0, 0.004, 0.04, { bevel: 0.002 });
    k.cyl("steel#b79a55", 0.0008, 0.005, 0, -0.0005, 0.04, { r2: 0.004, sides: 16 });
    k.pipe("rubber#e6e8e8", [[0, 0.07, 0.04], [0.01, 0.2, 0.0], [0.03, 0.3, -0.03], [0.02, 0.4, -0.03]], 0.002, { bend: 0.1, sides: 8 });
  });
  group.add(frame, bed, beam, head);
  stage.add(group, "3D printer");
  stage.tick((t) => {
    const a = t * 2.6;
    const [x, z] = hull(made / total, a);
    const y = base + made * layer;
    bed.position.z = 0.02 - z;
    beam.position.y = y;
    head.position.set(x, y, -0.02);
  });
  return group;
}
