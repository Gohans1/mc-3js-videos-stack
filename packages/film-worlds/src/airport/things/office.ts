import { mulberry32 } from "film-stage/random";

import type { Kit } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";

/** Size of a desk monitor's picture and the place of its centre: height above the desk, distance in front of the stand. */
export const MONITOR = { w: 0.531, h: 0.299, y: 0.33, z: 0.0165 } as const;

/** Desk monitor facing +z; `picture` is a lit print key, left out when a live screen goes there. */
export function monitor(k: Kit, picture?: string) {
  k.box("plastic#1a1c1e", 0.24, 0.012, 0.2, 0, 0, -0.05, { bevel: 0.004 });
  k.box("plastic#1a1c1e", 0.05, 0.3, 0.022, 0, 0.01, -0.09, { bevel: 0.006 });
  k.box("plastic#1a1c1e", 0.28, 0.2, 0.05, 0, 0.23, -0.035, { bevel: 0.015 });
  k.box("plastic#17191b", 0.55, 0.325, 0.03, 0, MONITOR.y - 0.17, 0, { bevel: 0.006 });
  k.box("plastic#17191b", 0.55, 0.012, 0.033, 0, MONITOR.y - 0.17, 0, { bevel: 0.003 });
  if (picture) k.print(picture, MONITOR.w, MONITOR.h, 0, MONITOR.y, MONITOR.z);
}

/** Keyboard with real keys, and a mouse to its right, facing a user at +z. */
export function keyboard(k: Kit, colour = "#24272a") {
  k.box("plastic#1a1c1e", 0.44, 0.014, 0.135, 0, 0, 0, { bevel: 0.004 });
  for (let r = 0; r < 5; r++) {
    const y = 0.013 + (4 - r) * 0.0008;
    const z = -0.05 + r * 0.021;
    if (r === 4) {
      for (const [x, w] of [[-0.19, 0.03], [-0.15, 0.024], [-0.045, 0.12], [0.05, 0.024], [0.083, 0.024], [0.13, 0.05], [0.185, 0.034]] as const) k.box(`plastic${colour}`, w, 0.006, 0.0175, x, y, z, { bevel: 0.0018 });
      continue;
    }
    for (let c = 0; c < 19; c++) if (c !== 14) k.box(`plastic${colour}`, 0.0185, 0.006, 0.0175, -0.2 + c * 0.0222 + (r % 3) * 0.002, y, z, { bevel: 0.0018 });
  }
  k.box("plastic#1a1c1e", 0.062, 0.034, 0.108, 0.3, 0, 0.005, { bevel: 0.016 });
  k.cyl("rubber#0d0e0f", 0.009, 0.008, 0.3, 0.031, -0.02, { axis: "x", sides: 12 });
}

export function mug(k: Kit, colour = "#e6e3da") {
  k.lathe(`gloss${colour}`, [[0, 0], [0.034, 0], [0.04, 0.006], [0.041, 0.094], [0.038, 0.095], [0.037, 0.08]], 0, 0, 0, { sides: 28 });
  k.cyl("paint#2c1a10", 0.037, 0.002, 0, 0.076, 0, { sides: 24, bevel: 0 });
  k.pipe(`gloss${colour}`, [[0.039, 0.078, 0], [0.068, 0.076, 0], [0.066, 0.03, 0], [0.039, 0.022, 0]], 0.0052, { bend: 0.018, sides: 8 });
}

/** Loose sheets of printed paper, a little out of line. */
export function papers(k: Kit, count: number, seed: number) {
  const random = mulberry32(seed);
  for (let i = 0; i < count; i++) {
    const page = ["report", "table", "form"][Math.floor(random() * 3)]!;
    k.print(PAGE[page as keyof typeof PAGE], 0.21, 0.297, (random() - 0.5) * 0.05, 0.0012 * (i + 1), (random() - 0.5) * 0.05, { rx: -Math.PI / 2, ry: (random() - 0.5) * 0.5 });
  }
}

const lines = (c: CanvasRenderingContext2D, w: number, h: number, y0: number, y1: number, seed: number) => {
  const random = mulberry32(seed);
  c.fillStyle = "#55585b";
  for (let y = y0; y < y1; y += 0.016) {
    if (random() < 0.12) continue;
    c.fillRect(w * 0.11, h * y, w * (random() < 0.2 ? 0.3 + random() * 0.4 : 0.76), h * 0.0055);
  }
};

const sheet = (name: string, draw: (c: CanvasRenderingContext2D, w: number, h: number) => void) =>
  drawnKey(`page_${name}`, {
    w: 0.21,
    h: 0.297,
    pxPerM: 2400,
    roughness: 0.9,
    draw(c, w, h) {
      c.fillStyle = "#f4f2ea";
      c.fillRect(0, 0, w, h);
      draw(c, w, h);
    },
  });

