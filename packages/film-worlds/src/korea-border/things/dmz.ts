import { fbm, mulberry32, noise2 } from "film-stage/random";
import * as THREE from "three";

import { clods, ridges, shellHoles } from "../land";
import { drawnKey } from "../prints";
import { text } from "../signs";

const smooth = THREE.MathUtils.smoothstep;

export const DMZ = {
  fenceSouth: 17,
  fenceOuter: 10.5,
  trackSouth: 21.4,
  mdl: -37,
  fenceNorth: -88,
  trackNorth: -94,
  half: 170,
} as const;

export const PADS = {
  gop: { x: -34, z: 27, r: 6, up: 1.7 },
  gopFar: { x: 58, z: 29, r: 6, up: 3.2 },
  kpa: { x: 15, z: -101, r: 5, up: 3.2 },
  kpaFar: { x: -72, z: -112, r: 5, up: 4 },
} as const;

const pathNorth = (x: number) => DMZ.fenceNorth + 5 * Math.sin(x * 0.021) + 3 * Math.sin(x * 0.053 + 1);
export const northAt = pathNorth;
export const streamAt = (x: number) => -31 + 6 * Math.sin(x * 0.035) + 3 * Math.sin(x * 0.09 + 2);

const track = (z: number, centre: number) => 1 - smooth(Math.abs(z - centre), 1.5, 2.4);

function wild(x: number, z: number) {
  const gully = -7.2 * smooth(-z, -7, 30) + 13.5 * smooth(-z, 42, 92);
  const away = Math.hypot(Math.max(0, Math.abs(x) - 80), Math.max(0, z - 34), Math.max(0, -z - 108));
  const hills = ridges(x, z, 430, 5) * (95 * smooth(away, 0, 420)) + ridges(x + 900, z, 1500, 11) * 420 * smooth(away, 380, 2100);
  const open = smooth(-z, -9, 4);
  const bumps = clods(x, z, 9) * (0.3 + 0.7 * open) + 1.7 * open * (fbm(x * 0.035, z * 0.035, 3, 23) * 2 - 1);
  const holes = z < 6 && z > -84 ? shellHoles(x, z, 4) * smooth(-z, -6, 0) : 0;
  const bed = -1.3 * (1 - smooth(Math.abs(z - streamAt(x)), 0.8, 4.2));
  return gully + hills + bumps + holes + bed;
}

export function dmzHeight(x: number, z: number): number {
  let y = wild(x, z);
  const north = pathNorth(x);
  for (const [centre, width] of [[DMZ.trackSouth, 0.55], [north - 5.5, 0.5]] as const) {
    const on = track(z, centre);
    if (on <= 0) continue;
    const ruts = Math.exp(-(((Math.abs(z - centre) - 0.75) / 0.24) ** 2)) * (0.07 + 0.09 * noise2(x * 0.4, z, 3));
    y += (wild(x, centre) * 0.6 + y * 0.4 - y) * on * width - ruts * on;
  }
  for (const p of Object.values(PADS)) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.r * 3.6) y = THREE.MathUtils.lerp(y, wild(p.x, p.z) + p.up + clods(x, z, 9) * 0.22 * smooth(d, p.r * 0.7, p.r * 1.4), 1 - smooth(d, p.r, p.r * 3.6));
  }
  return y;
}

