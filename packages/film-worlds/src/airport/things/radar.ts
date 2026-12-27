import { mulberry32 } from "film-stage/random";

import { type Draw, text } from "../signs";

type Pen = Parameters<Draw>[0];
export interface Sector {
  name: string;
  /** Centre of the picture and miles across, in nautical miles from the airport. */
  at: readonly [number, number];
  miles: number;
  seed: number;
}

export const SECTORS: readonly Sector[] = [
  { name: "HALVEN APPROACH N", at: [0, 14], miles: 62, seed: 3 },
  { name: "HALVEN DIRECTOR", at: [-6, 0], miles: 34, seed: 4 },
  { name: "HALVEN APPROACH S", at: [4, -15], miles: 62, seed: 5 },
  { name: "HALVEN RADAR W", at: [-34, 4], miles: 90, seed: 6 },
  { name: "KELSO SECTOR", at: [38, 10], miles: 110, seed: 7 },
];

const LAND = [[-90, 40], [-52, 34], [-40, 21], [-28, 23], [-18, 12], [-9, 9], [-4, 3], [5, 5], [13, -4], [28, -2], [36, -13], [58, -16], [90, -30]] as const;
const FIXES = [["KELSO", 26, 14], ["ORMAN", -22, 20], ["TIDEN", -30, -11], ["BRAEK", 9, -27], ["LOSTI", 14, 6], ["NORVI", -9, 31], ["SKARN", 44, -9], ["VANTR", 2, 48], ["GULMA", -52, 2]] as const;
const FIRMS = ["NW", "SA", "HV", "KE", "TC", "BLU"];

interface Flight { id: string; from: readonly [number, number]; way: readonly [number, number]; level: number; to: number; speed: number; kind: string }
const fleet = (() => {
  let made: Flight[] | undefined;
  return () => {
    if (made) return made;
    const random = mulberry32(41);
    made = Array.from({ length: 46 }, (_, i): Flight => {
      const inbound = i < 9;
      const [x, z] = inbound ? [8 + i * 5.2, 0.05 * Math.sin(i)] : [(random() - 0.5) * 130, (random() - 0.5) * 90];
      const heading = inbound ? Math.PI : random() * Math.PI * 2;
      const level = inbound ? 20 + i * 11 : 60 + Math.floor(random() * 30) * 10;
      const speed = inbound ? 150 + i * 14 : 230 + random() * 220;
      return { id: `${FIRMS[Math.floor(random() * FIRMS.length)]}${String(100 + Math.floor(random() * 890))}`, from: [x, z], way: [Math.cos(heading), Math.sin(heading)], level, to: inbound ? 20 : level + (random() < 0.35 ? 40 : 0), speed, kind: ["B738", "A320", "B77W", "E190", "AT76", "A359"][Math.floor(random() * 6)]! };
    });
    return made;
  };
})();