export const PAGE = {
  report: sheet("report", (c, w, h) => {
    text(c, "Incident report 24/117", w * 0.11, h * 0.09, h * 0.028, { colour: "#1b1e21" });
    text(c, "Halven International, baggage hall 2", w * 0.11, h * 0.125, h * 0.016, { colour: "#3a3e42", weight: 400 });
    lines(c, w, h, 0.17, 0.5, 3);
    lines(c, w, h, 0.54, 0.88, 8);
  }),
  table: sheet("table", (c, w, h) => {
    text(c, "Staff on shift, 24 May", w * 0.09, h * 0.07, h * 0.022, { colour: "#1b1e21" });
    c.strokeStyle = "#8a8d90";
    c.lineWidth = 1;
    for (let r = 0; r <= 26; r++) c.strokeRect(w * 0.09, h * (0.11 + r * 0.031), w * 0.82, h * 0.031);
    const random = mulberry32(5);
    for (let r = 0; r < 27; r++) for (let i = 0; i < 4; i++) {
      c.fillStyle = "#4b4e52";
      c.fillRect(w * (0.105 + i * 0.205), h * (0.122 + r * 0.031), w * (0.05 + random() * 0.11), h * 0.007);
      if (i) c.fillRect(w * (0.09 + i * 0.205), h * 0.11, 1, h * 0.837);
    }
    c.fillStyle = "rgba(250,220,60,0.45)";
    c.fillRect(w * 0.09, h * 0.42, w * 0.82, h * 0.031);
  }),
  form: sheet("form", (c, w, h) => {
    text(c, "Lost property claim", w * 0.09, h * 0.07, h * 0.024, { colour: "#1b1e21" });
    c.strokeStyle = "#4b4e52";
    c.lineWidth = 1.5;
    for (const [i, l] of ["Name", "Flight", "Bag tag", "Description", "Value"].entries()) {
      const y = h * (0.12 + i * 0.09 + (i === 4 ? 0.14 : 0));
      c.strokeRect(w * 0.09, y, w * 0.82, h * (i === 3 ? 0.2 : 0.07));
      text(c, l, w * 0.1, y + h * 0.013, h * 0.011, { colour: "#4b4e52", weight: 400 });
      text(c, ["M. Aldana", "NW 0412", "0417 382915", "Dark blue hard case", "1,900"][i]!, w * 0.12, y + h * 0.043, h * 0.02, { colour: "#1f3170", weight: 500, font: "'Segoe Script', cursive" });
    }
  }),
};

/** Desk phone with its handset and curled cord. */
export function deskPhone(k: Kit) {
  k.box("plastic#1b1d20", 0.2, 0.045, 0.2, 0, 0, 0, { bevel: 0.01, rx: 0.12 });
  k.box("plastic#2a2e32", 0.055, 0.03, 0.2, -0.07, 0.05, 0, { bevel: 0.012, rx: 0.12 });
  k.box("glow0.5#9fc4b4", 0.09, 0.002, 0.045, 0.035, 0.056, -0.06, { bevel: 0, rx: 0.12 });
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) k.box("plastic#d4d5d2", 0.017, 0.005, 0.012, 0.008 + c * 0.024, 0.049 - r * 0.0022, -0.01 + r * 0.02, { bevel: 0.0015, rx: 0.12 });
}

/** Straight work desk, `w` wide along x, user at +z: laminate top, steel legs, modesty panel, cable tray. */
export function workDesk(k: Kit, w: number, d = 0.8, top = "#d6d3ca", h = 0.74) {
  k.box(`laminate${top}`, w, 0.028, d, 0, h - 0.028, 0, { bevel: 0.004 });
  for (const s of [-1, 1]) {
    k.box("paint#54585b", 0.05, h - 0.06, 0.07, s * (w / 2 - 0.12), 0.03, 0, { bevel: 0.006 });
    k.box("paint#54585b", 0.06, 0.03, d - 0.1, s * (w / 2 - 0.12), 0, 0, { bevel: 0.008 });
    k.box("paint#54585b", 0.05, 0.03, d - 0.16, s * (w / 2 - 0.12), h - 0.06, 0, { bevel: 0.004 });
  }
  k.box("paint#54585b", w - 0.3, 0.32, 0.018, 0, h - 0.4, -d / 2 + 0.1, { bevel: 0.003 });
  k.box("steel#7d8285", w - 0.4, 0.05, 0.14, 0, h - 0.13, -d / 2 + 0.2, { bevel: 0.004 });
}

