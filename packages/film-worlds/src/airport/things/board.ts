import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";

type Pen = CanvasRenderingContext2D;

/** Photographs pinned up in the case: people as head-and-shoulder shapes against a wall, places as simple scenes. */
const face = (skin: string, hair: string, top: string, long: boolean) => (c: Pen, w: number, h: number) => {
  const g = c.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#c3cbd0");
  g.addColorStop(1, "#8d979d");
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  const blob = (x: number, y: number, rx: number, ry: number, colour: string) => {
    c.fillStyle = colour;
    c.beginPath();
    c.ellipse(x * w, y * h, rx * w, ry * h, 0, 0, 7);
    c.fill();
  };
  c.filter = `blur(${w * 0.006}px)`;
  if (long) blob(0.5, 0.5, 0.24, 0.27, hair);
  blob(0.5, 1.02, 0.4, 0.3, top);
  c.fillStyle = skin;
  c.fillRect(w * 0.42, h * 0.56, w * 0.16, h * 0.18);
  blob(0.5, 0.42, 0.165, 0.21, skin);
  blob(0.5, 0.265, 0.185, 0.115, hair);
  for (const s of [-1, 1]) {
    blob(0.5 + s * 0.07, 0.41, 0.022, 0.011, "#231c18");
    blob(0.5 + s * 0.07, 0.375, 0.038, 0.008, hair);
  }
  blob(0.5, 0.47, 0.018, 0.03, "rgba(80,40,25,0.25)");
  blob(0.5, 0.535, 0.045, 0.01, "#8a4a40");
  const shade = c.createLinearGradient(w * 0.3, 0, w * 0.72, 0);
  shade.addColorStop(0, "rgba(0,0,0,0)");
  shade.addColorStop(1, "rgba(0,0,0,0.3)");
  c.fillStyle = shade;
  c.fillRect(0, 0, w, h);
  c.filter = "none";
};

const place = (kind: number) => (c: Pen, w: number, h: number) => {
  c.fillStyle = ["#aab6bd", "#3b4046", "#8f8a80", "#26313a"][kind % 4]!;
  c.fillRect(0, 0, w, h);
  c.fillStyle = ["#6b7074", "#5e6468", "#5d584f", "#4a5358"][kind % 4]!;
  c.fillRect(0, h * 0.58, w, h * 0.42);
  const random = mulberry32(kind + 11);
  c.filter = `blur(${w * 0.004}px)`;
  for (let i = 0; i < 9; i++) {
    c.fillStyle = `hsl(${random() * 360},${10 + random() * 25}%,${18 + random() * 40}%)`;
    const s = 0.08 + random() * 0.2;
    c.fillRect(w * (random() * 0.85), h * (0.62 - s + random() * 0.25), w * s, h * s * 1.1);
  }
  if (kind === 1) {
    c.fillStyle = "#d8dde0";
    for (let i = 0; i < 4; i++) c.fillRect(w * (0.05 + i * 0.25), h * 0.08, w * 0.17, h * 0.02);
  }
  c.filter = "none";
};

const photo = (name: string, draw: (c: Pen, w: number, h: number) => void, wide = false) =>
  drawnKey(`photo_${name}`, {
    w: wide ? 0.15 : 0.1,
    h: wide ? 0.1 : 0.13,
    pxPerM: 2600,
    roughness: 0.25,
    draw(c, w, h) {
      draw(c, w, h);
      c.strokeStyle = "#f2f0ea";
      c.lineWidth = w * 0.07;
      c.strokeRect(0, 0, w, h);
    },
  });

const PEOPLE = [
  photo("a", face("#c89a7c", "#2b211c", "#d9b21c", false)),
  photo("b", face("#8a5f45", "#17120f", "#2c3f57", false)),
  photo("c", face("#e0b79c", "#6b4a2d", "#3a3d40", true)),
  photo("d", face("#b98262", "#201914", "#5a6b45", false)),
  photo("e", face("#e3c2ab", "#8f8a84", "#26313f", false)),
];
const PLACES = [0, 1, 2, 3].map((i) => photo(`p${i}`, place(i), true));

