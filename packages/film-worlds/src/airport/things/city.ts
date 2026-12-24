import { createCanvasTexture } from "film-stage/canvas";
import { addMaterialHook } from "film-stage/material-hooks";
import { fbm, mulberry32 } from "film-stage/random";
import * as THREE from "three";

type Pen = CanvasRenderingContext2D;

/** City on a bay, seen from the air. North coast: sea at -z, land at +z; downtown just inland of the origin, the airport to the east. */
export const CITY = { size: 8192, downtown: [-250, 760], turn: 0.16, block: [118, 78], street: 15, airport: { x: 2500, z: 1250, length: 2700 } } as const;

const { size: S, downtown: [CX, CZ], turn: TURN, block: [BW, BD], street: ST, airport: AIR } = CITY;

/** Where the shore lies: land is z > coast(x). */
export const coast = (x: number) => 250 * Math.sin(x / 1500 + 0.6) + 130 * Math.sin(x / 540) + 46 * Math.sin(x / 190 + 1) - 420 * Math.exp(-(((x - 900) / 420) ** 2));

type Kind = "core" | "mid" | "homes" | "works" | "park";
interface Block {
  x: number;
  z: number;
  kind: Kind;
  seed: number;
}

/** Street grid laid over the land, each block with its use. */
function blocks(): Block[] {
  const out: Block[] = [];
  const [c, s] = [Math.cos(TURN), Math.sin(TURN)];
  for (let i = -40; i <= 40; i++)
    for (let j = -46; j <= 56; j++) {
      const [u, v] = [i * BW, j * BD];
      const [x, z] = [CX + u * c - v * s, CZ + u * s + v * c];
      if (Math.abs(x) > S / 2 - 90 || z > S / 2 - 90 || z < coast(x) + 105) continue;
      if (Math.abs(x - AIR.x) < AIR.length / 2 + 200 && Math.abs(z - AIR.z) < 620) continue;
      const seed = (i + 60) * 211 + (j + 60) * 37;
      const random = mulberry32(seed);
      const d = Math.hypot((x - CX) / 1.3, z - CZ);
      const park = fbm(x / 420 + 3, z / 420, 2, 5) > 0.7;
      const kind: Kind = d < 390 ? "core" : park ? "park" : d < 860 + random() * 360 ? "mid" : x > 1150 && z < coast(x) + 760 ? "works" : "homes";
      if (kind === "homes" && fbm(x / 900, z / 900 + 8, 3, 9) < 0.27 + Math.max(0, d - 2100) / 4200) continue;
      out.push({ x, z, kind, seed });
    }
  return out;
}

const GRASS = ["#5d6b3a", "#66733f", "#566436", "#6d7544"];

/** One tile of farmland and copses, `S / 2` metres square. It repeats, and the town's ground uses the same tile, so the two meet unseen. */
function paintFields(c: Pen, w: number) {
  const T = S / 2;
  c.save();
  c.scale(w / T, w / T);
  const random = mulberry32(3);
  c.fillStyle = "#666c45";
  c.fillRect(0, 0, T, T);
  const wrapped = (x: number, y: number, reach: number, draw: () => void) => {
    for (const ox of [-T, 0, T]) for (const oy of [-T, 0, T]) {
      if (x + ox < -reach || x + ox > T + reach || y + oy < -reach || y + oy > T + reach) continue;
      c.save();
      c.translate(x + ox, y + oy);
      draw();
      c.restore();
    }
  };
  for (let i = 0; i < 420; i++) {
    const [x, y, turn, fw, fd] = [random() * T, random() * T, TURN + (random() < 0.3 ? 0.5 : 0) + (random() - 0.5) * 0.1, 120 + random() * 260, 90 + random() * 200];
    const colour = ["#6f7348", "#7b774c", "#5c683d", "#857e55", "#525f39", "#68723f"][Math.floor(random() * 6)]!;
    const furrow = random() < 0.5;
    const hedge = random() < 0.6;
    wrapped(x, y, 480, () => {
      c.rotate(turn);
      c.fillStyle = colour;
      c.fillRect(0, 0, fw, fd);
      c.fillStyle = "rgba(40,40,20,0.12)";
      if (furrow) for (let v = 0; v < fd; v += 9) c.fillRect(0, v, fw, 3);
      c.strokeStyle = hedge ? "rgba(46,58,32,0.9)" : "rgba(160,150,118,0.6)";
      c.lineWidth = hedge ? 7 : 3.5;
      c.strokeRect(0, 0, fw, fd);
    });
  }
  for (let i = 0; i < 80; i++) {
    const [x, y, r] = [random() * T, random() * T, 40 + random() * 150];
    const blobs = Array.from({ length: 70 }, () => [random() * 6.283, Math.sqrt(random()) * r * (0.6 + random() * 0.6), 7 + random() * 13, random()] as const);
    wrapped(x, y, 400, () => {
      for (const [turn, far, size, tone] of blobs) {
        c.fillStyle = tone < 0.5 ? "#3c4928" : tone < 0.8 ? "#46542d" : "#323e22";
        c.beginPath();
        c.arc(Math.cos(turn) * far * 1.5, Math.sin(turn) * far, size, 0, 7);
        c.fill();
      }
    });
  }
  c.restore();
}