/** Steel filing cabinet, front to +z. */
export function filingCabinet(k: Kit, drawers = 4, colour = "#7f878b") {
  const h = 0.06 + drawers * 0.32;
  k.box(`paint${colour}`, 0.46, h, 0.6, 0, 0, 0, { bevel: 0.005 });
  for (let j = 0; j < drawers; j++) {
    k.box(`paint${colour}`, 0.43, 0.306, 0.014, 0, 0.03 + j * 0.32, 0.306, { bevel: 0.004 });
    k.box("steel", 0.11, 0.014, 0.022, 0, 0.21 + j * 0.32, 0.32, { bevel: 0.003 });
    k.box("steel", 0.075, 0.03, 0.004, 0, 0.255 + j * 0.32, 0.315, { bevel: 0.001 });
    k.box("paint#eeebe0", 0.066, 0.021, 0.002, 0, 0.2595 + j * 0.32, 0.3175, { bevel: 0 });
  }
}

/** A row of lever-arch files standing on y = 0, spines to +z, `n` long to the right. */
export function binders(k: Kit, n: number, seed: number) {
  const random = mulberry32(seed);
  let x = 0;
  for (let i = 0; i < n; i++) {
    const w = random() < 0.3 ? 0.05 : 0.075;
    const colour = ["#22364f", "#7b2320", "#25282b", "#3d5c3f", "#8f8e88", "#25282b"][Math.floor(random() * 6)]!;
    const lean = i === n - 1 && n > 3 ? 0.13 : 0;
    k.box(`plastic${colour}`, w - 0.002, 0.315, 0.28, x + w / 2 + lean * 0.16, 0, 0, { bevel: 0.004, rz: -lean });
    if (!lean) {
      k.box("paint#f0eee6", w * 0.62, 0.14, 0.001, x + w / 2, 0.13, 0.1405, { bevel: 0 });
      k.cyl("steel", 0.011, 0.002, x + w / 2, 0.055, 0.141, { axis: "z", sides: 16 });
    }
    x += w;
  }
}

/** Ceiling of 600 mm mineral tiles in a white grid, seen from below at height y. */
export function tileCeiling(k: Kit, x0: number, z0: number, x1: number, z1: number, y: number, colour = "#dcdad2") {
  k.floor(`wall${colour}`, x0, z0, x1, z1, y + 0.012, true);
  for (let x = x0; x <= x1 + 0.01; x += 0.6) k.box("paint#e6e5df", 0.024, 0.014, z1 - z0, Math.min(x, x1), y, (z0 + z1) / 2, { bevel: 0 });
  for (let z = z0; z <= z1 + 0.01; z += 0.6) k.box("paint#e6e5df", x1 - x0, 0.013, 0.024, (x0 + x1) / 2, y + 0.0005, Math.min(z, z1), { bevel: 0 });
}

/** Venetian blind facing +z, hung from y = 0 down to -h; `open` is the slat angle, 0 shut flat to 1 level. */
export function blind(k: Kit, w: number, h: number, open = 0.7) {
  k.box("paint#dad8d0", w, 0.045, 0.05, 0, -0.045, 0, { bevel: 0.004 });
  const n = Math.floor(h / 0.022);
  for (let i = 0; i < n; i++) k.box("paint#dedcd4", w - 0.01, 0.0009, 0.025, 0, -0.06 - i * 0.022, 0, { bevel: 0, rx: (1 - open) * 1.3 + Math.sin(i * 5.1) * 0.03 });
  k.box("paint#dad8d0", w - 0.01, 0.014, 0.026, 0, -h - 0.05, 0, { bevel: 0.003 });
  for (const s of [-0.38, 0.38]) k.pipe("fabric#d8d6ce", [[s * w, -0.045, 0.014], [s * w, -h - 0.04, 0.014]], 0.0012, { sides: 5 });
}

/** Angle-poise lamp; the shade's mouth is at (0.32, 0.4) from the foot, glowing down. */
export function deskLamp(k: Kit, radiance = 60, colour = "#1c1e20") {
  k.cyl(`paint${colour}`, 0.09, 0.022, 0, 0, 0, { sides: 32, bevel: 0.006 });
  k.pipe(`paint${colour}`, [[0, 0.02, 0], [-0.12, 0.3, 0]], 0.007, { sides: 8 });
  k.pipe(`paint${colour}`, [[-0.12, 0.3, 0], [0.24, 0.5, 0]], 0.007, { sides: 8 });
  for (const [x, y] of [[-0.12, 0.3], [0.24, 0.5]] as const) k.cyl("steel", 0.014, 0.03, x, y, 0, { axis: "z", sides: 14 });
  k.lathe(`paint${colour}`, [[0.02, 0.1], [0.032, 0.085], [0.075, 0], [0.072, 0], [0.03, 0.08]], 0.3, 0.41, 0, { sides: 32 });
  k.cyl(`glow${radiance}#ffe3b8`, 0.028, 0.03, 0.3, 0.42, 0, { sides: 16, bevel: 0.01 });
}