export function registerDmzPrints() {
  for (const [name, lines] of [
    ["dmz_mdl_south", ["군사분계선", "MILITARY", "DEMARCATION LINE"]],
    ["dmz_mdl_north", ["군사분계선", "軍事分界線"]],
  ] as const)
    drawnKey(name, {
      w: 0.9,
      h: 0.48,
      pxPerM: 1200,
      roughness: 0.8,
      draw(c, w, h) {
        c.fillStyle = "#c79a24";
        c.fillRect(0, 0, w, h);
        const random = mulberry32(name.length);
        for (let i = 0; i < 260; i++) {
          const [x, y, r] = [random() * w, random() ** 0.5 * h, w * (0.002 + random() ** 4 * 0.06)];
          c.fillStyle = `rgba(${70 + random() * 50},${28 + random() * 24},14,${0.25 + random() * 0.55})`;
          c.beginPath();
          c.ellipse(x, y, r, r * (0.6 + random()), random() * 3, 0, Math.PI * 2);
          c.fill();
          if (random() < 0.12) c.fillRect(x - r * 0.2, y, r * 0.4, h * 0.3 * random());
        }
        for (const [i, line] of lines.entries()) text(c, line, w / 2, h * ((i + 0.6) / (lines.length + 0.2)), h * (i ? 0.2 : 0.3), { align: "center", colour: "#15120c", weight: 800, max: w * 0.9 });
      },
    });
  drawnKey("dmz_mine_triangle", {
    w: 0.3,
    h: 0.26,
    pxPerM: 1800,
    alpha: true,
    roughness: 0.6,
    draw(c, w, h) {
      c.clearRect(0, 0, w, h);
      c.fillStyle = "#a81d17";
      c.beginPath();
      c.moveTo(w * 0.02, h * 0.02);
      c.lineTo(w * 0.98, h * 0.02);
      c.lineTo(w * 0.5, h * 0.98);
      c.closePath();
      c.fill();
      text(c, "지뢰", w / 2, h * 0.22, h * 0.26, { align: "center", colour: "#f1ede0", weight: 800 });
      text(c, "MINE", w / 2, h * 0.48, h * 0.2, { align: "center", colour: "#f1ede0", weight: 800 });
    },
  });
  drawnKey("dmz_zone", {
    w: 2.6,
    h: 0.9,
    pxPerM: 800,
    roughness: 0.5,
    draw(c, w, h) {
      c.fillStyle = "#1f5a3a";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#f2f2ee";
      c.lineWidth = w * 0.012;
      c.strokeRect(w * 0.015, h * 0.04, w * 0.97, h * 0.92);
      c.fillStyle = "#b3201c";
      c.fillRect(w * 0.03, h * 0.72, w * 0.94, h * 0.22);
      text(c, "비무장지대 DMZ", w / 2, h * 0.26, h * 0.26, { align: "center", colour: "#fff", weight: 800, max: w * 0.9 });
      text(c, "민간인통제선 · CIVILIAN CONTROL LINE", w / 2, h * 0.52, h * 0.11, { align: "center", colour: "#f2f2ee", weight: 700, max: w * 0.9 });
      text(c, "출입금지 · NO ENTRY", w / 2, h * 0.83, h * 0.15, { align: "center", colour: "#fff", weight: 800, max: w * 0.9 });
    },
  });
  drawnKey("dmz_mines_red", {
    w: 1.0,
    h: 0.75,
    pxPerM: 1200,
    roughness: 0.55,
    draw(c, w, h) {
      c.fillStyle = "#f0eee6";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#b3201c";
      c.lineWidth = w * 0.035;
      c.strokeRect(w * 0.03, h * 0.04, w * 0.94, h * 0.92);
      c.fillStyle = "#b3201c";
      c.fillRect(w * 0.03, h * 0.04, w * 0.94, h * 0.24);
      text(c, "위 험", w / 2, h * 0.16, h * 0.17, { align: "center", colour: "#fff", weight: 800 });
      text(c, "지뢰지대", w / 2, h * 0.43, h * 0.2, { align: "center", colour: "#b3201c", weight: 800 });
      text(c, "MINES · DANGER", w / 2, h * 0.62, h * 0.11, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "출입금지 · KEEP OUT", w / 2, h * 0.8, h * 0.1, { align: "center", colour: "#17191b", weight: 700 });
    },
  });
  drawnKey("dmz_north_warning", {
    w: 1.1,
    h: 0.78,
    pxPerM: 1200,
    roughness: 0.6,
    draw(c, w, h) {
      c.fillStyle = "#e6e2d6";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#b3201c";
      c.lineWidth = w * 0.03;
      c.strokeRect(w * 0.03, h * 0.04, w * 0.94, h * 0.92);
      text(c, "경 고", w / 2, h * 0.17, h * 0.17, { align: "center", colour: "#b3201c", weight: 800 });
      text(c, "지뢰지대", w / 2, h * 0.4, h * 0.2, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "출입을 금지한다", w / 2, h * 0.6, h * 0.13, { align: "center", colour: "#17191b", weight: 800 });
      text(c, "조선인민군", w / 2, h * 0.82, h * 0.11, { align: "center", colour: "#b3201c", weight: 800 });
    },
  });
  drawnKey("dmz_kpa_post", {
    w: 3.3,
    h: 0.52,
    pxPerM: 600,
    roughness: 0.6,
    draw(c, w, h) {
      c.fillStyle = "#b3201c";
      c.fillRect(0, 0, w, h);
      text(c, "조선인민군 경계초소", w / 2, h * 0.52, h * 0.56, { align: "center", colour: "#f6e7b0", weight: 800, max: w * 0.94 });
    },
  });
  drawnKey("dmz_rok_post", {
    w: 1.3,
    h: 0.38,
    pxPerM: 1200,
    roughness: 0.5,
    draw(c, w, h) {
      c.fillStyle = "#2f4a38";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = "#e9e9e2";
      c.lineWidth = w * 0.012;
      c.strokeRect(w * 0.02, h * 0.08, w * 0.96, h * 0.84);
      text(c, "경계초소 · GOP", w / 2, h * 0.36, h * 0.34, { align: "center", colour: "#f2f2ee", weight: 800, max: w * 0.9 });
      text(c, "민간인 통제선", w / 2, h * 0.72, h * 0.22, { align: "center", colour: "#f2f2ee", weight: 700, max: w * 0.9 });
    },
  });
}