/** The ground from above, 2 m to a pixel: country, streets, yards, car parks, beach, the airport. */
function paintGround(c: Pen, w: number, list: readonly Block[]) {
  const k = w / S;
  c.save();
  c.scale(k, k);
  c.translate(S / 2, S / 2);
  const tile = new OffscreenCanvas(w / 2, w / 2);
  paintFields(tile.getContext("2d") as unknown as Pen, w / 2);
  for (const x of [-S / 2, 0]) for (const y of [-S / 2, 0]) c.drawImage(tile, x, y, S / 2, S / 2);
  // Beach, then a promenade, along the water.
  const along = (from: number, to: number, colour: string) => {
    c.fillStyle = colour;
    c.beginPath();
    for (let x = -S / 2; x <= S / 2; x += 16) c.lineTo(x, coast(x) + from);
    for (let x = S / 2; x >= -S / 2; x -= 16) c.lineTo(x, coast(x) + to);
    c.fill();
  };
  along(-60, 44, "#b9a988");
  along(-60, 10, "#a08f70");
  along(44, 52, "#a7a499");
  along(52, 70, "#4a4b4d");
  c.setLineDash([9, 9]);
  c.strokeStyle = "#a8a79f";
  c.lineWidth = 0.8;
  c.beginPath();
  for (let x = -S / 2; x <= S / 2; x += 16) c.lineTo(x, coast(x) + 61);
  c.stroke();
  c.setLineDash([]);
  const placed = (b: Block, draw: (r: () => number) => void) => {
    c.save();
    c.translate(b.x, b.z);
    c.rotate(TURN);
    draw(mulberry32(b.seed + 1));
    c.restore();
  };
  for (const b of list) placed(b, () => {
    c.fillStyle = b.kind === "homes" ? "#55565a" : "#4a4b4e";
    c.fillRect(-BW / 2 - ST / 2 + 7, -BD / 2 - ST / 2 + 7, BW + ST - 14, BD + ST - 14);
  });
  for (const b of list) placed(b, (r) => {
    const [bw, bd] = [BW - ST, BD - ST];
    c.fillStyle = "#908d84";
    c.fillRect(-bw / 2 - 2, -bd / 2 - 2, bw + 4, bd + 4);
    c.fillStyle = "rgba(215,213,200,0.6)";
    c.fillRect(-BW / 2, -BD / 2 - 0.4, bw, 0.8);
    c.fillStyle = b.kind === "homes" || b.kind === "park" ? GRASS[Math.floor(r() * 4)]! : b.kind === "works" ? "#6c6a66" : "#7b7871";
    c.fillRect(-bw / 2, -bd / 2, bw, bd);
    if (b.kind === "homes") {
      for (let i = 0; i < 7; i++) for (const s of [-1, 1]) {
        const x = -bw / 2 + ((i + 0.5) * bw) / 7;
        c.fillStyle = GRASS[Math.floor(r() * 4)]!;
        c.fillRect(x - bw / 14, s > 0 ? 0 : -bd / 2, bw / 7, bd / 2);
        c.fillStyle = "#a19d94";
        c.fillRect(x + 3, s > 0 ? bd / 2 - 9 : -bd / 2, 3, 9);
        if (r() < 0.16) {
          c.fillStyle = "#4f9db0";
          c.fillRect(x - 3, s * 5 - 2, 6, 3.6);
        }
      }
      c.fillStyle = "rgba(60,60,50,0.5)";
      c.fillRect(-bw / 2, -0.4, bw, 0.8);
    } else if (b.kind === "park") {
      c.strokeStyle = "#a9a288";
      c.lineWidth = 2.4;
      c.beginPath();
      c.moveTo(-bw / 2, -bd / 2);
      c.quadraticCurveTo(r() * 30, r() * 20, bw / 2, bd / 2);
      c.stroke();
      if (r() < 0.35) {
        c.fillStyle = "#7c8a4a";
        c.fillRect(-26, -17, 52, 34);
        c.strokeStyle = "#e0e2d2";
        c.lineWidth = 0.7;
        c.strokeRect(-24, -15, 48, 30);
      }
    } else if (r() < 0.5) {
      // A car park with its rows.
      const x = (r() - 0.5) * 30;
      c.fillStyle = "#57585a";
      c.fillRect(x - 24, -bd / 2 + 5, 48, bd - 10);
      for (let i = 0; i < 17; i++) for (const y of [-14, 0, 14]) {
        c.fillStyle = "#d8d6cc";
        c.fillRect(x - 22 + i * 2.6, y, 0.3, 5);
        if (r() < 0.75) {
          c.fillStyle = ["#d9dadb", "#2a2c30", "#8b1f1c", "#7f8588", "#28466b", "#c9c6bd"][Math.floor(r() * 6)]!;
          c.fillRect(x - 21.5 + i * 2.6, y + 0.3, 1.8, 4.3);
        }
      }
    }
  });
  // Ring road inland and its slip into town.
  const road = (points: readonly (readonly [number, number])[], width: number) => {
    const line = (colour: string, lw: number, dash: number[] = []) => {
      c.strokeStyle = colour;
      c.lineWidth = lw;
      c.setLineDash(dash);
      c.beginPath();
      c.moveTo(points[0]![0], points[0]![1]);
      for (let i = 1; i + 1 < points.length; i++) {
        const [p, q] = [points[i]!, points[i + 1]!];
        c.quadraticCurveTo(p[0], p[1], (p[0] + q[0]) / 2, (p[1] + q[1]) / 2);
      }
      c.stroke();
      c.setLineDash([]);
    };
    line("#6b7048", width + 16);
    line("#8b8982", width + 3);
    line("#56575a", width);
    line("#c9c7bb", 1.4);
    line("#56575a", 0.6);
  };
  road([[-S / 2, 2300], [-1800, 2050], [-300, 1950], [900, 2250], [2500, 2300], [S / 2, 1900]], 30);
  road([[-300, 1980], [-420, 1500], [-330, 1200], [-250, 1000]], 22);
  // The airport: one runway along the coast, taxiway, apron.
  c.save();
  c.translate(AIR.x, AIR.z);
  c.fillStyle = "#6b7343";
  c.fillRect(-AIR.length / 2 - 160, -330, AIR.length + 320, 900);
  c.fillStyle = "#77756f";
  c.fillRect(-AIR.length / 2, 50, AIR.length, 23);
  for (const x of [-AIR.length / 2 + 14, -600, 0, 700, AIR.length / 2 - 14]) c.fillRect(x - 12, -130, 24, 200);
  c.fillStyle = "#918e85";
  c.fillRect(-650, 70, 1300, 190);
  c.fillStyle = "#3f4042";
  c.fillRect(-AIR.length / 2 - 60, -152.5, AIR.length + 120, 45);
  c.fillStyle = "#e6e5de";
  for (const s of [-1, 1]) {
    for (let i = 0; i < 12; i++) if (i !== 5 && i !== 6) c.fillRect(s * (AIR.length / 2 - 40) - 15, -149 + i * 3.4, 30, 1.8);
    for (const y of [-142, -126]) c.fillRect(s * (AIR.length / 2 - 420) - 22, y, 45, 8);
  }
  for (let x = -AIR.length / 2 + 120; x < AIR.length / 2 - 120; x += 50) c.fillRect(x, -130.6, 30, 1);
  c.fillStyle = "#c9a51c";
  c.fillRect(-AIR.length / 2, 61, AIR.length, 0.7);
  c.fillStyle = "#57585b";
  c.fillRect(-300, 420, 600, 120);
  c.restore();
  // Port basins.
  for (const x of [1500, 1760, 2020]) {
    c.fillStyle = "#87847c";
    c.fillRect(x - 60, coast(x) - 130, 130, 260);
  }
  c.restore();
}

