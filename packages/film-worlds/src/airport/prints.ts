import { mulberry32 } from "film-stage/random";

import { type Draw, pictogram, text } from "./signs";

/** Printed matter used as a kit material "print_<name>", drawn once and shared. Sizes in metres. */
export interface Print {
  w: number;
  h: number;
  draw: Draw;
  pxPerM?: number;
  roughness?: number;
  lit?: number;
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

/** Declares a plate once and returns its material key. */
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

const PRINTS: Record<string, Print> = {
  print_tag: {
    w: 0.054,
    h: 0.3,
    pxPerM: 3400,
    draw(c, w, h) {
      c.fillStyle = "#f7f7f4";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#2f8f4a";
      c.fillRect(0, 0, w * 0.06, h);
      c.fillRect(w * 0.94, 0, w * 0.06, h);
      text(c, "KSV", w / 2, h * 0.12, w * 0.42, { align: "center", colour: "#101214", weight: 800 });
      text(c, "NW 0412 / 24 MAY", w / 2, h * 0.21, w * 0.095, { align: "center", colour: "#101214" });
      barcode(c, w * 0.16, h * 0.27, w * 0.68, h * 0.26, 5, true);
      text(c, "0417 382915", w / 2, h * 0.57, w * 0.11, { align: "center", colour: "#101214", weight: 500 });
      barcode(c, w * 0.16, h * 0.63, w * 0.68, h * 0.2, 9, true);
      text(c, "KSV", w / 2, h * 0.91, w * 0.36, { align: "center", colour: "#101214", weight: 800 });
    },
  },
  print_hazard: { w: 0.8, h: 0.08, draw: stripes("#e9b90e", "#16181a"), roughness: 0.6 },
  print_redwhite: { w: 0.8, h: 0.08, draw: stripes("#eeeeea", "#b51d1d"), roughness: 0.6 },
  print_label: {
    w: 0.12,
    h: 0.08,
    pxPerM: 3000,
    draw(c, w, h) {
      c.fillStyle = "#f4f3ee";
      c.fillRect(0, 0, w, h);
      barcode(c, w * 0.08, h * 0.12, w * 0.84, h * 0.4, 21);
      text(c, "SHC 72 0091 4418", w / 2, h * 0.64, h * 0.13, { align: "center", colour: "#15181b", weight: 500 });
      text(c, "HANDLE WITH CARE", w / 2, h * 0.84, h * 0.13, { align: "center", colour: "#15181b" });
    },
  },
  print_warning: {
    w: 0.12,
    h: 0.12,
    pxPerM: 2400,
    draw(c, w, h) {
      c.fillStyle = "#e9b90e";
      c.fillRect(0, 0, w, h);
      c.strokeStyle = c.fillStyle = "#15181b";
      c.lineWidth = w * 0.06;
      c.lineJoin = "round";
      c.beginPath();
      c.moveTo(w / 2, h * 0.14);
      c.lineTo(w * 0.88, h * 0.82);
      c.lineTo(w * 0.12, h * 0.82);
      c.closePath();
      c.stroke();
      c.fillRect(w * 0.47, h * 0.36, w * 0.06, h * 0.24);
      c.fillRect(w * 0.47, h * 0.66, w * 0.06, h * 0.06);
    },
  },
  print_newspaper: {
    w: 0.38,
    h: 0.56,
    pxPerM: 2600,
    roughness: 0.92,
    draw(c, w, h) {
      c.fillStyle = "#dcd8cb";
      c.fillRect(0, 0, w, h);
      const ink = "#1b1a18";
      text(c, "The Harbour Courier", w / 2, h * 0.055, h * 0.058, { align: "center", colour: ink, font: "Georgia, serif", weight: 700 });
      c.fillStyle = ink;
      c.fillRect(w * 0.04, h * 0.098, w * 0.92, 2);
      text(c, "Tuesday 14 October     City edition     No. 21,408", w / 2, h * 0.112, h * 0.013, { align: "center", colour: ink, font: "Georgia, serif", weight: 400 });
      c.fillRect(w * 0.04, h * 0.125, w * 0.92, 1);
      text(c, "Airport opens its bag rooms to cameras", w / 2, h * 0.165, h * 0.042, { align: "center", colour: ink, font: "Georgia, serif", weight: 700, max: w * 0.92 });
      // The photograph on the page: a ring of keys on a desk.
      const g = c.createLinearGradient(0, h * 0.2, 0, h * 0.5);
      g.addColorStop(0, "#8f8b80");
      g.addColorStop(1, "#57544d");
      c.fillStyle = g;
      c.fillRect(w * 0.04, h * 0.2, w * 0.6, h * 0.29);
      c.strokeStyle = "#d8d3c5";
      c.lineWidth = w * 0.012;
      c.beginPath();
      c.arc(w * 0.26, h * 0.3, w * 0.05, 0, 7);
      c.stroke();
      for (const [i, a] of [0.4, 0.9, 1.5, 2.1].entries()) {
        c.save();
        c.translate(w * 0.26, h * 0.3);
        c.rotate(a);
        c.fillStyle = ["#e8e4d8", "#c9c4b6", "#b9b4a6", "#dcd7ca"][i]!;
        c.beginPath();
        c.arc(w * 0.085, 0, w * 0.028, 0, 7);
        c.rect(w * 0.1, -w * 0.008, w * 0.13, w * 0.016);
        c.rect(w * 0.19, 0, w * 0.012, w * 0.022);
        c.rect(w * 0.212, 0, w * 0.01, w * 0.017);
        c.fill();
        c.restore();
      }
      const random = mulberry32(4);
      const column = (x: number, y0: number, y1: number, cw: number) => {
        c.fillStyle = "#4a4740";
        for (let y = y0; y < y1; y += h * 0.0098) c.fillRect(x, y, cw * (random() < 0.12 ? 0.4 + random() * 0.4 : 0.94 + random() * 0.06), h * 0.0036);
      };
      for (let i = 0; i < 2; i++) column(w * (0.67 + i * 0.15), h * 0.2, h * 0.94, w * 0.135);
      for (let i = 0; i < 4; i++) column(w * (0.04 + i * 0.152), h * 0.57, h * 0.94, w * 0.138);
      text(c, "Port fees rise again as ferries fill", w * 0.04, h * 0.535, h * 0.024, { colour: ink, font: "Georgia, serif", weight: 700, max: w * 0.6 });
    },
  },
  print_waybill: {
    w: 0.21,
    h: 0.297,
    pxPerM: 3200,
    roughness: 0.85,
    draw(c, w, h) {
      c.fillStyle = "#fbfaf4";
      c.fillRect(0, 0, w, h);
      const ink = "#1d5a34";
      c.strokeStyle = ink;
      c.lineWidth = 2;
      const cell = (x: number, y: number, cw: number, ch: number, label: string, value = "") => {
        c.strokeRect(x * w, y * h, cw * w, ch * h);
        text(c, label, (x + 0.008) * w, (y + 0.011) * h, h * 0.0095, { colour: ink, weight: 500 });
        text(c, value, (x + 0.015) * w, (y + ch * 0.62) * h, h * 0.0145, { colour: "#17181a", weight: 600, font: "Courier New, monospace", max: (cw - 0.025) * w });
      };
      text(c, "417-2093 8841", w * 0.04, h * 0.03, h * 0.022, { colour: "#17181a", font: "Courier New, monospace" });
      text(c, "Air waybill", w * 0.62, h * 0.03, h * 0.024, { colour: ink });
      barcode(c, w * 0.62, h * 0.045, w * 0.34, h * 0.03, 31);
      cell(0.04, 0.09, 0.44, 0.09, "Shipper", "MARLOW & PIKE METALS");
      cell(0.52, 0.09, 0.44, 0.09, "Issued by", "NORTHWAY CARGO");
      cell(0.04, 0.19, 0.44, 0.09, "Consignee", "CALDER VAULT CO");
      cell(0.52, 0.19, 0.44, 0.09, "Accounting information", "PREPAID");
      cell(0.04, 0.29, 0.22, 0.045, "From", "HVN");
      cell(0.26, 0.29, 0.22, 0.045, "To", "KSV");
      cell(0.52, 0.29, 0.22, 0.045, "Flight / date", "NW0412/24");
      cell(0.74, 0.29, 0.22, 0.045, "Declared value", "NVD");
      cell(0.04, 0.345, 0.92, 0.06, "Handling information", "VAL - KEEP IN CAGE - 2 PERSON RULE");
      for (const [i, [label, value, cw]] of ([["Pieces", "4", 0.1], ["Gross weight", "112.0 K", 0.18], ["Rate class", "S", 0.1], ["Chargeable", "112.0", 0.16], ["Nature and quantity of goods", "METAL BARS, 4 CRATES", 0.38]] as const).entries())
        cell(0.04 + [0, 0.1, 0.28, 0.38, 0.54][i]!, 0.42, cw, 0.2, label, value);
      cell(0.04, 0.64, 0.44, 0.13, "Charges", "TOTAL PREPAID  1,840.00");
      cell(0.52, 0.64, 0.44, 0.13, "Signature of shipper or his agent");
      cell(0.52, 0.78, 0.44, 0.13, "Executed on (date), at (place)", "24 MAY  HVN");
      c.strokeStyle = "#1a2f7a";
      c.lineWidth = 4;
      c.beginPath();
      for (let i = 0; i < 40; i++) c.lineTo(w * (0.56 + i * 0.008), h * (0.72 + Math.sin(i * 0.9) * 0.012 * Math.cos(i * 0.31)));
      c.stroke();
      text(c, "ORIGINAL 2 (FOR CONSIGNEE)", w / 2, h * 0.955, h * 0.014, { align: "center", colour: ink });
    },
  },
  print_badge: {
    w: 0.054,
    h: 0.086,
    pxPerM: 6000,
    roughness: 0.3,
    draw(c, w, h) {
      c.fillStyle = "#f5f6f6";
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#1d4b7c";
      c.fillRect(0, 0, w, h * 0.2);
      text(c, "HALVEN INTL", w / 2, h * 0.07, h * 0.06, { align: "center" });
      text(c, "AIRSIDE", w / 2, h * 0.145, h * 0.05, { align: "center", weight: 500 });
      c.fillStyle = "#b9c4cc";
      c.fillRect(w * 0.24, h * 0.24, w * 0.52, h * 0.34);
      c.fillStyle = "#5a6670";
      c.beginPath();
      c.arc(w / 2, h * 0.37, w * 0.11, 0, 7);
      c.ellipse(w / 2, h * 0.58, w * 0.21, h * 0.11, 0, Math.PI, 0);
      c.fill();
      text(c, "R. DORAN", w / 2, h * 0.65, h * 0.06, { align: "center", colour: "#15181b" });
      text(c, "Ramp services", w / 2, h * 0.715, h * 0.042, { align: "center", colour: "#15181b", weight: 400 });
      barcode(c, w * 0.15, h * 0.77, w * 0.7, h * 0.1, 3);
      text(c, "EXP 03/28", w / 2, h * 0.93, h * 0.045, { align: "center", colour: "#a01b1b" });
    },
  },
  print_exit: {
    w: 0.6,
    h: 0.2,
    lit: 1.4,
    draw(c, w, h) {
      c.fillStyle = "#0d7a3a";
      c.fillRect(0, 0, w, h);
      text(c, "EXIT", w * 0.6, h * 0.54, h * 0.62, { align: "center", weight: 700 });
      pictogram.person!(c, w * 0.17, h * 0.5, h * 0.78, "#ffffff");
    },
  },
};

export function findPrint(key: string): Print {
  const print = PRINTS[key] ?? plates[key];
  if (!print) throw new Error(`airport: no print "${key}" (${Object.keys(PRINTS).join(", ")})`);
  return print;
}
