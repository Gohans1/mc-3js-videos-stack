import { mulberry32 } from "film-stage/random";

import { type Draw, FONT_LATIN, FONT_KR, FONT_KR_SERIF, FONT_ZH, FONT_ZH_SERIF, frame, grime, pictogram, rivets, text, verticalText } from "./signs";

export interface Print {
  w: number;
  h: number;
  draw: (c: CanvasRenderingContext2D, w: number, h: number, pictures: HTMLImageElement[]) => void;
  pictures?: readonly string[];
  pxPerM?: number;
  roughness?: number;
  lit?: number;
  alpha?: boolean;
}

export function barcode(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number, upright = false) {
  const random = mulberry32(seed);
  c.fillStyle = "#101214";
  let at = 0;
  const length = upright ? h : w;
  while (at < length) {
    const bar = length * (0.006 + 0.012 * Math.floor(random() * 3) * 0.5);
    if (upright) c.fillRect(x, y + at, w, Math.min(bar, length - at));
    else c.fillRect(x + at, y, Math.min(bar, length - at), h);
    at += bar + length * (0.006 + 0.01 * random());
  }
}

const stripes = (a: string, b: string): Draw => (c, w, h) => {
  c.fillStyle = a;
  c.fillRect(0, 0, w, h);
  c.fillStyle = b;
  const step = h;
  for (let x = -h; x < w + h; x += step * 2) {
    c.beginPath();
    c.moveTo(x, h);
    c.lineTo(x + step, h);
    c.lineTo(x + step + h, 0);
    c.lineTo(x + h, 0);
    c.fill();
  }
};

const plate = (words: string[], background: string, colour: string, weight = 700): Draw => (c, w, h) => {
  c.fillStyle = background;
  c.fillRect(0, 0, w, h);
  for (const [i, line] of words.entries()) text(c, line, w / 2, (h * (i + 0.55)) / words.length, (h / words.length) * 0.62, { align: "center", colour, weight, max: w * 0.92 });
};

export const plates: Record<string, Print> = {};

export function plateKey(words: string | string[], w: number, h: number, background = "#f2f2ee", colour = "#15181b") {
  const lines = [words].flat();
  const key = `print_plate_${lines.join("_")}_${w}_${h}_${background}_${colour}`.replace(/[^A-Za-z0-9_.]/g, "-");
  plates[key] ??= { w, h, draw: plate(lines, background, colour) };
  return key;
}

export function drawnKey(name: string, print: Print) {
  const key = `print_drawn_${name}`;
  plates[key] ??= print;
  return key;
}

const RED = "#b3201c";
const DPRK_RED = "#c4161c";
const BLUE = "#1b4f9c";
const UN_BLUE = "#5b92e5";
const INK = "#17191b";
const PAPER = "#efede4";
const WHITE = "#f7f6f1";
const YELLOW = "#f2c21a";

const sign = (w: number, h: number, draw: Draw, opts: Omit<Print, "w" | "h" | "draw"> = {}): Print => ({ w, h, draw, pxPerM: 1000, roughness: 0.55, ...opts });

function starAt(c: CanvasRenderingContext2D, x: number, y: number, r: number, colour: string, rot = 0) {
  c.fillStyle = colour;
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 ? r * 0.4 : r;
    const a = rot - Math.PI / 2 + (i * Math.PI) / 5;
    c.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
  }
  c.closePath();
  c.fill();
}