const MAP = drawnKey("case_map", {
  w: 0.62,
  h: 0.46,
  pxPerM: 1800,
  roughness: 0.8,
  draw(c, w, h) {
    c.fillStyle = "#e6e0cf";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#b5cfd8";
    c.beginPath();
    c.moveTo(0, h);
    for (const [x, y] of [[0, 0.7], [0.12, 0.74], [0.22, 0.66], [0.35, 0.7], [0.46, 0.8], [0.6, 0.76], [0.72, 0.86], [0.9, 0.82], [1, 0.9], [1, 1]] as const) c.lineTo(x * w, y * h);
    c.fill();
    const random = mulberry32(8);
    c.fillStyle = "#c9d3ac";
    for (let i = 0; i < 7; i++) c.fillRect(w * random() * 0.9, h * random() * 0.5, w * 0.1, h * 0.09);
    for (let i = 0; i < 46; i++) {
      c.strokeStyle = i < 6 ? "#e2a23c" : "#fffdf6";
      c.lineWidth = i < 6 ? h * 0.012 : h * 0.005;
      c.beginPath();
      const v = random() < 0.5;
      const at = random();
      c.moveTo(v ? at * w : 0, v ? 0 : at * h * 0.66);
      c.lineTo(v ? (at + (random() - 0.5) * 0.12) * w : w, v ? h * 0.66 : (at + (random() - 0.5) * 0.1) * h * 0.66);
      c.stroke();
    }
    c.fillStyle = "#c9c4b4";
    c.fillRect(w * 0.56, h * 0.28, w * 0.26, h * 0.15);
    c.strokeStyle = "#8d8876";
    c.lineWidth = h * 0.012;
    c.strokeRect(w * 0.57, h * 0.31, w * 0.24, 0.1);
    text(c, "HALVEN INTL AIRPORT", w * 0.69, h * 0.39, h * 0.022, { align: "center", colour: "#4b4738" });
    text(c, "KESTREL BAY", w * 0.34, h * 0.88, h * 0.04, { align: "center", colour: "#5f8794", font: "Georgia, serif", weight: 400 });
    c.strokeStyle = "#b3221c";
    c.lineWidth = h * 0.009;
    for (const [x, y, r] of [[0.66, 0.35, 0.09], [0.24, 0.42, 0.05]] as const) {
      c.beginPath();
      c.arc(x * w, y * h, r * h, 0.2, 6.6);
      c.stroke();
    }
    c.strokeStyle = "rgba(90,80,60,0.25)";
    c.lineWidth = 2;
    for (const f of [0.25, 0.5, 0.75]) c.strokeRect(f * w, -4, 0.1, h + 8);
    c.strokeRect(-4, h * 0.5, w + 8, 0.1);
  },
});

const clipping = drawnKey("case_clipping", {
  w: 0.14,
  h: 0.2,
  pxPerM: 2400,
  roughness: 0.92,
  draw(c, w, h) {
    c.fillStyle = "#d9d3c0";
    c.fillRect(0, 0, w, h);
    text(c, "Bags vanish between", w * 0.06, h * 0.07, h * 0.055, { colour: "#1c1a17", font: "Georgia, serif", weight: 700, max: w * 0.88 });
    text(c, "gate and carousel", w * 0.06, h * 0.13, h * 0.055, { colour: "#1c1a17", font: "Georgia, serif", weight: 700, max: w * 0.88 });
    c.fillStyle = "#7d786c";
    c.fillRect(w * 0.06, h * 0.19, w * 0.88, h * 0.3);
    c.fillStyle = "#4c4942";
    for (let i = 0; i < 26; i++) for (const x of [0.06, 0.52]) c.fillRect(w * x, h * (0.53 + i * 0.0175), w * (i % 8 === 7 ? 0.2 : 0.42), h * 0.006);
  },
});

const note = (name: string, colour: string, lines: readonly string[]) =>
  drawnKey(`note_${name}`, {
    w: 0.076,
    h: 0.076,
    pxPerM: 3000,
    roughness: 0.9,
    draw(c, w, h) {
      c.fillStyle = colour;
      c.fillRect(0, 0, w, h);
      for (const [i, l] of lines.entries()) text(c, l, w * 0.08, h * (0.2 + i * 0.2), h * 0.15, { colour: "#22315e", weight: 500, font: "'Segoe Print', 'Comic Sans MS', cursive", max: w * 0.86 });
    },
  });