/** Lights on the ground at night: street lamps along the grid, the ring road, the airport. */
function paintNight(c: Pen, w: number, list: readonly Block[]) {
  const k = w / S;
  c.fillStyle = "#000";
  c.fillRect(0, 0, w, w);
  c.save();
  c.scale(k, k);
  c.translate(S / 2, S / 2);
  const dot = (x: number, y: number, r: number, colour: string) => {
    const g = c.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, colour);
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g;
    c.fillRect(x - r, y - r, 2 * r, 2 * r);
  };
  c.globalCompositeOperation = "lighter";
  for (const b of list) {
    c.save();
    c.translate(b.x, b.z);
    c.rotate(TURN);
    const warm = b.kind === "core" ? "rgba(255,214,160,0.9)" : "rgba(255,170,84,0.75)";
    for (let i = 0; i < 4; i++) dot(-BW / 2 + (i + 0.5) * (BW / 4), -BD / 2, 21, warm);
    for (let i = 0; i < 2; i++) dot(-BW / 2, -BD / 2 + (i + 0.7) * (BD / 2), 21, warm);
    c.restore();
  }
  for (let x = -S / 2; x < S / 2; x += 34) dot(x, coast(x) + 58, 16, "rgba(255,190,110,0.8)");
  for (let i = 0; i < 100; i++) for (const y of [-155, -105]) dot(AIR.x - AIR.length / 2 + i * 27, AIR.z + y, 5, "rgba(255,240,210,0.9)");
  for (let i = 0; i < 90; i++) dot(AIR.x - AIR.length / 2 + i * 30, AIR.z + 49, 4, "rgba(70,110,255,0.9)");
  for (let i = 0; i < 12; i++) dot(AIR.x - 600 + i * 110, AIR.z + 160, 60, "rgba(255,226,180,0.7)");
  c.restore();
}