function unEmblem(c: CanvasRenderingContext2D, cx: number, cy: number, r: number, colour = "#ffffff", bg = UN_BLUE) {
  c.save();
  // Azimuthal equidistant world map centred on the North Pole.
  c.fillStyle = colour;
  c.beginPath();
  c.arc(cx, cy, r, 0, 7);
  c.fill();
  c.save();
  c.beginPath();
  c.arc(cx, cy, r * 0.985, 0, 7);
  c.clip();
  c.strokeStyle = bg;
  c.lineWidth = r * 0.06;
  for (const k of [0.34, 0.67]) {
    c.beginPath();
    c.arc(cx, cy, r * k, 0, 7);
    c.stroke();
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    c.beginPath();
    c.moveTo(cx, cy);
    c.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    c.stroke();
  }
  c.restore();
  // Olive wreath: two branches crossing at the bottom and opening at the top.
  const R = r * 1.3;
  const sweep = Math.PI - 0.5;
  c.strokeStyle = colour;
  c.fillStyle = colour;
  c.lineCap = "round";
  for (const s of [-1, 1]) {
    c.lineWidth = r * 0.07;
    c.beginPath();
    for (let i = 0; i <= 36; i++) {
      const t = -0.06 + (i / 36) * 1.06;
      const a = Math.PI / 2 + s * t * sweep;
      const x = cx + Math.cos(a) * R;
      const y = cy + Math.sin(a) * R;
      if (i === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
    for (let i = 0; i < 9; i++) {
      const t = 0.08 + i * 0.105;
      const a = Math.PI / 2 + s * t * sweep;
      const px = cx + Math.cos(a) * R;
      const py = cy + Math.sin(a) * R;
      const tangent = a - (s * Math.PI) / 2;
      for (const side of [-1, 1]) {
        c.save();
        c.translate(px, py);
        c.rotate(tangent + side * 0.62);
        c.beginPath();
        c.ellipse(r * 0.2, 0, r * 0.2, r * 0.085, 0, 0, 7);
        c.fill();
        c.restore();
      }
    }
  }
  c.restore();
}

function trigram(c: CanvasRenderingContext2D, x: number, y: number, size: number, rot: number, broken: readonly [boolean, boolean, boolean], colour: string) {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.fillStyle = colour;
  const barH = size * 0.17;
  const gap = size * 0.13;
  for (let i = 0; i < 3; i++) {
    const yy = (i - 1) * (barH + gap);
    if (broken[i]) {
      c.fillRect(-size / 2, yy - barH / 2, size * 0.43, barH);
      c.fillRect(size * 0.07, yy - barH / 2, size * 0.43, barH);
    } else c.fillRect(-size / 2, yy - barH / 2, size, barH);
  }
  c.restore();
}

const PRINTS: Record<string, Print> = {
  print_hazard: { w: 0.8, h: 0.08, draw: stripes("#e9b90e", "#16181a"), roughness: 0.6 },
  print_redwhite: { w: 0.8, h: 0.08, draw: stripes("#eeeeea", "#b51d1d"), roughness: 0.6 },
  print_redstar: {
    w: 0.6,
    h: 0.6,
    pxPerM: 1200,
    alpha: true,
    draw(c, w, h) {
      c.clearRect(0, 0, w, h);
      pictogram.star!(c, w / 2, h / 2, w * 0.9, "#b3201c");
    },
  },

  // ── DMZ / ROK side ────────────────────────────────────────────────────────
  print_dmz_mines: sign(
    1.2,
    0.8,
    (c, w, h) => {
      c.fillStyle = "#e2b51c";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, INK, 0.022, 0.03);
      frame(c, w, h, INK, 0.05, 0.008);
      pictogram.skull!(c, w * 0.115, h * 0.2, h * 0.2, INK);
      pictogram.skull!(c, w * 0.885, h * 0.2, h * 0.2, INK);
      text(c, "지뢰지대", w / 2, h * 0.2, h * 0.21, { align: "center", colour: INK, weight: 900, font: FONT_KR, max: w * 0.62 });
      text(c, "MINES", w / 2, h * 0.42, h * 0.17, { align: "center", colour: INK, weight: 900, font: FONT_LATIN, letterSpacing: h * 0.02 });
      c.fillStyle = RED;
      c.fillRect(w * 0.08, h * 0.53, w * 0.84, h * 0.15);
      text(c, "위험 · 출입금지", w / 2, h * 0.605, h * 0.105, { align: "center", colour: "#fdf6dc", weight: 800, font: FONT_KR, max: w * 0.8 });
      text(c, "DANGER · KEEP OUT", w / 2, h * 0.77, h * 0.08, { align: "center", colour: INK, weight: 800, font: FONT_LATIN, max: w * 0.86 });
      text(c, "대한민국 육군", w / 2, h * 0.9, h * 0.062, { align: "center", colour: INK, weight: 700, font: FONT_KR });
      grime(c, w, h, 11, 0.16);
    },
    { pxPerM: 1400 },
  ),
  print_dmz_mines_red: sign(
    1.2,
    0.8,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, RED, 0.022, 0.03);
      frame(c, w, h, RED, 0.05, 0.008);
      pictogram.skull!(c, w * 0.115, h * 0.2, h * 0.2, RED);
      pictogram.skull!(c, w * 0.885, h * 0.2, h * 0.2, RED);
      text(c, "지뢰지대", w / 2, h * 0.2, h * 0.21, { align: "center", colour: RED, weight: 900, font: FONT_KR, max: w * 0.62 });
      text(c, "MINES", w / 2, h * 0.42, h * 0.17, { align: "center", colour: INK, weight: 900, font: FONT_LATIN, letterSpacing: h * 0.02 });
      text(c, "위험 · 출입금지", w / 2, h * 0.6, h * 0.12, { align: "center", colour: INK, weight: 800, font: FONT_KR, max: w * 0.86 });
      text(c, "DANGER · KEEP OUT", w / 2, h * 0.76, h * 0.085, { align: "center", colour: RED, weight: 800, font: FONT_LATIN, max: w * 0.86 });
      text(c, "대한민국 육군", w / 2, h * 0.9, h * 0.062, { align: "center", colour: INK, weight: 700, font: FONT_KR });
      grime(c, w, h, 12, 0.16);
    },
    { pxPerM: 1400 },
  ),
  print_dmz_warning: sign(
    1.0,
    0.7,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, INK, 0.025, 0.012);
      c.fillStyle = RED;
      c.fillRect(w * 0.025, h * 0.025, w * 0.95, h * 0.19);
      text(c, "출입금지", w / 2, h * 0.12, h * 0.14, { align: "center", colour: "#fff", weight: 900, font: FONT_KR });
      text(c, "AUTHORIZED PERSONNEL ONLY", w / 2, h * 0.29, h * 0.062, { align: "center", colour: INK, weight: 700, font: FONT_LATIN, max: w * 0.9 });
      text(c, "민간인 통제선", w / 2, h * 0.46, h * 0.115, { align: "center", colour: INK, weight: 900, font: FONT_KR, max: w * 0.9 });
      text(c, "CIVILIAN CONTROL LINE", w / 2, h * 0.62, h * 0.066, { align: "center", colour: INK, weight: 700, font: FONT_LATIN, max: w * 0.9 });
      c.fillStyle = RED;
      c.fillRect(w * 0.08, h * 0.71, w * 0.84, h * 0.015);
      text(c, "야간통행 금지", w / 2, h * 0.83, h * 0.1, { align: "center", colour: RED, weight: 900, font: FONT_KR, max: w * 0.9 });
      grime(c, w, h, 13, 0.16);
    },
    { pxPerM: 1400 },
  ),
  print_dmz_ccl: sign(
    1.4,
    0.9,
    (c, w, h) => {
      c.fillStyle = "#1d4f91";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.03, 0.014);
      text(c, "민간인통제선", w / 2, h * 0.19, h * 0.17, { align: "center", colour: "#fff", weight: 900, font: FONT_KR, max: w * 0.86 });
      text(c, "CIVILIAN CONTROL LINE", w / 2, h * 0.35, h * 0.075, { align: "center", colour: YELLOW, weight: 800, font: FONT_LATIN, letterSpacing: h * 0.008, max: w * 0.86 });
      c.fillStyle = "#f2f2ee";
      c.fillRect(w * 0.1, h * 0.44, w * 0.8, h * 0.012);
      text(c, "이 선을 넘으면 처벌을 받습니다", w / 2, h * 0.57, h * 0.095, { align: "center", colour: "#fff", weight: 800, font: FONT_KR, max: w * 0.88 });
      text(c, "DO NOT CROSS · TRESPASSERS WILL BE PROSECUTED", w / 2, h * 0.71, h * 0.052, { align: "center", colour: "#dbe6f5", weight: 700, font: FONT_LATIN, max: w * 0.88 });
      text(c, "대한민국 육군 · REPUBLIC OF KOREA ARMY", w / 2, h * 0.86, h * 0.055, { align: "center", colour: YELLOW, weight: 700, font: FONT_KR, max: w * 0.86 });
      grime(c, w, h, 14, 0.18);
    },
    { pxPerM: 1200 },
  ),
  print_dmz_mdl: sign(
    1.0,
    0.7,
    (c, w, h) => {
      c.fillStyle = "#e2b51c";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, INK, 0.03, 0.03);
      text(c, "MDL", w / 2, h * 0.27, h * 0.26, { align: "center", colour: INK, weight: 900, font: FONT_LATIN, letterSpacing: h * 0.03 });
      text(c, "군사분계선", w / 2, h * 0.56, h * 0.17, { align: "center", colour: INK, weight: 900, font: FONT_KR, max: w * 0.86 });
      text(c, "MILITARY DEMARCATION LINE", w / 2, h * 0.79, h * 0.062, { align: "center", colour: INK, weight: 800, font: FONT_LATIN, max: w * 0.88 });
      grime(c, w, h, 15, 0.16);
    },
    { pxPerM: 1400 },
  ),
  print_dmz_no_entry: sign(
    0.8,
    0.8,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, RED, 0.03, 0.02);
      pictogram.noEntry!(c, w / 2, h * 0.36, h * 0.52, RED);
      text(c, "출입금지", w / 2, h * 0.72, h * 0.13, { align: "center", colour: RED, weight: 900, font: FONT_KR });
      text(c, "NO ENTRY", w / 2, h * 0.87, h * 0.085, { align: "center", colour: INK, weight: 800, font: FONT_LATIN, letterSpacing: h * 0.01 });
      grime(c, w, h, 16, 0.16);
    },
    { pxPerM: 1400 },
  ),
  print_dmz_checkpoint: sign(
    1.6,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#1d4f91";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.025, 0.012);
      text(c, "검문소", w * 0.3, h * 0.42, h * 0.34, { align: "center", colour: "#fff", weight: 900, font: FONT_KR });
      text(c, "CHECKPOINT", w * 0.3, h * 0.74, h * 0.11, { align: "center", colour: YELLOW, weight: 800, font: FONT_LATIN, letterSpacing: h * 0.01 });
      c.fillStyle = RED;
      c.beginPath();
      c.roundRect(w * 0.56, h * 0.14, w * 0.4, h * 0.72, h * 0.06);
      c.fill();
      text(c, "정지", w * 0.76, h * 0.38, h * 0.26, { align: "center", colour: "#fff", weight: 900, font: FONT_KR });
      text(c, "STOP", w * 0.76, h * 0.68, h * 0.2, { align: "center", colour: "#fff", weight: 900, font: FONT_LATIN });
      grime(c, w, h, 17, 0.16);
    },
    { pxPerM: 1200 },
  ),
  print_dmz_military: sign(
    1.4,
    0.8,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, RED, 0.025, 0.022);
      pictogram.warning!(c, w * 0.11, h * 0.2, h * 0.2, RED);
      text(c, "군사보호구역", w / 2, h * 0.2, h * 0.17, { align: "center", colour: RED, weight: 900, font: FONT_KR, max: w * 0.72 });
      text(c, "MILITARY PROTECTED AREA", w / 2, h * 0.39, h * 0.075, { align: "center", colour: INK, weight: 800, font: FONT_LATIN, max: w * 0.88 });
      c.fillStyle = INK;
      c.fillRect(w * 0.08, h * 0.48, w * 0.84, h * 0.012);
      text(c, "무단출입 및 촬영 금지", w / 2, h * 0.6, h * 0.11, { align: "center", colour: INK, weight: 800, font: FONT_KR, max: w * 0.88 });
      text(c, "NO TRESPASSING · NO PHOTOGRAPHY", w / 2, h * 0.76, h * 0.065, { align: "center", colour: RED, weight: 800, font: FONT_LATIN, max: w * 0.88 });
      text(c, "위반 시 관계 법령에 따라 처벌됩니다", w / 2, h * 0.89, h * 0.055, { align: "center", colour: INK, weight: 600, font: FONT_KR, max: w * 0.88 });
      grime(c, w, h, 18, 0.17);
    },
    { pxPerM: 1200 },
  ),
  print_dmz_night: sign(
    1.0,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#141c2c";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, YELLOW, 0.035, 0.014);
      text(c, "야간통행금지", w / 2, h * 0.3, h * 0.19, { align: "center", colour: YELLOW, weight: 900, font: FONT_KR, max: w * 0.86 });
      text(c, "NO NIGHT TRAVEL", w / 2, h * 0.56, h * 0.1, { align: "center", colour: "#fff", weight: 800, font: FONT_LATIN, max: w * 0.86 });
      text(c, "22:00 – 06:00", w / 2, h * 0.78, h * 0.11, { align: "center", colour: YELLOW, weight: 800, font: FONT_LATIN });
      grime(c, w, h, 19, 0.14);
    },
    { pxPerM: 1200 },
  ),
  print_rok_army: sign(
    1.2,
    0.5,
    (c, w, h) => {
      c.fillStyle = "#2f3d2a";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#d9d6c8", 0.04, 0.012);
      pictogram.star!(c, w * 0.1, h * 0.5, h * 0.42, "#d9d6c8");
      text(c, "대한민국 육군", w * 0.56, h * 0.36, h * 0.26, { align: "center", colour: "#f2efe2", weight: 900, font: FONT_KR, max: w * 0.72 });
      text(c, "REPUBLIC OF KOREA ARMY", w * 0.56, h * 0.68, h * 0.11, { align: "center", colour: "#d9d6c8", weight: 700, font: FONT_LATIN, max: w * 0.72 });
      grime(c, w, h, 20, 0.14);
    },
    { pxPerM: 1200 },
  ),
  print_un_cmd: sign(
    1.6,
    0.6,
    (c, w, h) => {
      c.fillStyle = UN_BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#fff", 0.03, 0.012);
      unEmblem(c, w * 0.17, h * 0.5, h * 0.25);
      text(c, "UNITED NATIONS COMMAND", w * 0.64, h * 0.34, h * 0.15, { align: "center", colour: "#fff", weight: 800, font: FONT_LATIN, max: w * 0.62 });
      text(c, "유엔군사령부", w * 0.64, h * 0.62, h * 0.2, { align: "center", colour: "#fff", weight: 800, font: FONT_KR, max: w * 0.62 });
      grime(c, w, h, 21, 0.12);
    },
    { pxPerM: 1200 },
  ),

  // ── Flags ────────────────────────────────────────────────────────────────
  print_un_flag: sign(
    1.8,
    1.2,
    (c, w, h) => {
      c.fillStyle = UN_BLUE;
      c.fillRect(0, 0, w, h);
      unEmblem(c, w / 2, h / 2, h * 0.25);
      grime(c, w, h, 31, 0.05);
    },
    { pxPerM: 900, roughness: 0.75 },
  ),
  print_kpa_flag: sign(
    1.8,
    0.9,
    (c, w, h) => {
      const blue = h / 6;
      const white = h / 24;
      c.fillStyle = "#024fa2";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#ed1c27";
      c.fillRect(0, blue, w, h - blue * 2);
      c.fillStyle = "#ffffff";
      c.fillRect(0, blue, w, white);
      c.fillRect(0, h - blue - white, w, white);
      const cx = w / 3;
      const cy = h / 2;
      const r = (2 / 9) * h;
      c.fillStyle = "#ffffff";
      c.beginPath();
      c.arc(cx, cy, r, 0, 7);
      c.fill();
      starAt(c, cx, cy, r - white / 4, "#ed1c27", 0);
      grime(c, w, h, 32, 0.05);
    },
    { pxPerM: 900, roughness: 0.75 },
  ),
  print_china_flag: sign(
    1.8,
    1.2,
    (c, w, h) => {
      c.fillStyle = "#ee1c25";
      c.fillRect(0, 0, w, h);
      const bigX = w / 6;
      const bigY = h / 4;
      const bigR = h * 0.15;
      starAt(c, bigX, bigY, bigR, "#ffff00", 0);
      for (const [ux, uy] of [[10, 2], [12, 4], [12, 7], [10, 9]] as const) {
        const x = (ux / 30) * w;
        const y = (uy / 20) * h;
        starAt(c, x, y, h * 0.05, "#ffff00", Math.atan2(bigY - y, bigX - x) + Math.PI / 2);
      }
      grime(c, w, h, 33, 0.05);
    },
    { pxPerM: 900, roughness: 0.75 },
  ),
  print_rok_flag: sign(
    1.8,
    1.2,
    (c, w, h) => {
      c.fillStyle = "#f4f4f2";
      c.fillRect(0, 0, w, h);
      const cx = w / 2;
      const cy = h / 2;
      const r = h * 0.25;
      c.save();
      c.beginPath();
      c.arc(cx, cy, r, 0, 7);
      c.clip();
      c.fillStyle = "#0047a0";
      c.fillRect(cx - r, cy - r, r * 2, r * 2);
      c.fillStyle = "#cd2e3a";
      c.fillRect(cx - r, cy - r, r * 2, r);
      c.fillStyle = "#0047a0";
      c.beginPath();
      c.arc(cx + r / 2, cy, r / 2, 0, 7);
      c.fill();
      c.fillStyle = "#cd2e3a";
      c.beginPath();
      c.arc(cx - r / 2, cy, r / 2, 0, 7);
      c.fill();
      c.restore();
      const t = h * 0.24;
      const depth = t * (3 * 0.17 + 2 * 0.13);
      const d = (r + h * 0.1 + depth / 2) / Math.SQRT2;
      const dx = d;
      const dy = d;
      trigram(c, cx - dx, cy - dy, t, -Math.PI / 4, [false, false, false], "#17191b");
      trigram(c, cx + dx, cy - dy, t, Math.PI / 4, [true, false, true], "#17191b");
      trigram(c, cx - dx, cy + dy, t, Math.PI / 4, [false, true, false], "#17191b");
      trigram(c, cx + dx, cy + dy, t, -Math.PI / 4, [true, true, true], "#17191b");
      grime(c, w, h, 34, 0.05);
    },
    { pxPerM: 900, roughness: 0.75 },
  ),
  print_us_flag: sign(
    1.9,
    1.0,
    (c, w, h) => {
      const sh = h / 13;
      for (let i = 0; i < 13; i++) {
        c.fillStyle = i % 2 ? "#f4f4f2" : "#b22234";
        c.fillRect(0, i * sh, w, sh + 1);
      }
      const cw = w * 0.4;
      const ch = sh * 7;
      c.fillStyle = "#3c3b6e";
      c.fillRect(0, 0, cw, ch);
      for (let row = 0; row < 9; row++) {
        const n = row % 2 ? 5 : 6;
        for (let i = 0; i < n; i++) {
          const x = row % 2 ? (i + 1) * (cw / 6) : (i + 0.5) * (cw / 6);
          const y = (row + 0.5) * (ch / 9);
          starAt(c, x, y, sh * 0.4, "#ffffff", 0);
        }
      }
      grime(c, w, h, 35, 0.05);
    },
    { pxPerM: 900, roughness: 0.75 },
  ),

  // ── DPRK propaganda and village ──────────────────────────────────────────
  print_propaganda: sign(
    6,
    0.9,
    (c, w, h) => {
      c.fillStyle = DPRK_RED;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f3e6c4", 0.012, 0.03);
      text(c, "위대한 수령 김일성동지 만세", w / 2, h * 0.5, h * 0.44, { align: "center", colour: "#f8f2e2", weight: 900, font: FONT_KR, max: w * 0.92 });
      grime(c, w, h, 41, 0.14);
    },
    { pxPerM: 400 },
  ),
  print_propaganda2: sign(
    5,
    0.8,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      c.fillStyle = DPRK_RED;
      c.fillRect(0, 0, w, h * 0.12);
      c.fillRect(0, h * 0.88, w, h * 0.12);
      text(c, "하나의 조선 · 자력갱생", w / 2, h * 0.5, h * 0.36, { align: "center", colour: DPRK_RED, weight: 900, font: FONT_KR, max: w * 0.92 });
      grime(c, w, h, 42, 0.14);
    },
    { pxPerM: 450 },
  ),
  print_propaganda3: sign(
    6,
    0.9,
    (c, w, h) => {
      c.fillStyle = DPRK_RED;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f3e6c4", 0.012, 0.03);
      text(c, "자력갱생의 기치를 높이 들고", w / 2, h * 0.3, h * 0.32, { align: "center", colour: "#f8f2e2", weight: 900, font: FONT_KR, max: w * 0.94 });
      text(c, "사회주의 강국을 건설하자!", w / 2, h * 0.7, h * 0.32, { align: "center", colour: "#f8f2e2", weight: 900, font: FONT_KR, max: w * 0.94 });
      grime(c, w, h, 43, 0.14);
    },
    { pxPerM: 400 },
  ),
  print_propaganda4: sign(
    5,
    0.8,
    (c, w, h) => {
      c.fillStyle = DPRK_RED;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f3e6c4", 0.014, 0.03);
      text(c, "위대한 김정은동지 만세", w / 2, h * 0.5, h * 0.4, { align: "center", colour: "#f8f2e2", weight: 900, font: FONT_KR, max: w * 0.92 });
      grime(c, w, h, 44, 0.14);
    },
    { pxPerM: 450 },
  ),
  print_propaganda5: sign(
    4,
    0.7,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, DPRK_RED, 0.03, 0.02);
      text(c, "국경을 굳게 지키자", w / 2, h * 0.5, h * 0.42, { align: "center", colour: DPRK_RED, weight: 900, font: FONT_KR, max: w * 0.9 });
      grime(c, w, h, 45, 0.15);
    },
    { pxPerM: 500 },
  ),
  print_dprk_sign: sign(
    2.4,
    0.7,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      c.fillStyle = DPRK_RED;
      c.fillRect(0, 0, w, h * 0.13);
      c.fillRect(0, h * 0.87, w, h * 0.13);
      text(c, "조선민주주의인민공화국", w / 2, h * 0.34, h * 0.19, { align: "center", colour: INK, weight: 800, font: FONT_KR, max: w * 0.9 });
      text(c, "국경경비대 초소", w / 2, h * 0.63, h * 0.26, { align: "center", colour: DPRK_RED, weight: 900, font: FONT_KR, max: w * 0.9 });
      grime(c, w, h, 46, 0.16);
    },
    { pxPerM: 900 },
  ),
  print_dprk_village: sign(
    2.6,
    0.7,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, INK, 0.025, 0.012);
      pictogram.star!(c, w * 0.075, h * 0.5, h * 0.42, DPRK_RED);
      text(c, "남양로동자구", w * 0.54, h * 0.38, h * 0.3, { align: "center", colour: INK, weight: 900, font: FONT_KR, max: w * 0.78 });
      text(c, "함경북도 온성군", w * 0.54, h * 0.69, h * 0.13, { align: "center", colour: DPRK_RED, weight: 800, font: FONT_KR, max: w * 0.78 });
      grime(c, w, h, 47, 0.16);
    },
    { pxPerM: 900 },
  ),
  print_dprk_village2: sign(
    2.4,
    0.7,
    (c, w, h) => {
      c.fillStyle = "#e9e4d2";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#2f5d3a";
      c.fillRect(0, 0, w, h * 0.12);
      c.fillRect(0, h * 0.88, w, h * 0.12);
      text(c, "남양협동농장", w / 2, h * 0.5, h * 0.36, { align: "center", colour: DPRK_RED, weight: 900, font: FONT_KR, max: w * 0.88 });
      grime(c, w, h, 48, 0.16);
    },
    { pxPerM: 900 },
  ),
  print_dprk_sinuiju: sign(
    3.0,
    0.8,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#1d4f91", 0.025, 0.016);
      text(c, "신의주시", w / 2, h * 0.4, h * 0.38, { align: "center", colour: DPRK_RED, weight: 900, font: FONT_KR, max: w * 0.86 });
      text(c, "평안북도", w / 2, h * 0.74, h * 0.15, { align: "center", colour: INK, weight: 800, font: FONT_KR, max: w * 0.86 });
      grime(c, w, h, 49, 0.16);
    },
    { pxPerM: 800 },
  ),
  print_dprk_sinuiju_station: sign(
    3.2,
    0.8,
    (c, w, h) => {
      c.fillStyle = "#1d4f91";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.03, 0.014);
      text(c, "신의주청년역", w / 2, h * 0.5, h * 0.4, { align: "center", colour: "#fff", weight: 900, font: FONT_KR, max: w * 0.88 });
      grime(c, w, h, 50, 0.16);
    },
    { pxPerM: 800 },
  ),
  print_dprk_shop: sign(
    2.0,
    0.6,
    (c, w, h) => {
      c.fillStyle = DPRK_RED;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f3e6c4", 0.04, 0.014);
      text(c, "인민상점", w / 2, h * 0.5, h * 0.44, { align: "center", colour: "#f8f2e2", weight: 900, font: FONT_KR, max: w * 0.84 });
      grime(c, w, h, 51, 0.16);
    },
    { pxPerM: 900 },
  ),

  // ── JSA / Panmunjom ──────────────────────────────────────────────────────
  print_jsa_plaque: sign(
    1.6,
    0.5,
    (c, w, h) => {
      c.fillStyle = "#2a2823";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#c9a54a", 0.04, 0.016);
      rivets(c, w, h, 0.07, "rgba(201,165,74,0.8)");
      text(c, "판문점", w / 2, h * 0.38, h * 0.32, { align: "center", colour: "#d8b65c", weight: 900, font: FONT_KR_SERIF, max: w * 0.8 });
      text(c, "PANMUNJOM · JOINT SECURITY AREA", w / 2, h * 0.72, h * 0.1, { align: "center", colour: "#d8b65c", weight: 700, font: FONT_LATIN, letterSpacing: h * 0.01, max: w * 0.84 });
      grime(c, w, h, 61, 0.12);
    },
    { pxPerM: 1400, roughness: 0.35 },
  ),
  print_jsa_freedom: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#e8e6df";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#2b3a52", 0.035, 0.01);
      text(c, "자유의 집", w / 2, h * 0.4, h * 0.36, { align: "center", colour: "#1d2b44", weight: 900, font: FONT_KR, max: w * 0.86 });
      text(c, "FREEDOM HOUSE", w / 2, h * 0.75, h * 0.13, { align: "center", colour: "#1d2b44", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.02, max: w * 0.86 });
      grime(c, w, h, 62, 0.12);
    },
    { pxPerM: 1000 },
  ),
  print_jsa_panmungak: sign(
    2.4,
    0.7,
    (c, w, h) => {
      c.fillStyle = "#ece7d8";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#8f1d18", 0.035, 0.014);
      text(c, "판문각", w / 2, h * 0.38, h * 0.34, { align: "center", colour: DPRK_RED, weight: 900, font: FONT_KR, max: w * 0.8 });
      text(c, "板門閣", w / 2, h * 0.68, h * 0.17, { align: "center", colour: INK, weight: 700, font: FONT_ZH_SERIF, letterSpacing: h * 0.06 });
      text(c, "PANMUNGAK", w / 2, h * 0.87, h * 0.075, { align: "center", colour: INK, weight: 700, font: FONT_LATIN, letterSpacing: h * 0.02 });
      grime(c, w, h, 63, 0.13);
    },
    { pxPerM: 1000 },
  ),
  print_jsa_tongilgak: sign(
    2.0,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#ece7d8";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#8f1d18", 0.04, 0.014);
      text(c, "통일각", w / 2, h * 0.36, h * 0.34, { align: "center", colour: DPRK_RED, weight: 900, font: FONT_KR, max: w * 0.8 });
      text(c, "統一閣", w / 2, h * 0.66, h * 0.15, { align: "center", colour: INK, weight: 700, font: FONT_ZH_SERIF, letterSpacing: h * 0.06 });
      text(c, "TONGILGAK", w / 2, h * 0.85, h * 0.085, { align: "center", colour: INK, weight: 700, font: FONT_LATIN, letterSpacing: h * 0.025 });
      grime(c, w, h, 64, 0.13);
    },
    { pxPerM: 1000 },
  ),
  print_jsa_peace: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#e8e6df";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#2b3a52", 0.035, 0.01);
      text(c, "평화의 집", w / 2, h * 0.4, h * 0.36, { align: "center", colour: "#1d2b44", weight: 900, font: FONT_KR, max: w * 0.86 });
      text(c, "PEACE HOUSE", w / 2, h * 0.75, h * 0.13, { align: "center", colour: "#1d2b44", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.02, max: w * 0.86 });
      grime(c, w, h, 65, 0.12);
    },
    { pxPerM: 1000 },
  ),
  print_jsa_hut_t1: sign(
    0.8,
    0.5,
    (c, w, h) => {
      c.fillStyle = UN_BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#fff", 0.04, 0.016);
      text(c, "T1", w / 2, h * 0.34, h * 0.36, { align: "center", colour: "#fff", weight: 900, font: FONT_LATIN });
      text(c, "NNSC · 중립국감독위원회", w / 2, h * 0.64, h * 0.1, { align: "center", colour: "#fff", weight: 800, font: FONT_KR, max: w * 0.86 });
      text(c, "UNITED NATIONS COMMAND", w / 2, h * 0.82, h * 0.075, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, max: w * 0.86 });
      grime(c, w, h, 66, 0.12);
    },
    { pxPerM: 1400 },
  ),
  print_jsa_hut_t2: sign(
    1.8,
    0.6,
    (c, w, h) => {
      c.fillStyle = UN_BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#fff", 0.03, 0.014);
      text(c, "T2", w * 0.13, h * 0.5, h * 0.34, { align: "center", colour: "#fff", weight: 900, font: FONT_LATIN });
      c.fillStyle = "#fff";
      c.fillRect(w * 0.24, h * 0.14, w * 0.008, h * 0.72);
      text(c, "군사정전위원회 회의실", w * 0.62, h * 0.34, h * 0.17, { align: "center", colour: "#fff", weight: 800, font: FONT_KR, max: w * 0.7 });
      text(c, "MILITARY ARMISTICE COMMISSION", w * 0.62, h * 0.58, h * 0.085, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, max: w * 0.7 });
      text(c, "CONFERENCE ROOM", w * 0.62, h * 0.74, h * 0.085, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, max: w * 0.7 });
      grime(c, w, h, 67, 0.12);
    },
    { pxPerM: 1200 },
  ),
  print_jsa_hut_t3: sign(
    0.8,
    0.5,
    (c, w, h) => {
      c.fillStyle = UN_BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#fff", 0.04, 0.016);
      text(c, "T3", w / 2, h * 0.34, h * 0.36, { align: "center", colour: "#fff", weight: 900, font: FONT_LATIN });
      text(c, "UNCMAC · 유엔군사령부", w / 2, h * 0.64, h * 0.1, { align: "center", colour: "#fff", weight: 800, font: FONT_KR, max: w * 0.86 });
      text(c, "UNITED NATIONS COMMAND", w / 2, h * 0.82, h * 0.075, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, max: w * 0.86 });
      grime(c, w, h, 68, 0.12);
    },
    { pxPerM: 1400 },
  ),
  print_jsa_hut_sign: sign(
    2.0,
    0.44,
    (c, w, h) => {
      c.fillStyle = UN_BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f4f4", 0.012, 0.03);
      unEmblem(c, w * 0.1, h * 0.5, h * 0.25, "#ffffff", UN_BLUE);
      text(c, "판문점", w * 0.57, h * 0.36, h * 0.38, { align: "center", colour: "#ffffff", weight: 900, font: FONT_KR, letterSpacing: h * 0.04, max: w * 0.68 });
      text(c, "PANMUNJOM · UNITED NATIONS COMMAND", w * 0.57, h * 0.74, h * 0.15, { align: "center", colour: "#dfe8f2", weight: 700, font: FONT_LATIN, letterSpacing: h * 0.012, max: w * 0.68 });
      grime(c, w, h, 72, 0.12);
    },
    { pxPerM: 1200 },
  ),
  print_jsa_unc: sign(
    1.8,
    0.6,
    (c, w, h) => {
      c.fillStyle = UN_BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#fff", 0.03, 0.014);
      unEmblem(c, w * 0.15, h * 0.5, h * 0.25);
      text(c, "UNITED NATIONS COMMAND", w * 0.61, h * 0.26, h * 0.13, { align: "center", colour: "#fff", weight: 800, font: FONT_LATIN, max: w * 0.66 });
      text(c, "SECURITY BATTALION · JSA", w * 0.61, h * 0.48, h * 0.115, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, max: w * 0.66 });
      text(c, "유엔군사령부 경비대대", w * 0.61, h * 0.74, h * 0.15, { align: "center", colour: "#fff", weight: 800, font: FONT_KR, max: w * 0.66 });
      grime(c, w, h, 69, 0.12);
    },
    { pxPerM: 1200 },
  ),
  print_jsa_mdl: sign(
    1.0,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#e2b51c";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, INK, 0.035, 0.03);
      text(c, "MDL", w / 2, h * 0.3, h * 0.3, { align: "center", colour: INK, weight: 900, font: FONT_LATIN, letterSpacing: h * 0.03 });
      text(c, "군사분계선", w / 2, h * 0.62, h * 0.19, { align: "center", colour: INK, weight: 900, font: FONT_KR, max: w * 0.86 });
      text(c, "MILITARY DEMARCATION LINE", w / 2, h * 0.84, h * 0.062, { align: "center", colour: INK, weight: 800, font: FONT_LATIN, max: w * 0.88 });
      grime(c, w, h, 70, 0.16);
    },
    { pxPerM: 1400 },
  ),
  print_jsa_slogan: sign(
    6,
    0.9,
    (c, w, h) => {
      c.fillStyle = DPRK_RED;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f3e6c4", 0.012, 0.03);
      text(c, "위대한 수령 김일성동지와 위대한 령도자", w / 2, h * 0.3, h * 0.27, { align: "center", colour: "#f8f2e2", weight: 900, font: FONT_KR, max: w * 0.94 });
      text(c, "김정일동지의 혁명사상 만세!", w / 2, h * 0.7, h * 0.27, { align: "center", colour: "#f8f2e2", weight: 900, font: FONT_KR, max: w * 0.94 });
      grime(c, w, h, 71, 0.14);
    },
    { pxPerM: 400 },
  ),

  // ── China: border control, roads, Dandong, Tumen ─────────────────────────
  print_china_border: sign(
    2.2,
    0.7,
    (c, w, h) => {
      c.fillStyle = BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.022, 0.014);
      text(c, "中华人民共和国", w / 2, h * 0.2, h * 0.15, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, letterSpacing: h * 0.02, max: w * 0.9 });
      text(c, "边防检查", w / 2, h * 0.5, h * 0.3, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.04, max: w * 0.9 });
      text(c, "BORDER CHECKPOINT", w / 2, h * 0.79, h * 0.1, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, letterSpacing: h * 0.02, max: w * 0.9 });
      grime(c, w, h, 81, 0.16);
    },
    { pxPerM: 1000 },
  ),
  print_china_customs: sign(
    2.4,
    0.7,
    (c, w, h) => {
      c.fillStyle = "#123f7a";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.022, 0.014);
      // Stylised customs emblem: winged staff crossed with a key.
      const ex = w * 0.11;
      const ey = h * 0.5;
      const es = h * 0.5;
      c.strokeStyle = "#f2f2ee";
      c.fillStyle = "#f2f2ee";
      c.lineWidth = es * 0.07;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(ex, ey - es * 0.5);
      c.lineTo(ex, ey + es * 0.5);
      c.stroke();
      for (const s of [-1, 1]) {
        c.beginPath();
        c.moveTo(ex, ey - es * 0.18);
        c.quadraticCurveTo(ex + s * es * 0.34, ey - es * 0.42, ex + s * es * 0.5, ey - es * 0.16);
        c.stroke();
        c.beginPath();
        c.arc(ex + s * es * 0.14, ey + es * 0.12, es * 0.13, 0, 7);
        c.stroke();
      }
      c.beginPath();
      c.arc(ex, ey - es * 0.36, es * 0.1, 0, 7);
      c.stroke();
      text(c, "中国海关", w * 0.57, h * 0.36, h * 0.3, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.04, max: w * 0.68 });
      text(c, "CHINA CUSTOMS", w * 0.57, h * 0.64, h * 0.13, { align: "center", colour: "#fff", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.025, max: w * 0.68 });
      text(c, "海关监管区 · CUSTOMS CONTROLLED AREA", w * 0.57, h * 0.84, h * 0.075, { align: "center", colour: "#f4d21e", weight: 700, font: FONT_ZH, max: w * 0.68 });
      grime(c, w, h, 82, 0.16);
    },
    { pxPerM: 1000 },
  ),
  print_china_immigration: sign(
    2.4,
    0.7,
    (c, w, h) => {
      c.fillStyle = "#1a5fb4";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.022, 0.014);
      const ex = w * 0.11;
      const ey = h * 0.5;
      const es = h * 0.46;
      c.strokeStyle = "#f2f2ee";
      c.lineWidth = es * 0.09;
      c.lineCap = "round";
      c.beginPath();
      c.arc(ex, ey, es * 0.42, Math.PI * 0.15, Math.PI * 1.85);
      c.stroke();
      c.beginPath();
      c.moveTo(ex - es * 0.3, ey + es * 0.02);
      c.lineTo(ex + es * 0.3, ey + es * 0.02);
      c.moveTo(ex + es * 0.08, ey - es * 0.2);
      c.lineTo(ex + es * 0.3, ey + es * 0.02);
      c.lineTo(ex + es * 0.08, ey + es * 0.24);
      c.stroke();
      text(c, "中国边检", w * 0.57, h * 0.36, h * 0.3, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.04, max: w * 0.68 });
      text(c, "CHINA IMMIGRATION INSPECTION", w * 0.57, h * 0.64, h * 0.105, { align: "center", colour: "#fff", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.012, max: w * 0.68 });
      text(c, "中国移民管理 · 依法履行职责", w * 0.57, h * 0.84, h * 0.075, { align: "center", colour: "#f4d21e", weight: 700, font: FONT_ZH, max: w * 0.68 });
      grime(c, w, h, 83, 0.16);
    },
    { pxPerM: 1000 },
  ),
  print_china_warning: sign(
    1.8,
    0.9,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, RED, 0.025, 0.014);
      c.fillStyle = "#c81e1e";
      c.fillRect(w * 0.025, h * 0.025, w * 0.95, h * 0.2);
      text(c, "警告", w * 0.2, h * 0.125, h * 0.15, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.03 });
      text(c, "WARNING", w * 0.62, h * 0.125, h * 0.11, { align: "center", colour: "#fff", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.03 });
      text(c, "禁止非法越境", w / 2, h * 0.4, h * 0.19, { align: "center", colour: INK, weight: 900, font: FONT_ZH, letterSpacing: h * 0.02, max: w * 0.88 });
      text(c, "严禁拍照 · 严禁越界", w / 2, h * 0.6, h * 0.115, { align: "center", colour: INK, weight: 800, font: FONT_ZH, max: w * 0.88 });
      c.fillStyle = "#c81e1e";
      c.fillRect(w * 0.08, h * 0.69, w * 0.84, h * 0.012);
      text(c, "NO CROSSING · NO PHOTOGRAPHY", w / 2, h * 0.79, h * 0.07, { align: "center", colour: "#c81e1e", weight: 800, font: FONT_LATIN, max: w * 0.88 });
      text(c, "中华人民共和国边防", w / 2, h * 0.9, h * 0.062, { align: "center", colour: INK, weight: 700, font: FONT_ZH, max: w * 0.88 });
      grime(c, w, h, 84, 0.17);
    },
    { pxPerM: 1200 },
  ),
  print_china_warning2: sign(
    1.6,
    0.9,
    (c, w, h) => {
      c.fillStyle = "#c81e1e";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#fff", 0.03, 0.016);
      text(c, "边境禁区", w / 2, h * 0.27, h * 0.22, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.04, max: w * 0.86 });
      text(c, "禁止入内", w / 2, h * 0.53, h * 0.2, { align: "center", colour: "#ffe14d", weight: 900, font: FONT_ZH, letterSpacing: h * 0.04, max: w * 0.86 });
      text(c, "RESTRICTED BORDER AREA", w / 2, h * 0.74, h * 0.075, { align: "center", colour: "#fff", weight: 800, font: FONT_LATIN, max: w * 0.86 });
      text(c, "NO ENTRY", w / 2, h * 0.86, h * 0.085, { align: "center", colour: "#fff", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.03 });
      grime(c, w, h, 85, 0.17);
    },
    { pxPerM: 1200 },
  ),
  print_china_no_photo: sign(
    1.0,
    0.8,
    (c, w, h) => {
      c.fillStyle = PAPER;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, RED, 0.03, 0.018);
      pictogram.camera!(c, w / 2, h * 0.34, h * 0.42, INK);
      pictogram.no!(c, w / 2, h * 0.34, h * 0.56, RED);
      text(c, "禁止拍照", w / 2, h * 0.68, h * 0.15, { align: "center", colour: RED, weight: 900, font: FONT_ZH, letterSpacing: h * 0.02 });
      text(c, "NO PHOTOGRAPHY", w / 2, h * 0.86, h * 0.075, { align: "center", colour: INK, weight: 800, font: FONT_LATIN, max: w * 0.86 });
      grime(c, w, h, 86, 0.16);
    },
    { pxPerM: 1400 },
  ),
  print_china_banner: sign(
    6,
    0.8,
    (c, w, h) => {
      c.fillStyle = "#c81e1e";
      c.fillRect(0, 0, w, h);
      text(c, "严厉打击偷越国（边）境违法犯罪行为", w / 2, h * 0.42, h * 0.36, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, max: w * 0.94 });
      text(c, "守土有责 · 守土负责 · 守土尽责", w / 2, h * 0.78, h * 0.15, { align: "center", colour: "#ffe14d", weight: 800, font: FONT_ZH, letterSpacing: h * 0.03, max: w * 0.9 });
      grime(c, w, h, 87, 0.14);
    },
    { pxPerM: 400 },
  ),
  print_china_banner2: sign(
    5,
    0.7,
    (c, w, h) => {
      c.fillStyle = "#c81e1e";
      c.fillRect(0, 0, w, h);
      text(c, "维护边境稳定 共建和谐家园", w / 2, h * 0.5, h * 0.4, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, max: w * 0.92 });
      grime(c, w, h, 88, 0.14);
    },
    { pxPerM: 450 },
  ),
  print_china_police: sign(
    1.6,
    0.5,
    (c, w, h) => {
      c.fillStyle = "#1a4f9c";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#fff", 0.035, 0.014);
      text(c, "公安", w * 0.24, h * 0.42, h * 0.36, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.03 });
      text(c, "POLICE", w * 0.24, h * 0.76, h * 0.12, { align: "center", colour: "#ffe14d", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.02 });
      c.fillStyle = "#fff";
      c.fillRect(w * 0.43, h * 0.14, w * 0.008, h * 0.72);
      text(c, "边境派出所", w * 0.7, h * 0.4, h * 0.22, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, max: w * 0.5 });
      text(c, "BORDER POLICE STATION", w * 0.7, h * 0.7, h * 0.085, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, max: w * 0.5 });
      grime(c, w, h, 89, 0.16);
    },
    { pxPerM: 1200 },
  ),
  print_dandong_sign: sign(
    3.2,
    0.8,
    (c, w, h) => {
      c.fillStyle = BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.022, 0.012);
      text(c, "丹东 · 鸭绿江断桥", w * 0.5, h * 0.34, h * 0.3, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.02, max: w * 0.9 });
      text(c, "DANDONG · YALU RIVER BROKEN BRIDGE", w * 0.5, h * 0.64, h * 0.115, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, letterSpacing: h * 0.008, max: w * 0.9 });
      text(c, "国家AAAA级旅游景区 · 全国重点文物保护单位", w * 0.5, h * 0.83, h * 0.08, { align: "center", colour: "#ffe14d", weight: 700, font: FONT_ZH, max: w * 0.9 });
      grime(c, w, h, 90, 0.16);
    },
    { pxPerM: 800 },
  ),
  print_yalu_scenic: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#2d6b3f";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.03, 0.012);
      text(c, "鸭绿江风景名胜区", w / 2, h * 0.36, h * 0.3, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.02, max: w * 0.88 });
      text(c, "YALU RIVER SCENIC AREA", w / 2, h * 0.66, h * 0.12, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, letterSpacing: h * 0.012, max: w * 0.88 });
      text(c, "国家重点风景名胜区", w / 2, h * 0.85, h * 0.08, { align: "center", colour: "#ffe14d", weight: 700, font: FONT_ZH, max: w * 0.88 });
      grime(c, w, h, 91, 0.16);
    },
    { pxPerM: 900 },
  ),
  print_yalu_ticket: sign(
    2.0,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#7a1b16";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#e8c56a", 0.035, 0.014);
      text(c, "鸭绿江断桥 售票处", w / 2, h * 0.36, h * 0.26, { align: "center", colour: "#f6e7b0", weight: 900, font: FONT_ZH, letterSpacing: h * 0.015, max: w * 0.88 });
      text(c, "TICKETS · 门票 ¥30", w / 2, h * 0.66, h * 0.15, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, letterSpacing: h * 0.02, max: w * 0.88 });
      text(c, "开放时间 08:00 – 17:00", w / 2, h * 0.85, h * 0.085, { align: "center", colour: "#e8c56a", weight: 700, font: FONT_ZH, max: w * 0.88 });
      grime(c, w, h, 92, 0.15);
    },
    { pxPerM: 1000 },
  ),
  print_yalu_broken_bridge: sign(
    2.0,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#5e1613";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#d8b65c", 0.035, 0.016);
      rivets(c, w, h, 0.06, "rgba(216,182,92,0.8)");
      text(c, "鸭绿江断桥", w / 2, h * 0.4, h * 0.34, { align: "center", colour: "#e2c06a", weight: 700, font: FONT_ZH_SERIF, letterSpacing: h * 0.05, max: w * 0.82 });
      text(c, "YALU RIVER BROKEN BRIDGE", w / 2, h * 0.74, h * 0.1, { align: "center", colour: "#e2c06a", weight: 700, font: FONT_LATIN, letterSpacing: h * 0.015, max: w * 0.84 });
      grime(c, w, h, 93, 0.12);
    },
    { pxPerM: 1000, roughness: 0.4 },
  ),
  print_hushan: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#3d4a33";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#e8dcc0", 0.03, 0.014);
      text(c, "虎山长城", w / 2, h * 0.37, h * 0.32, { align: "center", colour: "#f2e8cc", weight: 900, font: FONT_ZH, letterSpacing: h * 0.04, max: w * 0.86 });
      text(c, "HUSHAN GREAT WALL", w / 2, h * 0.68, h * 0.13, { align: "center", colour: "#e8dcc0", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.02, max: w * 0.86 });
      text(c, "明长城东端起点", w / 2, h * 0.86, h * 0.08, { align: "center", colour: "#e8dcc0", weight: 600, font: FONT_ZH, max: w * 0.86 });
      grime(c, w, h, 94, 0.16);
    },
    { pxPerM: 900 },
  ),
  print_yibukua: sign(
    1.6,
    0.7,
    (c, w, h) => {
      c.fillStyle = "#cfc7b4";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#8f8672", 0.035, 0.016);
      text(c, "一步跨", w / 2, h * 0.4, h * 0.36, { align: "center", colour: "#a8231d", weight: 900, font: FONT_ZH, letterSpacing: h * 0.06, max: w * 0.8 });
      text(c, "ONE STEP ACROSS", w / 2, h * 0.74, h * 0.12, { align: "center", colour: "#3a352c", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.02, max: w * 0.84 });
      grime(c, w, h, 95, 0.2);
    },
    { pxPerM: 1200, roughness: 0.8 },
  ),
  print_friendship_bridge: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.03, 0.014);
      text(c, "中朝友谊桥", w / 2, h * 0.37, h * 0.32, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.04, max: w * 0.86 });
      text(c, "CHINA-DPRK FRIENDSHIP BRIDGE", w / 2, h * 0.7, h * 0.115, { align: "center", colour: "#fff", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.012, max: w * 0.86 });
      grime(c, w, h, 96, 0.16);
    },
    { pxPerM: 900 },
  ),
  print_dandong_station: sign(
    3.0,
    0.8,
    (c, w, h) => {
      c.fillStyle = "#f2f0e8";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#1d4f91", 0.03, 0.014);
      text(c, "丹东站", w / 2, h * 0.4, h * 0.36, { align: "center", colour: "#c81e1e", weight: 900, font: FONT_ZH, letterSpacing: h * 0.08, max: w * 0.8 });
      text(c, "DANDONG RAILWAY STATION", w / 2, h * 0.74, h * 0.11, { align: "center", colour: INK, weight: 800, font: FONT_LATIN, letterSpacing: h * 0.02, max: w * 0.86 });
      grime(c, w, h, 97, 0.15);
    },
    { pxPerM: 800 },
  ),
  print_dandong_city: sign(
    3.0,
    0.8,
    (c, w, h) => {
      c.fillStyle = "#1d6b4a";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.025, 0.012);
      text(c, "丹东", w * 0.2, h * 0.42, h * 0.42, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.04 });
      text(c, "DANDONG", w * 0.2, h * 0.78, h * 0.12, { align: "center", colour: "#ffe14d", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.03 });
      c.fillStyle = "#fff";
      c.fillRect(w * 0.36, h * 0.14, w * 0.008, h * 0.72);
      text(c, "中国最大最美的边境城市", w * 0.67, h * 0.38, h * 0.17, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, max: w * 0.58 });
      text(c, "CHINA'S LARGEST AND MOST BEAUTIFUL BORDER CITY", w * 0.67, h * 0.64, h * 0.068, { align: "center", colour: "#d8ecdf", weight: 700, font: FONT_LATIN, max: w * 0.58 });
      text(c, "欢迎您 · WELCOME", w * 0.67, h * 0.82, h * 0.1, { align: "center", colour: "#ffe14d", weight: 800, font: FONT_ZH, max: w * 0.58 });
      grime(c, w, h, 98, 0.16);
    },
    { pxPerM: 800 },
  ),
  print_road_sign: sign(
    1.6,
    0.9,
    (c, w, h) => {
      c.fillStyle = "#1f6b3a";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#fff", 0.03, 0.02);
      text(c, "图们 Tumen", w * 0.5, h * 0.24, h * 0.17, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, max: w * 0.84 });
      text(c, "边境检查站", w * 0.5, h * 0.48, h * 0.17, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, max: w * 0.84 });
      text(c, "BORDER CHECKPOINT 500 m", w * 0.5, h * 0.67, h * 0.085, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, max: w * 0.84 });
      pictogram.arrow!(c, w * 0.5, h * 0.84, h * 0.2, "#fff");
      grime(c, w, h, 99, 0.15);
    },
    { pxPerM: 1000 },
  ),
  print_road_g331: sign(
    1.2,
    0.9,
    (c, w, h) => {
      c.fillStyle = "#1f6b3a";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#fff", 0.03, 0.02);
      c.fillStyle = "#c81e1e";
      c.beginPath();
      c.roundRect(w * 0.14, h * 0.08, w * 0.72, h * 0.34, h * 0.04);
      c.fill();
      text(c, "G331", w / 2, h * 0.25, h * 0.24, { align: "center", colour: "#fff", weight: 900, font: FONT_LATIN, letterSpacing: h * 0.02 });
      text(c, "丹东 — 阿勒泰", w / 2, h * 0.56, h * 0.11, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, max: w * 0.84 });
      text(c, "DANDONG – ALTAY", w / 2, h * 0.7, h * 0.095, { align: "center", colour: "#fff", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.015, max: w * 0.84 });
      pictogram.arrow!(c, w / 2, h * 0.86, h * 0.16, "#fff");
      grime(c, w, h, 100, 0.15);
    },
    { pxPerM: 1200 },
  ),
  print_road_tumen: sign(
    1.8,
    0.9,
    (c, w, h) => {
      c.fillStyle = "#1f6b3a";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#fff", 0.03, 0.02);
      text(c, "图们 Tumen", w * 0.42, h * 0.24, h * 0.17, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, max: w * 0.66 });
      pictogram.arrow!(c, w * 0.86, h * 0.24, h * 0.2, "#fff");
      c.fillStyle = "#fff";
      c.fillRect(w * 0.06, h * 0.39, w * 0.88, h * 0.012);
      text(c, "珲春 Hunchun", w * 0.42, h * 0.55, h * 0.15, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, max: w * 0.66 });
      text(c, "圈河口岸 Quanhe", w * 0.42, h * 0.8, h * 0.12, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, max: w * 0.66 });
      c.save();
      c.translate(w * 0.86, h * 0.8);
      c.rotate(Math.PI / 2);
      pictogram.arrow!(c, 0, 0, h * 0.2, "#fff");
      c.restore();
      grime(c, w, h, 101, 0.15);
    },
    { pxPerM: 1000 },
  ),
  print_road_speed: sign(
    0.6,
    0.6,
    (c, w, h) => {
      c.clearRect(0, 0, w, h);
      c.fillStyle = "#f4f4f0";
      c.beginPath();
      c.arc(w / 2, h / 2, w * 0.48, 0, 7);
      c.fill();
      c.strokeStyle = "#c81e1e";
      c.lineWidth = w * 0.09;
      c.beginPath();
      c.arc(w / 2, h / 2, w * 0.42, 0, 7);
      c.stroke();
      text(c, "40", w / 2, h * 0.52, h * 0.5, { align: "center", colour: INK, weight: 900, font: FONT_LATIN });
      c.save();
      c.beginPath();
      c.arc(w / 2, h / 2, w * 0.48, 0, 7);
      c.clip();
      grime(c, w, h, 102, 0.12);
      c.restore();
    },
    { pxPerM: 1600, alpha: true },
  ),
  print_road_stop: sign(
    0.8,
    0.8,
    (c, w, h) => {
      c.clearRect(0, 0, w, h);
      const oct = (r: number) => {
        c.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = Math.PI / 8 + (i * Math.PI) / 4;
          c.lineTo(w / 2 + Math.cos(a) * r, h / 2 + Math.sin(a) * r);
        }
        c.closePath();
      };
      c.fillStyle = "#c81e1e";
      oct(w * 0.48);
      c.fill();
      c.strokeStyle = "#fff";
      c.lineWidth = w * 0.03;
      oct(w * 0.43);
      c.stroke();
      text(c, "停", w / 2, h * 0.52, h * 0.46, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH });
      grime(c, w, h, 103, 0.12);
    },
    { pxPerM: 1600, alpha: true },
  ),
  print_tumen_border: sign(
    2.4,
    0.7,
    (c, w, h) => {
      c.fillStyle = BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.022, 0.014);
      text(c, "图们口岸", w / 2, h * 0.36, h * 0.32, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.05, max: w * 0.86 });
      text(c, "TUMEN PORT", w / 2, h * 0.64, h * 0.13, { align: "center", colour: "#ffe14d", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.03, max: w * 0.86 });
      text(c, "中华人民共和国图们海关", w / 2, h * 0.84, h * 0.085, { align: "center", colour: "#fff", weight: 700, font: FONT_ZH, max: w * 0.86 });
      grime(c, w, h, 104, 0.16);
    },
    { pxPerM: 900 },
  ),
  print_tumen_gate: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#7a1b16";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#e8c56a", 0.035, 0.014);
      text(c, "图们国门", w / 2, h * 0.38, h * 0.32, { align: "center", colour: "#f6e7b0", weight: 900, font: FONT_ZH, letterSpacing: h * 0.06, max: w * 0.84 });
      text(c, "TUMEN NATIONAL GATE", w / 2, h * 0.72, h * 0.12, { align: "center", colour: "#e8c56a", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.02, max: w * 0.86 });
      grime(c, w, h, 105, 0.15);
    },
    { pxPerM: 900 },
  ),
  print_quanhe: sign(
    2.4,
    0.7,
    (c, w, h) => {
      c.fillStyle = BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.022, 0.014);
      text(c, "圈河口岸", w / 2, h * 0.36, h * 0.32, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.05, max: w * 0.86 });
      text(c, "QUANHE PORT · 中国·吉林", w / 2, h * 0.64, h * 0.115, { align: "center", colour: "#ffe14d", weight: 800, font: FONT_ZH, letterSpacing: h * 0.015, max: w * 0.86 });
      text(c, "中华人民共和国珲春海关", w / 2, h * 0.84, h * 0.085, { align: "center", colour: "#fff", weight: 700, font: FONT_ZH, max: w * 0.86 });
      grime(c, w, h, 106, 0.16);
    },
    { pxPerM: 900 },
  ),
  print_fangchuan: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#2d6b3f";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.03, 0.012);
      text(c, "防川风景区", w / 2, h * 0.34, h * 0.28, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.03, max: w * 0.86 });
      text(c, "一眼望三国 · 鸡鸣闻三疆", w / 2, h * 0.62, h * 0.15, { align: "center", colour: "#ffe14d", weight: 800, font: FONT_ZH, max: w * 0.86 });
      text(c, "FANGCHUAN SCENIC AREA", w / 2, h * 0.84, h * 0.085, { align: "center", colour: "#fff", weight: 700, font: FONT_LATIN, letterSpacing: h * 0.012, max: w * 0.86 });
      grime(c, w, h, 107, 0.16);
    },
    { pxPerM: 900 },
  ),
  print_longhu: sign(
    1.8,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#3a2a1c";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#d8b65c", 0.035, 0.014);
      text(c, "龙虎阁", w / 2, h * 0.4, h * 0.36, { align: "center", colour: "#e2c06a", weight: 900, font: FONT_ZH_SERIF, letterSpacing: h * 0.08, max: w * 0.8 });
      text(c, "LONGHU PAVILION", w / 2, h * 0.76, h * 0.12, { align: "center", colour: "#e2c06a", weight: 700, font: FONT_LATIN, letterSpacing: h * 0.025, max: w * 0.84 });
      grime(c, w, h, 108, 0.13);
    },
    { pxPerM: 1000 },
  ),

  // ── Shops and street signs ───────────────────────────────────────────────
  print_shop: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#b3201c";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f0cf6a", 0.035, 0.012);
      text(c, "朝鲜特产 · 边境商店", w / 2, h * 0.4, h * 0.32, { align: "center", colour: "#f6e7b0", weight: 900, font: FONT_ZH, max: w * 0.88 });
      text(c, "KOREAN SPECIALTY STORE", w / 2, h * 0.74, h * 0.1, { align: "center", colour: "#f0cf6a", weight: 700, font: FONT_LATIN, letterSpacing: h * 0.015, max: w * 0.88 });
      grime(c, w, h, 111, 0.15);
    },
    { pxPerM: 900 },
  ),
  print_shop_korean: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#a51c18";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f0cf6a", 0.035, 0.012);
      text(c, "朝鲜特产", w * 0.36, h * 0.42, h * 0.42, { align: "center", colour: "#f6e7b0", weight: 900, font: FONT_ZH, letterSpacing: h * 0.03, max: w * 0.6 });
      text(c, "KOREAN SPECIALTIES", w * 0.36, h * 0.78, h * 0.09, { align: "center", colour: "#f0cf6a", weight: 700, font: FONT_LATIN, letterSpacing: h * 0.015, max: w * 0.6 });
      c.fillStyle = "#f0cf6a";
      c.fillRect(w * 0.68, h * 0.16, w * 0.008, h * 0.68);
      text(c, "高丽参", w * 0.84, h * 0.3, h * 0.2, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH });
      text(c, "松茸", w * 0.84, h * 0.54, h * 0.2, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH });
      text(c, "海鲜", w * 0.84, h * 0.78, h * 0.2, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH });
      grime(c, w, h, 112, 0.15);
    },
    { pxPerM: 900 },
  ),
  print_shop_seafood: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#124a7a";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.035, 0.012);
      text(c, "鸭绿江海鲜大排档", w / 2, h * 0.4, h * 0.3, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.015, max: w * 0.88 });
      text(c, "YALU RIVER SEAFOOD", w / 2, h * 0.74, h * 0.11, { align: "center", colour: "#ffe14d", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.02, max: w * 0.88 });
      grime(c, w, h, 113, 0.15);
    },
    { pxPerM: 900 },
  ),
  print_shop_bbq: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#231a14";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#e08a2c", 0.035, 0.012);
      text(c, "朝鲜族烧烤 · 冷面", w / 2, h * 0.4, h * 0.3, { align: "center", colour: "#ffd27a", weight: 900, font: FONT_ZH, max: w * 0.88 });
      text(c, "KOREAN BBQ · COLD NOODLES", w / 2, h * 0.74, h * 0.1, { align: "center", colour: "#e08a2c", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.015, max: w * 0.88 });
      grime(c, w, h, 114, 0.14);
    },
    { pxPerM: 900 },
  ),
  print_shop_ginseng: sign(
    0.6,
    1.8,
    (c, w, h) => {
      c.fillStyle = "#a51c18";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f0cf6a", 0.05, 0.02);
      verticalText(c, "高丽参", w / 2, h * 0.42, w * 0.62, { align: "center", colour: "#f6e7b0", weight: 900, font: FONT_ZH, gap: 1.15 });
      text(c, "KOREAN GINSENG", w / 2, h * 0.9, w * 0.11, { align: "center", colour: "#f0cf6a", weight: 700, font: FONT_LATIN, max: w * 0.86 });
      grime(c, w, h, 115, 0.15);
    },
    { pxPerM: 1000 },
  ),
  print_shop_market: sign(
    2.4,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#1f6b3a";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.035, 0.012);
      text(c, "农贸市场", w / 2, h * 0.4, h * 0.34, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.06, max: w * 0.86 });
      text(c, "WET MARKET", w / 2, h * 0.74, h * 0.11, { align: "center", colour: "#ffe14d", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.03, max: w * 0.86 });
      grime(c, w, h, 116, 0.15);
    },
    { pxPerM: 900 },
  ),
  print_shop_pharmacy: sign(
    2.0,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#f2f0e8";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#1f8a4c", 0.035, 0.016);
      c.fillStyle = "#1f8a4c";
      c.fillRect(w * 0.1, h * 0.42, w * 0.14, h * 0.16);
      c.fillRect(w * 0.14, h * 0.28, w * 0.06, h * 0.44);
      text(c, "大药房", w * 0.58, h * 0.4, h * 0.34, { align: "center", colour: "#1f8a4c", weight: 900, font: FONT_ZH, letterSpacing: h * 0.04, max: w * 0.66 });
      text(c, "PHARMACY · 医保定点", w * 0.58, h * 0.74, h * 0.1, { align: "center", colour: INK, weight: 700, font: FONT_ZH, max: w * 0.66 });
      grime(c, w, h, 117, 0.14);
    },
    { pxPerM: 900 },
  ),
  print_shop_hotel: sign(
    2.0,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#1d4f91";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f0cf6a", 0.035, 0.012);
      text(c, "鸭绿江宾馆", w / 2, h * 0.4, h * 0.32, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.03, max: w * 0.86 });
      text(c, "YALU RIVER HOTEL · 住宿", w / 2, h * 0.74, h * 0.11, { align: "center", colour: "#f0cf6a", weight: 700, font: FONT_ZH, letterSpacing: h * 0.015, max: w * 0.86 });
      grime(c, w, h, 118, 0.15);
    },
    { pxPerM: 900 },
  ),
  print_shop_strawberry: sign(
    2.0,
    0.6,
    (c, w, h) => {
      c.fillStyle = "#f4f1e6";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#c81e1e", 0.035, 0.016);
      text(c, "丹东九九草莓", w / 2, h * 0.4, h * 0.32, { align: "center", colour: "#c81e1e", weight: 900, font: FONT_ZH, letterSpacing: h * 0.03, max: w * 0.86 });
      text(c, "DANDONG STRAWBERRY · 产地直销", w / 2, h * 0.74, h * 0.1, { align: "center", colour: "#1f6b3a", weight: 700, font: FONT_ZH, max: w * 0.86 });
      grime(c, w, h, 119, 0.14);
    },
    { pxPerM: 900 },
  ),
  print_shop_lit: sign(
    2.4,
    0.6,
    (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#e23a2e");
      g.addColorStop(1, "#b81a14");
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#ffe9a8", 0.035, 0.014);
      text(c, "超市 · 便利店", w * 0.42, h * 0.42, h * 0.34, { align: "center", colour: "#fff8e0", weight: 900, font: FONT_ZH, letterSpacing: h * 0.03, max: w * 0.68 });
      text(c, "SUPERMARKET · 24H", w * 0.42, h * 0.76, h * 0.1, { align: "center", colour: "#ffe9a8", weight: 800, font: FONT_LATIN, letterSpacing: h * 0.02, max: w * 0.68 });
      c.fillStyle = "#ffe9a8";
      c.fillRect(w * 0.78, h * 0.14, w * 0.008, h * 0.72);
      text(c, "24", w * 0.89, h * 0.42, h * 0.34, { align: "center", colour: "#fff8e0", weight: 900, font: FONT_LATIN });
      text(c, "HOURS", w * 0.89, h * 0.74, h * 0.1, { align: "center", colour: "#ffe9a8", weight: 800, font: FONT_LATIN });
    },
    { pxPerM: 900, lit: 0.9 },
  ),
  print_bus_stop: sign(
    0.8,
    0.5,
    (c, w, h) => {
      c.fillStyle = BLUE;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.035, 0.014);
      text(c, "丹东站", w / 2, h * 0.36, h * 0.3, { align: "center", colour: "#fff", weight: 900, font: FONT_ZH, letterSpacing: h * 0.03 });
      text(c, "DANDONG STATION", w / 2, h * 0.72, h * 0.13, { align: "center", colour: "#ffe14d", weight: 800, font: FONT_LATIN, max: w * 0.86 });
      grime(c, w, h, 120, 0.15);
    },
    { pxPerM: 1200 },
  ),
  print_bus_route: sign(
    1.2,
    0.4,
    (c, w, h) => {
      c.fillStyle = "#f4f2ea";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#1d4f91", 0.04, 0.02);
      text(c, "丹东 — 宽甸", w * 0.5, h * 0.36, h * 0.3, { align: "center", colour: INK, weight: 900, font: FONT_ZH, max: w * 0.86 });
      text(c, "DANDONG – KUANDIAN · 票价 ¥12", w * 0.5, h * 0.72, h * 0.14, { align: "center", colour: "#1d4f91", weight: 700, font: FONT_ZH, max: w * 0.86 });
      grime(c, w, h, 121, 0.14);
    },
    { pxPerM: 1200 },
  ),

  // ── Vehicle plates ───────────────────────────────────────────────────────
  print_plate_blue: sign(
    0.44,
    0.14,
    (c, w, h) => {
      c.fillStyle = "#1b4f9c";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#f2f2ee", 0.05, 0.035);
      text(c, "辽F·D7392", w / 2, h * 0.52, h * 0.56, { align: "center", colour: "#fff", weight: 800, font: FONT_ZH, max: w * 0.82 });
      grime(c, w, h, 131, 0.1);
    },
    { pxPerM: 2400, roughness: 0.4 },
  ),
  print_plate_green: sign(
    0.48,
    0.14,
    (c, w, h) => {
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, "#e6f4d8");
      g.addColorStop(0.5, "#b9e3a0");
      g.addColorStop(1, "#5fbf6a");
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#17191b", 0.05, 0.03);
      text(c, "辽F·D12345", w / 2, h * 0.52, h * 0.52, { align: "center", colour: "#101214", weight: 800, font: FONT_ZH, max: w * 0.84 });
      grime(c, w, h, 132, 0.08);
    },
    { pxPerM: 2400, roughness: 0.4 },
  ),
  print_plate_police: sign(
    0.44,
    0.14,
    (c, w, h) => {
      c.fillStyle = "#f4f4f0";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#17191b", 0.05, 0.03);
      text(c, "辽F·1234", w * 0.4, h * 0.52, h * 0.5, { align: "center", colour: "#101214", weight: 800, font: FONT_ZH, max: w * 0.66 });
      text(c, "警", w * 0.86, h * 0.52, h * 0.52, { align: "center", colour: "#c81e1e", weight: 900, font: FONT_ZH });
      grime(c, w, h, 133, 0.1);
    },
    { pxPerM: 2400, roughness: 0.4 },
  ),
  print_plate_wj: sign(
    0.44,
    0.14,
    (c, w, h) => {
      c.fillStyle = "#f4f4f0";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#17191b", 0.05, 0.03);
      text(c, "WJ", w * 0.22, h * 0.52, h * 0.5, { align: "center", colour: "#c81e1e", weight: 900, font: FONT_LATIN });
      text(c, "辽 12345", w * 0.65, h * 0.52, h * 0.46, { align: "center", colour: "#101214", weight: 800, font: FONT_ZH, max: w * 0.52 });
      grime(c, w, h, 134, 0.1);
    },
    { pxPerM: 2400, roughness: 0.4 },
  ),
  print_plate_kp: sign(
    0.52,
    0.12,
    (c, w, h) => {
      c.fillStyle = "#f0eee6";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#17191b", 0.04, 0.04);
      text(c, "평양 73-0412", w / 2, h * 0.52, h * 0.5, { align: "center", colour: "#17191b", weight: 800, font: FONT_KR, max: w * 0.84 });
      grime(c, w, h, 135, 0.12);
    },
    { pxPerM: 2400, roughness: 0.45 },
  ),
  print_plate_rok: sign(
    0.52,
    0.11,
    (c, w, h) => {
      c.fillStyle = "#f4f4f0";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#17191b", 0.04, 0.04);
      text(c, "123가 4567", w / 2, h * 0.52, h * 0.58, { align: "center", colour: "#17191b", weight: 800, font: FONT_KR, max: w * 0.86 });
      grime(c, w, h, 136, 0.1);
    },
    { pxPerM: 2400, roughness: 0.4 },
  ),
  print_plate_un: sign(
    0.44,
    0.14,
    (c, w, h) => {
      c.fillStyle = "#f4f4f0";
      c.fillRect(0, 0, w, h);
      frame(c, w, h, "#17191b", 0.05, 0.03);
      text(c, "UN 1234", w / 2, h * 0.52, h * 0.56, { align: "center", colour: "#101214", weight: 900, font: FONT_LATIN, max: w * 0.84 });
      grime(c, w, h, 137, 0.1);
    },
    { pxPerM: 2400, roughness: 0.4 },
  ),
};

export const PRINT_KEYS: readonly string[] = Object.keys(PRINTS);

export function findPrint(key: string): Print {
  const print = PRINTS[key] ?? plates[key];
  if (!print) throw new Error(`korea-border: no print "${key}" (${Object.keys(PRINTS).join(", ")})`);
  return print;
}