/** An approach controller's radar picture, renewed every four seconds as the antenna turns. */
export function radarPicture(c: Pen, w: number, h: number, t: number, sector: Sector) {
  const scale = h / sector.miles;
  const at = (x: number, y: number) => [w / 2 + (x - sector.at[0]) * scale, h / 2 - (y - sector.at[1]) * scale] as const;
  const u = h / 1000;
  c.fillStyle = "#050a12";
  c.fillRect(0, 0, w, h);
  c.beginPath();
  c.moveTo(...at(-90, 90));
  for (const [x, y] of LAND) c.lineTo(...at(x, y));
  c.lineTo(...at(90, 90));
  c.fillStyle = "#0b141c";
  c.fill();
  c.strokeStyle = "#2c4756";
  c.lineWidth = 1.6 * u;
  c.stroke();
  c.strokeStyle = "rgba(120,140,155,0.32)";
  c.lineWidth = 1.2 * u;
  for (let r = 10; r <= 80; r += 10) {
    c.beginPath();
    c.arc(...at(0, 0), r * scale, 0, 7);
    c.stroke();
  }
  c.setLineDash([9 * u, 8 * u]);
  c.strokeStyle = "rgba(130,160,180,0.4)";
  for (const [, x, y] of FIXES) {
    c.beginPath();
    c.moveTo(...at(0, 0));
    c.lineTo(...at(x * 2.6, y * 2.6));
    c.stroke();
  }
  c.setLineDash([]);
  c.strokeStyle = "rgba(90,150,170,0.65)";
  c.lineWidth = 2 * u;
  for (const shape of [[[-14, 9], [15, 12], [19, -7], [-12, -11]], [[19, -7], [40, -20], [52, 6], [30, 22], [15, 12]], [[-14, 9], [-38, 18], [-46, -9], [-12, -11]]] as const) {
    c.beginPath();
    for (const [x, y] of shape) c.lineTo(...at(x, y));
    c.closePath();
    c.stroke();
  }
  c.strokeStyle = "#e8edf0";
  c.lineWidth = 4 * u;
  c.beginPath();
  c.moveTo(...at(-0.9, 0));
  c.lineTo(...at(0.9, 0));
  c.stroke();
  c.lineWidth = 1.4 * u;
  c.setLineDash([14 * u, 9 * u]);
  c.beginPath();
  c.moveTo(...at(1, 0));
  c.lineTo(...at(24, 0));
  c.stroke();
  c.setLineDash([]);
  for (let i = 4; i <= 20; i += 4) {
    c.beginPath();
    c.moveTo(...at(i, -0.6));
    c.lineTo(...at(i, 0.6));
    c.stroke();
  }
  for (const [name, x, y] of FIXES) {
    const [px, py] = at(x, y);
    c.strokeStyle = "#5f7f92";
    c.beginPath();
    c.moveTo(px, py - 7 * u);
    c.lineTo(px + 7 * u, py + 5 * u);
    c.lineTo(px - 7 * u, py + 5 * u);
    c.closePath();
    c.stroke();
    text(c, name, px + 11 * u, py, 15 * u, { colour: "#6d8da0", weight: 400, font: "Consolas, monospace" });
  }
  const now = Math.floor(t / 4) * 4;
  for (const [i, f] of fleet().entries()) {
    const mine = (i + sector.seed) % 3 !== 0;
    const colour = mine ? "#6dff8b" : "#9fb4a4";
    const spot = (s: number) => at(f.from[0] + (f.way[0] * f.speed * s) / 3600, f.from[1] + (f.way[1] * f.speed * s) / 3600);
    const [x, y] = spot(now);
    if (x < -40 || y < -40 || x > w + 40 || y > h + 40) continue;
    c.fillStyle = colour;
    for (let k = 1; k < 6; k++) {
      const [tx, ty] = spot(now - k * 12);
      c.globalAlpha = 0.55 - k * 0.09;
      c.fillRect(tx - 2 * u, ty - 2 * u, 4 * u, 4 * u);
    }
    c.globalAlpha = 1;
    c.strokeStyle = colour;
    c.lineWidth = 1.8 * u;
    c.strokeRect(x - 5 * u, y - 5 * u, 10 * u, 10 * u);
    const [vx, vy] = spot(now + 60);
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(vx, vy);
    c.stroke();
    const [lx, ly] = [x + (i % 2 ? 22 : -84) * u, y + (i % 4 < 2 ? -44 : 26) * u];
    c.lineWidth = 1 * u;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(lx + (i % 2 ? 0 : 62) * u, ly + 12 * u);
    c.stroke();
    const line = (words: string, row: number, tone = colour) => text(c, words, lx, ly + row * 17 * u, 16 * u, { colour: tone, weight: 500, font: "Consolas, monospace" });
    line(f.id, 0);
    line(`${String(f.level).padStart(3, "0")}${f.to > f.level ? "↑" : f.to < f.level ? "↓" : " "}${String(f.to).padStart(3, "0")}`, 1);
    line(`${Math.round(f.speed / 10)} ${f.kind}`, 2, mine ? "#4fc46b" : "#7d9184");
  }
  c.fillStyle = "rgba(12,24,34,0.92)";
  c.fillRect(0, 0, w, 34 * u);
  const s = 14 * 3600 + 12 * 60 + now;
  text(c, `${sector.name}   ${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`, 14 * u, 18 * u, 19 * u, { colour: "#dfe8ec", font: "Consolas, monospace" });
  text(c, `QNH 1013  INFO K  RWY 27  ${sector.miles} NM`, w - 14 * u, 18 * u, 18 * u, { colour: "#f0b93a", align: "right", font: "Consolas, monospace", weight: 500 });
  for (const [i, words] of ["RR 10", "MAP", "VEL 1", "HIST 5", "FILT 000-245", "SEP 3.0", "WX OFF"].entries()) {
    c.fillStyle = i === 1 ? "#24506a" : "#13202b";
    c.fillRect((14 + i * 104) * u, h - 38 * u, 98 * u, 27 * u);
    text(c, words, (63 + i * 104) * u, h - 24 * u, 14 * u, { align: "center", colour: "#b9ccd6", weight: 500 });
  }
}