interface Solid {
  x: number;
  z: number;
  y: number;
  w: number;
  h: number;
  d: number;
  ry: number;
  colour: string;
  /** 0 plain wall, 1 windows in rows, 2 glass front. */
  face: number;
}

const WALLS = ["#a89f8f", "#b7afa0", "#8f8a80", "#9a7f6b", "#c2bcae", "#7e8388", "#a5866f"];
const GLASS = ["#5c6f7c", "#4a5b66", "#6d8290", "#3e4a55", "#7c8d94"];

function buildings(list: readonly Block[]) {
  const solids: Solid[] = [];
  const homes: Solid[] = [];
  const trees: [number, number, number][] = [];
  const [c, s] = [Math.cos(TURN), Math.sin(TURN)];
  for (const b of list) {
    const r = mulberry32(b.seed + 2);
    const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
    const put = (u: number, v: number, y: number, w: number, h: number, d: number, colour: string, face: number, turn = 0) => ({ x: b.x + u * c - v * s, z: b.z + u * s + v * c, y, w, h, d, ry: -TURN + turn, colour, face });
    const tree = (u: number, v: number) => trees.push([b.x + u * c - v * s, b.z + u * s + v * c, 4.5 + r() * 5]);
    const [bw, bd] = [BW - ST, BD - ST];
    const near = Math.exp(-((Math.hypot(b.x - CX, b.z - CZ) / 250) ** 2));
    if (b.kind === "core") {
      const n = 1 + Math.floor(r() * 2.4);
      for (let i = 0; i < n; i++) {
        const u = n === 1 ? (r() - 0.5) * 20 : -bw / 2 + ((i + 0.5) * bw) / n;
        const [w, d] = [Math.min(bw / n - 5, 24 + r() * 22), 26 + r() * 20];
        const h = 28 + r() * 46 + near * (40 + r() ** 1.6 * 150);
        const glassy = r() < 0.55;
        const colour = pick(glassy ? GLASS : WALLS);
        solids.push(put(u, 0, 0, Math.min(w + 12, bw / n - 2), 9 + r() * 8, Math.min(d + 14, bd), pick(WALLS), 1));
        solids.push(put(u, 0, 0, w, h, d, colour, glassy ? 2 : 1));
        if (h > 90 && r() < 0.7) solids.push(put(u, 0, h, w * 0.66, h * (0.1 + r() * 0.16), d * 0.66, colour, glassy ? 2 : 1));
        solids.push(put(u + (r() - 0.5) * 8, (r() - 0.5) * 6, h, w * 0.3, 4 + r() * 3, d * 0.36, "#6f7376", 0));
        for (let q = 0; q < 3; q++) solids.push(put(u + (r() - 0.5) * w * 0.7, (r() - 0.5) * d * 0.7, h, 2.4 + r() * 3, 1.6, 2.4, "#a9abab", 0));
      }
      for (let i = 0; i < 6; i++) tree(-bw / 2 + (i / 5) * bw, bd / 2 + 1);
    } else if (b.kind === "mid") {
      for (const v of [-1, 1]) {
        let u = -bw / 2;
        while (u < bw / 2 - 10) {
          const w = Math.min(14 + r() * 24, bw / 2 - u);
          const h = 7 + r() * 11 + near * 30 + (r() < 0.08 ? 24 : 0);
          const d = 15 + r() * 9;
          if (r() < 0.84) {
            solids.push(put(u + w / 2, v * (bd / 2 - d / 2 - 1), 0, w - 0.6, h, d, pick(WALLS), 1));
            for (let q = 0; q < 2; q++) solids.push(put(u + w * (0.25 + r() * 0.5), v * (bd / 2 - d / 2 - 1) + (r() - 0.5) * 8, h, 1.8 + r() * 2.5, 1.4, 2, "#9da0a0", 0));
          }
          u += w;
        }
      }
      for (let i = 0; i < 6; i++) tree(-bw / 2 + r() * bw, (r() < 0.5 ? -1 : 1) * (bd / 2 + 1));
    } else if (b.kind === "works") {
      const [w, d] = [44 + r() * 42, 30 + r() * 26];
      solids.push(put((r() - 0.5) * (bw - w), (r() - 0.5) * (bd - d), 0, w, 8 + r() * 6, d, pick(["#b9bcbb", "#8fa0aa", "#c9c4b6", "#98604a"]), 0));
      for (let i = 0; i < 16; i++) if (r() < 0.6) solids.push(put(bw / 2 - 8 - (i % 4) * 0.1, -bd / 2 + 3 + i * 3.4, 0, 12.2, 2.6 * (1 + Math.floor(r() * 3)), 2.44, pick(["#8c3b2a", "#2f5a7a", "#b0762c", "#4f6b4a", "#a9a9a4"]), 0));
    } else if (b.kind === "homes") {
      for (let i = 0; i < 7; i++) for (const v of [-1, 1]) {
        if (r() < 0.06) continue;
        const u = -bw / 2 + ((i + 0.5) * bw) / 7;
        homes.push(put(u - 1 + r() * 2, v * (13 + r() * 3), 0, 9.5 + r() * 2.5, 3.2 + (r() < 0.45 ? 2.7 : 0), 8 + r() * 3, pick(["#c9c4b6", "#b9bfc0", "#d6d1c2", "#a99f8c", "#b0a08c", "#9fa8a0"]), r(), (r() < 0.3 ? Math.PI / 2 : 0) + (r() - 0.5) * 0.04));
        if (r() < 0.75) tree(u + (r() - 0.5) * 8, v * (2 + r() * 6));
        if (r() < 0.4) tree(u + 5, v * (bd / 2 - 3));
      }
    } else for (let i = 0; i < 26; i++) tree((r() - 0.5) * bw, (r() - 0.5) * bd);
  }
  // Woods beyond the last streets, terminal and hangars at the airport.
  const r = mulberry32(44);
  for (let i = 0; i < 9000; i++) {
    const [x, z] = [(r() - 0.5) * S, (r() - 0.5) * S];
    if (z < coast(x) + 90 || fbm(x / 300, z / 300 + 40, 3, 21) < 0.58 || (Math.abs(x - AIR.x) < AIR.length / 2 + 180 && Math.abs(z - AIR.z) < 600)) continue;
    if (Math.hypot(x - CX, z - CZ) > 1500) trees.push([x, z, 6 + r() * 7]);
  }
  const at = (x: number, z: number, w: number, h: number, d: number, colour: string, face = 0) => solids.push({ x: AIR.x + x, z: AIR.z + z, y: 0, w, h, d, ry: 0, colour, face });
  at(0, 330, 620, 17, 60, "#b9bcbd", 2);
  for (const x of [-240, -80, 80, 240]) at(x, 270, 22, 11, 100, "#c4c6c6", 2);
  for (const x of [-560, -470, 480, 580]) at(x, 330, 76, 21, 64, "#a5abad");
  at(390, 372, 12, 58, 12, "#c9c9c4");
  at(390, 372, 19, 8, 19, "#4a5b66", 2);
  return { solids, homes, trees };
}