const NOTES = [note("a", "#f3e27a", ["Who had", "the key", "on the 9th?"]), note("b", "#f0b7c4", ["Badge log", "02:14 !"]), note("c", "#b9dcae", ["Call port", "office"]), note("d", "#f3e27a", ["Same shift", "4 of 5"])];

/** Cork board 1.8 x 1.2 m centred on the origin, facing +z, with a case pinned to it and red thread between pins. */
export function caseBoard(k: Kit, page: string) {
  const [W, H] = [1.8, 1.2];
  k.box("wall#a87d52", W, H, 0.012, 0, -H / 2, 0.006, { bevel: 0 });
  for (const s of [-1, 1]) {
    k.box("wood#8f6b45", W + 0.07, 0.035, 0.026, 0, (s * H) / 2 + (s > 0 ? 0 : -0.035), 0.013, { bevel: 0.004 });
    k.box("wood#8f6b45", 0.035, H, 0.026, s * (W / 2 + 0.0175), -H / 2, 0.013, { bevel: 0.004 });
  }
  const random = mulberry32(21);
  const pins: [number, number][] = [];
  let layer = 0;
  const pin = (key: string, w: number, h: number, x: number, y: number, colour = "#b3221c") => {
    const rz = (random() - 0.5) * 0.12;
    layer++;
    k.print(key, w, h, x, y, 0.0135 + layer * 0.0002, { rz, rx: -0.012 });
    const p: [number, number] = [x + (random() - 0.5) * 0.02, y + h / 2 - 0.012];
    k.cyl(`plastic${colour}`, 0.0045, 0.011, p[0], p[1], 0.021, { axis: "z", sides: 12, bevel: 0.002 });
    k.geo(`plastic${colour}`, new THREE.SphereGeometry(0.0062, 12, 8), new THREE.Matrix4().setPosition(p[0], p[1], 0.029));
    pins.push(p);
    return p;
  };
  const map = pin(MAP, 0.62, 0.46, -0.05, 0.02, "#2b5fa3");
  const suspects = ([[-0.72, 0.4], [-0.5, 0.43], [-0.72, 0.08], [-0.55, -0.2], [0.72, 0.38]] as const).map(([x, y], i) => pin(PEOPLE[i]!, 0.1, 0.13, x, y));
  const scenes = ([[0.4, 0.42], [0.62, 0.12], [0.44, -0.3], [-0.14, -0.42]] as const).map(([x, y], i) => pin(PLACES[i]!, 0.15, 0.1, x, y));
  pin(clipping, 0.14, 0.2, 0.14, 0.44, "#e0b010");
  pin(clipping, 0.12, 0.17, 0.75, -0.18, "#2f8f4a");
  pin(page, 0.15, 0.212, -0.36, -0.42, "#2b5fa3");
  pin(page, 0.15, 0.212, 0.24, -0.42, "#e0b010");
  for (const [i, [x, y]] of ([[-0.62, 0.24], [0.6, 0.27], [0.62, -0.46], [-0.74, -0.42]] as const).entries()) pin(NOTES[i]!, 0.076, 0.076, x, y, "#e8e6df");
  const thread = (a: readonly [number, number], b: readonly [number, number]) => {
    const pts = Array.from({ length: 9 }, (_, i) => {
      const f = i / 8;
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f - 0.012 * Math.sin(f * Math.PI), 0.0265] as const;
    });
    k.pipe("fabric#a3161a", pts, 0.0011, { sides: 5, bend: 0 });
  };
  const airport = [0.05, 0.13] as const;
  k.cyl("plastic#b3221c", 0.006, 0.016, airport[0], airport[1], 0.022, { axis: "z", sides: 12 });
  for (const p of [suspects[0]!, suspects[1]!, suspects[3]!, scenes[0]!, scenes[1]!]) thread(airport, p);
  thread(suspects[0]!, suspects[2]!);
  thread(suspects[4]!, scenes[1]!);
  thread(scenes[2]!, [-0.2, 0.06]);
  thread(scenes[3]!, [-0.2, 0.06]);
  return map;
}