/** Flight strips in their plastic holders, drawn as one bay. */
export function stripBay(c: Pen, w: number, h: number, seed: number) {
  const random = mulberry32(seed);
  c.fillStyle = "#121416";
  c.fillRect(0, 0, w, h);
  const rows = 9;
  for (let i = 0; i < rows; i++) {
    if (random() < 0.12) continue;
    const [y, s] = [(i * h) / rows + h * 0.006, h / rows - h * 0.012];
    c.fillStyle = ["#c9772a", "#2f6ba0", "#c9772a", "#4f8f58"][Math.floor(random() * 4)]!;
    c.fillRect(w * 0.01, y, w * 0.98, s);
    c.fillStyle = "#ece7d6";
    c.fillRect(w * 0.08, y + s * 0.1, w * 0.89, s * 0.8);
    const f = fleet()[Math.floor(random() * 46)]!;
    c.strokeStyle = "#8b877a";
    c.lineWidth = Math.max(1, h * 0.0015);
    for (const x of [0.3, 0.45, 0.62, 0.8]) c.strokeRect(w * x, y + s * 0.1, 0.1, s * 0.8);
    text(c, f.id, w * 0.1, y + s * 0.5, s * 0.52, { colour: "#1b1d20", weight: 800, font: "Consolas, monospace", max: w * 0.19 });
    text(c, f.kind, w * 0.315, y + s * 0.32, s * 0.28, { colour: "#1b1d20", font: "Consolas, monospace" });
    text(c, String(f.level), w * 0.47, y + s * 0.5, s * 0.42, { colour: "#1d3f8f", font: "Consolas, monospace" });
    text(c, FIXES[Math.floor(random() * FIXES.length)]![0], w * 0.64, y + s * 0.5, s * 0.36, { colour: "#1b1d20", font: "Consolas, monospace" });
    text(c, `${10 + Math.floor(random() * 13)}${10 + Math.floor(random() * 48)}`, w * 0.82, y + s * 0.5, s * 0.42, { colour: "#1b1d20", font: "Consolas, monospace" });
    if (random() < 0.7) {
      c.strokeStyle = "#a81b1b";
      c.lineWidth = h * 0.003;
      c.beginPath();
      c.moveTo(w * 0.47, y + s * 0.7);
      c.lineTo(w * (0.56 + random() * 0.04), y + s * 0.3);
      c.stroke();
    }
  }
}

/** Touch panel of the radio and telephone system. */
export function voicePanel(c: Pen, w: number, h: number, seed: number) {
  const random = mulberry32(seed);
  c.fillStyle = "#0b0e11";
  c.fillRect(0, 0, w, h);
  const names = ["118.700", "121.500", "TWR", "GND", "KELSO", "DIR", "SUP", "MET", "FIRE", "124.350", "RADAR W", "OPS", "SAR", "MIL", "HOLD", "END"];
  for (let i = 0; i < 16; i++) {
    const [x, y] = [((i % 4) * w) / 4, (Math.floor(i / 4) * h) / 4];
    c.fillStyle = i === 0 ? "#2f8f4a" : i === 1 ? "#a3261c" : random() < 0.25 ? "#c98a1a" : "#22323e";
    c.fillRect(x + w * 0.012, y + h * 0.014, w * 0.226, h * 0.222);
    text(c, names[i]!, x + w * 0.125, y + h * 0.125, h * 0.062, { align: "center", max: w * 0.2 });
  }
}