/** Rows of windows drawn in the wall's own metres; they fade to their average before they would shimmer, and light up with `uNight`. */
function facades(material: THREE.MeshStandardMaterial, night: number) {
  addMaterialHook(material, {
    id: "airport-city",
    key: "airport-city",
    uniforms: { uNight: { value: night } },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aFace;\nvarying vec3 vCityAt; varying vec3 vCityN; varying vec2 vCityId;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
vec3 cityScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
vCityAt = position * cityScale; vCityN = normal; vCityId = vec2(aFace, fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.311));`);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
uniform float uNight; varying vec3 vCityAt; varying vec3 vCityN; varying vec2 vCityId;
float cityHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float cityBox(float x, float a, float b, float w) { return smoothstep(a - w, a + w, x) * (1.0 - smoothstep(b - w, b + w, x)); }`)
        .replace("#include <color_fragment>", `#include <color_fragment>
float cityPane = 0.0; float cityLamp = 0.0;
if (vCityId.x > 0.5 && abs(vCityN.y) < 0.5) {
  bool glassy = vCityId.x > 1.5;
  vec2 cell = glassy ? vec2(1.6, 3.6) : vec2(3.1, 3.3);
  vec2 q = vec2(abs(vCityN.x) > 0.5 ? vCityAt.z : vCityAt.x, vCityAt.y) / cell;
  vec2 wid = fwidth(q);
  vec2 f = fract(q);
  float blur = smoothstep(0.35, 1.1, max(wid.x, wid.y));
  float hole = glassy ? cityBox(f.x, 0.04, 0.96, wid.x) * cityBox(f.y, 0.2, 0.98, wid.y) : cityBox(f.x, 0.27, 0.73, wid.x) * cityBox(f.y, 0.3, 0.78, wid.y);
  vec2 storeys = floor(q / (glassy ? vec2(9.0, 2.0) : vec2(5.0, 3.0)));
  float busy = 0.15 + 2.2 * pow(cityHash(storeys + floor(vCityId.y * 53.0)), 3.0);
  cityPane = mix(hole, glassy ? 0.74 : 0.22, blur);
  float here = cityHash(floor(q) + floor(vCityId.y * 97.0));
  cityLamp = mix(hole * step(glassy ? 0.86 : 0.72, here) * (0.4 + 0.6 * cityHash(floor(q) + 7.0)), (glassy ? 0.05 : 0.035) * busy, blur);
  diffuseColor.rgb = mix(diffuseColor.rgb, glassy ? diffuseColor.rgb * 0.35 : vec3(0.035, 0.042, 0.05), cityPane);
}
if (vCityN.y > 0.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.195, 0.185), 0.75);`)
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12, cityPane);")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += uNight * cityLamp * mix(vec3(1.0, 0.72, 0.4), vec3(0.95, 0.95, 1.0), step(1.5, vCityId.x) * cityHash(vec2(vCityId.y)));");
    },
  });
}

/** Sea surface: three sizes of moving waves in the normal, foam where it meets the sand. */
function sea(material: THREE.MeshStandardMaterial, time: THREE.IUniform<number>) {
  addMaterialHook(material, {
    id: "airport-sea",
    key: "airport-sea",
    uniforms: { uSeaTime: time },
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float aShore; varying vec2 vSea; varying float vShore;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSea = position.xz; vShore = aShore;");
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
uniform float uSeaTime; varying vec2 vSea; varying float vShore;
float seaHash(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
vec3 seaNoise(vec2 x) { vec2 i = floor(x), f = fract(x); vec2 u = f*f*(3.0-2.0*f), du = 6.0*f*(1.0-f);
  float a = seaHash(i), b = seaHash(i+vec2(1,0)), c = seaHash(i+vec2(0,1)), d = seaHash(i+vec2(1,1));
  return vec3(a+(b-a)*u.x+(c-a)*u.y+(a-b-c+d)*u.x*u.y, du*(vec2(b-a,c-a)+(a-b-c+d)*u.yx)); }`)
        .replace("#include <color_fragment>", `#include <color_fragment>
float swell = seaNoise(vSea * 0.004).x;
diffuseColor.rgb *= 0.75 + 0.5 * swell;
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.13, 0.13), smoothstep(-260.0, -20.0, vShore) * 0.8);
float lap = vShore + 5.0 * sin(uSeaTime * 0.35 + vSea.x * 0.02) + 9.0 * (seaNoise(vSea * 0.06).x - 0.5);
float foam = smoothstep(-13.0, -7.0, lap) * (1.0 - smoothstep(-5.0, 0.0, lap)) + 0.5 * smoothstep(-46.0, -42.0, lap) * (1.0 - smoothstep(-41.0, -34.0, lap)) * step(0.4, seaNoise(vSea * 0.02).x);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.75), foam * 0.75);`)
        .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
{ vec2 g = vec2(0.0); vec2 p = vSea; float pix = length(fwidth(p));
  for (int o = 0; o < 4; o++) { float k = 0.018 * pow(3.1, float(o)); vec2 dir = vec2(cos(float(o) * 1.3 + 0.4), sin(float(o) * 1.3 + 0.4));
    g += seaNoise(p * k + dir * uSeaTime * (0.25 + 0.2 * float(o))).yz * 0.055 * (1.0 - smoothstep(0.25, 0.9, pix * k)); }
  normal = normalize((viewMatrix * vec4(normalize(vec3(-g.x, 1.0, -g.y)), 0.0)).xyz); }`);
    },
  });
}

function instances(geometry: THREE.BufferGeometry, material: THREE.Material, list: readonly Solid[], name: string) {
  const g = geometry.clone();
  g.setAttribute("aFace", new THREE.InstancedBufferAttribute(Float32Array.from(list, (o) => o.face), 1));
  const mesh = new THREE.InstancedMesh(g, material, list.length);
  mesh.name = name;
  const [m, q, up, colour] = [new THREE.Matrix4(), new THREE.Quaternion(), new THREE.Vector3(0, 1, 0), new THREE.Color()];
  for (const [i, o] of list.entries()) {
    mesh.setMatrixAt(i, m.compose(new THREE.Vector3(o.x, o.y, o.z), q.setFromAxisAngle(up, o.ry), new THREE.Vector3(o.w, o.h, o.d)));
    mesh.setColorAt(i, colour.set(o.colour));
  }
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

/** The whole town as one group. `night` from 0 to 1 lights windows and streets. */
export function city(night = 0) {
  const group = new THREE.Group();
  group.name = "city";
  const list = blocks();
  const { solids, homes, trees } = buildings(list);

  const paint = (draw: (c: Pen, w: number, list: readonly Block[]) => void) => createCanvasTexture(1, 1, (c, w) => draw(c as unknown as Pen, w, list), { pxPerM: 4096, maxPx: 4096, repeat: [1, 1] });
  const ground = new THREE.MeshStandardMaterial({ map: paint(paintGround), roughness: 0.93 });
  if (night) {
    ground.emissiveMap = paint(paintNight);
    ground.emissive.setScalar(night * 1.6);
  }
  const flat = new THREE.PlaneGeometry(S, S, 256, 256).rotateX(-Math.PI / 2);
  const p = flat.getAttribute("position");
  for (let i = 0; i < p.count; i++) p.setY(i, Math.min(0, (p.getZ(i) - coast(p.getX(i))) * 0.12 - 1.2));
  flat.computeVertexNormals();
  const land = new THREE.Mesh(flat, ground);
  land.receiveShadow = true;
  group.add(land, country());

  const time = { value: 0 };
  const water = new THREE.MeshStandardMaterial({ color: "#12303a", roughness: 0.16 });
  sea(water, time);
  const surface = new THREE.PlaneGeometry(60000, 32000, 1200, 160).rotateX(-Math.PI / 2);
  const sp = surface.getAttribute("position");
  const shore = new Float32Array(sp.count);
  for (let i = 0; i < sp.count; i++) {
    // Rows gather at the shore, where the foam needs them.
    const f = (sp.getZ(i) + 16000) / 32000;
    const x = Math.sign(sp.getX(i)) * (Math.abs(sp.getX(i)) / 30000) ** 2 * 30000;
    const z = coast(x) + 60 - 30000 * (1 - f) ** 3;
    sp.setXYZ(i, x, -3, z);
    shore[i] = z - coast(x);
  }
  surface.setAttribute("aShore", new THREE.BufferAttribute(shore, 1));
  surface.computeVertexNormals();
  const seaMesh = new THREE.Mesh(surface, water);
  seaMesh.frustumCulled = false;
  group.add(seaMesh);

  const wall = new THREE.MeshStandardMaterial({ roughness: 0.75 });
  facades(wall, night * 0.9);
  group.add(instances(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), wall, solids, "buildings"));
  group.add(instances(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), wall, homes.map((o) => ({ ...o, face: 1 })), "homes"));
  const prism = new THREE.BufferGeometry();
  prism.setAttribute("position", new THREE.Float32BufferAttribute([-0.55, 0, 0.58, 0.55, 0, 0.58, 0.55, 1, 0, -0.55, 0, 0.58, 0.55, 1, 0, -0.55, 1, 0, 0.55, 0, -0.58, -0.55, 0, -0.58, -0.55, 1, 0, 0.55, 0, -0.58, -0.55, 1, 0, 0.55, 1, 0, 0.5, 0, 0.58, 0.5, 0, -0.58, 0.5, 1, 0, -0.5, 0, -0.58, -0.5, 0, 0.58, -0.5, 1, 0], 3));
  prism.computeVertexNormals();
  const roofs = homes.map((o) => ({ ...o, y: o.h, h: 2.6, face: 0, colour: ["#5a5451", "#6b4a3e", "#4b4f55", "#77706a", "#7a5546"][Math.floor(o.face * 5)]! }));
  group.add(instances(prism, new THREE.MeshStandardMaterial({ roughness: 0.9 }), roofs, "roofs"));

  const crown = new THREE.IcosahedronGeometry(0.5, 1);
  const cp = crown.getAttribute("position");
  for (let i = 0; i < cp.count; i++) {
    const f = 0.8 + 0.45 * fbm(cp.getX(i) * 5 + 9, cp.getY(i) * 5 + cp.getZ(i) * 3, 2, 3);
    cp.setXYZ(i, cp.getX(i) * f, cp.getY(i) * f + 0.42, cp.getZ(i) * f);
  }
  crown.computeVertexNormals();
  group.add(instances(crown, new THREE.MeshStandardMaterial({ roughness: 1 }), trees.map(([x, z, h], i) => ({ x, z, y: 0, w: h * 0.85, h, d: h * 0.85, ry: i, colour: ["#3a4a24", "#445228", "#33421f", "#4d5a2e"][i % 4]!, face: 0 })), "trees"));
  return { group, update: (t: number) => void (time.value = t) };
}

/** Farmland and hills out to thirty kilometres behind the town and along the coast. */
function country() {
  const n = 260;
  const g = new THREE.PlaneGeometry(1, 1, n, n);
  const p = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const colour = new Float32Array(p.count * 3);
  const [tint, plain, wood] = [new THREE.Color(), new THREE.Color("#ffffff"), new THREE.Color("#7d8a6c")];
  for (let i = 0; i < p.count; i++) {
    const [u, v] = [p.getX(i) * 2, 0.5 - p.getY(i)];
    const x = Math.sign(u) * Math.abs(u) ** 1.7 * 30000;
    const z = coast(x) - 40 + v ** 1.8 * 30000;
    const inland = THREE.MathUtils.smoothstep(Math.max(z - 3600, Math.abs(x) - 4300), 0, 9000);
    const h = inland * (260 + 1500 * fbm(x / 5200 + 2, z / 5200, 5, 31) ** 1.7);
    const inTown = Math.abs(x) < S / 2 - 30 && z < S / 2 - 30;
    p.setXYZ(i, x, (inTown ? -14 : -1.5) + h, z);
    uv.setXY(i, (x * 2) / S, (-z * 2) / S);
    tint.copy(plain).lerp(wood, inland * (0.5 + 0.5 * fbm(x / 2600, z / 2600, 3, 12)));
    colour.set([tint.r, tint.g, tint.b], i * 3);
  }
  g.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  g.computeVertexNormals();
  const map = createCanvasTexture(1, 1, (c, w) => paintFields(c as unknown as Pen, w), { pxPerM: 2048, maxPx: 2048, repeat: [1, 1] });
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map, vertexColors: true, roughness: 1 }));
  mesh.frustumCulled = false;
  return mesh;
}
