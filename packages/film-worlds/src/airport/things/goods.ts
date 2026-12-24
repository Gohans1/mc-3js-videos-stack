import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import type { Kit } from "../kit";
import { barcode, drawnKey, plateKey } from "../prints";
import { pictogram, text } from "../signs";

/** EUR pallet, 1.2 along x, 0.8 along z, 0.144 high. */
export function pallet(k: Kit, seed = 1) {
  const random = mulberry32(seed);
  const wood = () => `timber#${["8f744f", "a08258", "7d6646", "94784f"][Math.floor(random() * 4)]}`;
  for (const z of [-0.35, 0, 0.35]) {
    k.box(wood(), 1.2, 0.022, 0.1, 0, 0, z, { bevel: 0.002 });
    for (const x of [-0.527, 0, 0.527]) k.box(wood(), 0.145, 0.078, 0.1, x, 0.022, z, { bevel: 0.002 });
  }
  for (const x of [-0.527, 0, 0.527]) k.box(wood(), 0.145, 0.022, 0.8, x, 0.1, 0, { bevel: 0.002 });
  for (const [z, w] of [[-0.3275, 0.145], [-0.16, 0.1], [0, 0.145], [0.16, 0.1], [0.3275, 0.145]] as const) k.box(wood(), 1.2, 0.022, w, (random() - 0.5) * 0.008, 0.122, z, { bevel: 0.002 });
}

const cargoLabel = (n: number) =>
  drawnKey(`cargo_label_${n}`, { w: 0.1, h: 0.15, pxPerM: 1800, roughness: 0.4, draw: (c, w, h) => {
    c.fillStyle = "#f4f3ee";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#16304f";
    c.fillRect(0, 0, w, h * 0.14);
    text(c, "NORTHWAY CARGO", w / 2, h * 0.075, h * 0.06, { align: "center" });
    barcode(c, w * 0.08, h * 0.18, w * 0.84, h * 0.22, 40 + n);
    text(c, `417-20${91 + n} 88${40 + n}`, w / 2, h * 0.46, h * 0.075, { align: "center", colour: "#15181b" });
    text(c, "Dest", w * 0.08, h * 0.56, h * 0.045, { colour: "#15181b", weight: 400 });
    text(c, ["KSV", "HVN", "BRC", "OSL"][n % 4]!, w * 0.08, h * 0.68, h * 0.17, { colour: "#15181b", weight: 800 });
    text(c, "Pcs", w * 0.62, h * 0.56, h * 0.045, { colour: "#15181b", weight: 400 });
    text(c, String(4 + ((n * 7) % 23)), w * 0.62, h * 0.68, h * 0.17, { colour: "#15181b", weight: 700 });
    text(c, `Total wt  ${(112 + n * 37.5).toFixed(1)} kg`, w * 0.08, h * 0.88, h * 0.065, { colour: "#15181b", weight: 500 });
  } });

const care = (board: string) =>
  drawnKey(`carton_marks${board.replace("#", "_")}`, { w: 0.16, h: 0.07, pxPerM: 1500, roughness: 0.85, draw: (c, w, h) => {
    c.fillStyle = board;
    c.fillRect(0, 0, w, h);
    for (const [i, x] of [0.2, 0.5].entries()) {
      c.strokeStyle = "#2a2018";
      c.lineWidth = h * 0.03;
      c.strokeRect(w * x - h * 0.4, h * 0.1, h * 0.8, h * 0.8);
      if (i) pictogram.bottle!(c, w * x, h * 0.5, h * 0.62, "#2a2018");
      else for (const e of [-0.16, 0.16]) pictogram.arrow!(c, w * x + e * h, h * 0.5, h * 0.55, "#2a2018");
    }
    text(c, "FRAGILE", w * 0.84, h * 0.5, h * 0.24, { align: "center", colour: "#2a2018" });
  } });

const BOARD = ["#a98457", "#b38d5e", "#dcdad2", "#9c7a50", "#a98457", "#b4ac9d", "#b79468", "#d3cdbd", "#8f6c44"];

/** Shippers' own printing on one long side; all invented. */
const SHIPPERS = [["KORVA", "PRECISION PUMPS", "#1d4f8c"], ["MARROW & FINCH", "FINE STATIONERY", "#23282c"], ["heliopt", "optical instruments", "#b3341f"], ["TESSEL", "CERAMIC TILE 60 x 60", "#2b6b4a"], ["ORNA FARMS", "KEEP DRY", "#5a3a22"]] as const;
const shipper = (n: number, board: string) =>
  drawnKey(`shipper_${n}${board.replace("#", "_")}`, { w: 0.3, h: 0.12, pxPerM: 900, roughness: 0.85, draw: (c, w, h) => {
    const [name, line, ink] = SHIPPERS[n]!;
    c.fillStyle = board;
    c.fillRect(0, 0, w, h);
    text(c, name, w / 2, h * 0.38, h * 0.46, { align: "center", colour: ink, weight: 800, max: w * 0.94 });
    text(c, line, w / 2, h * 0.8, h * 0.17, { align: "center", colour: ink, weight: 500, max: w * 0.9 });
  } });

/** One taped carton standing on y = 0; `label` puts the air-cargo label on the +z face. */
export function carton(k: Kit, w: number, h: number, d: number, colour: string, label = -1, marks = false, brand = -1) {
  k.box(`wall${colour}`, w, h, d, 0, 0, 0, { bevel: 0.004 });
  k.box("plastic#b59a6c", w + 0.0012, 0.0008, 0.048, 0, h - 0.0002, 0, { bevel: 0 });
  for (const s of [-1, 1]) k.box("plastic#b59a6c", 0.0008, 0.07, 0.048, s * (w / 2 + 0.0003), h - 0.07, 0, { bevel: 0 });
  k.box("wall#5e4728", w - 0.01, 0.0006, 0.002, 0, h + 0.0006, 0, { bevel: 0 });
  if (label >= 0) k.print(cargoLabel(label), 0.1, 0.15, w * 0.22, h * 0.52, d / 2 + 0.001, { rz: 0.03 });
  if (marks) k.print(care(colour), 0.16, 0.07, -w * 0.2, h * 0.78, d / 2 + 0.001);
  if (brand >= 0) {
    const s = Math.min(1, (w * 0.62) / 0.3, (h * 0.5) / 0.12);
    k.print(shipper(brand, colour), 0.3 * s, 0.12 * s, -w * 0.14, h * 0.36, d / 2 + 0.0008);
  }
}

/** Cartons stacked on the 1.2 x 0.8 of a pallet up to about `height`, starting at y = 0. Returns the height reached. */
export function cartonStack(k: Kit, height: number, seed: number): number {
  const random = mulberry32(seed * 31 + 7);
  const [nx, nz] = ([[3, 2], [2, 2], [4, 2], [3, 1], [2, 1]] as const)[Math.floor(random() * 5)]!;
  const h = [0.22, 0.28, 0.34, 0.42][Math.floor(random() * 4)]!;
  const layers = Math.max(1, Math.round(height / h));
  const colour = BOARD[Math.floor(random() * BOARD.length)]!;
  const brand = random() < 0.6 ? Math.floor(random() * SHIPPERS.length) : -1;
  const [w, d] = [1.18 / nx, 0.78 / nz];
  for (let l = 0; l < layers; l++)
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) {
        if (l === layers - 1 && random() < 0.12) continue;
        // Labels to the outside on both long faces.
        const outer = j === 0 ? Math.PI : 0;
        k.at((i - (nx - 1) / 2) * w + (random() - 0.5) * 0.012, l * h, (j - (nz - 1) / 2) * d + (random() - 0.5) * 0.012, outer + (random() - 0.5) * 0.02, () =>
          carton(k, w - 0.008, h - 0.002, d - 0.008, colour, random() < 0.3 ? Math.floor(random() * 8) : -1, random() < 0.35, brand));
      }
  return layers * h;
}

/** Stretch film round a load of the given height standing at y = 0. */
export function filmWrap(k: Kit, h: number, w = 1.2, d = 0.8) {
  k.box("wrap#e8eef0", w + 0.02, h - 0.02, d + 0.02, 0, 0.0, 0, { bevel: 0.03 });
}

/** A loaded pallet as it comes off a truck. */
export function loadedPallet(k: Kit, height: number, seed: number) {
  pallet(k, seed);
  const random = mulberry32(seed * 17 + 3);
  const kind = random();
  return k.at(0, 0.145, 0, 0, () => {
    if (kind < 0.78) {
      const h = cartonStack(k, height, seed);
      if (random() < 0.62) filmWrap(k, h);
      else for (const x of [-0.3, 0.3]) for (const s of [-1, 1]) k.box("plastic#22262a", 0.013, h + 0.003, 0.0012, x, 0, s * 0.402, { bevel: 0 });
    } else if (kind < 0.9) woodCrate(k, 1.12, Math.min(height, 0.9), 0.74, seed);
    else {
      for (const x of [-0.3, 0.3]) for (const z of [0]) drum(k, x, z, random() < 0.5 ? "#1f4f86" : "#2a2d30");
    }
  });
}

function drum(k: Kit, x: number, z: number, colour: string) {
  const r = 0.292;
  k.lathe(`paint${colour}`, [[0, 0.01], [r, 0.01], [r + 0.006, 0], [r + 0.006, 0.015], [r, 0.02], [r, 0.28], [r + 0.01, 0.295], [r, 0.31], [r, 0.58], [r + 0.01, 0.595], [r, 0.61], [r, 0.86], [r + 0.006, 0.865], [r + 0.006, 0.88], [r - 0.004, 0.88], [r - 0.008, 0.862], [0, 0.862]], x, 0, z, { sides: 40 });
  k.cyl("steel", 0.035, 0.012, x + 0.19, 0.862, z, { sides: 20 });
  k.cyl("steel", 0.02, 0.012, x - 0.2, 0.862, z, { sides: 20 });
}

/** Nailed pine case with corner battens and steel bands. */
export function woodCrate(k: Kit, w: number, h: number, d: number, seed = 1) {
  const random = mulberry32(seed + 90);
  const pine = () => `timber#${["c3a679", "bd9f71", "c9ae83", "b8986a"][Math.floor(random() * 4)]}`;
  const rows = Math.max(1, Math.round((h - 0.04) / 0.17));
  const b = (h - 0.02) / rows;
  for (let i = 0; i < rows; i++) {
    for (const s of [-1, 1]) {
      k.box(pine(), w, b - 0.003, 0.018, 0, 0.01 + i * b, s * (d / 2 - 0.009), { bevel: 0.0015 });
      k.box(pine(), 0.018, b - 0.003, d - 0.036, s * (w / 2 - 0.009), 0.01 + i * b, 0, { bevel: 0.0015 });
    }
  }
  const lids = Math.max(2, Math.round(d / 0.14));
  for (let i = 0; i < lids; i++) k.box(pine(), w, 0.018, d / lids - 0.003, 0, h - 0.008, -d / 2 + (d / lids) * (i + 0.5), { bevel: 0.0015 });
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      k.box(pine(), 0.07, h - 0.02, 0.018, sx * (w / 2 - 0.035), 0.01, sz * (d / 2 + 0.009), { bevel: 0.0015 });
      for (let i = 0; i < rows; i++) k.cyl("steel#7a7d7f", 0.0035, 0.002, sx * (w / 2 - 0.035), 0.01 + (i + 0.5) * b, sz * (d / 2 + 0.0185), { axis: "z", sides: 8, bevel: 0 });
    }
  for (const x of [-w * 0.24, w * 0.24]) {
    for (const s of [-1, 1]) k.box("steel#8b8f91", 0.019, h + 0.012, 0.0008, x, 0, s * (d / 2 + 0.0006), { bevel: 0 });
    k.box("steel#8b8f91", 0.019, 0.0008, d + 0.002, x, h + 0.0105, 0, { bevel: 0 });
  }
}

/** Small heavy case for bullion with rope handles, banding, seal and stencil: 0.42 x 0.2 x 0.26. */
export function valuablesCrate(k: Kit, number = 1, open = false) {
  const [w, h, d] = [0.42, 0.2, 0.26];
  const pine = "timber#b08a55";
  k.box(pine, w, 0.02, d, 0, 0, 0, { bevel: 0.002 });
  for (const s of [-1, 1]) {
    for (const [i, c] of ["#b08a55", "#a9834f"].entries()) k.box(`timber${c}`, w, h / 2 - 0.012, 0.018, 0, 0.02 + i * (h / 2 - 0.01), s * (d / 2 - 0.009), { bevel: 0.0015 });
    k.box("timber#a47e4b", 0.018, h - 0.022, d - 0.036, s * (w / 2 - 0.009), 0.02, 0, { bevel: 0.0015 });
    k.box("timber#9d7845", 0.022, 0.04, d - 0.04, s * (w / 2 + 0.011), 0.11, 0, { bevel: 0.003 });
    k.pipe("fabric#c9b88f", [[s * (w / 2 + 0.018), 0.11, -0.06], [s * (w / 2 + 0.032), 0.07, -0.05], [s * (w / 2 + 0.034), 0.065, 0.05], [s * (w / 2 + 0.018), 0.11, 0.06]], 0.006, { bend: 0.02, sides: 10 });
  }
  if (!open) {
    k.box("timber#b38f5a", w, 0.018, d, 0, h - 0.002, 0, { bevel: 0.002 });
    for (const x of [-0.13, 0.13]) {
      for (const s of [-1, 1]) k.box("steel#8f9395", 0.016, h + 0.018, 0.0008, x, 0, s * (d / 2 + 0.0005), { bevel: 0 });
      k.box("steel#8f9395", 0.016, 0.0008, d + 0.002, x, h + 0.0165, 0, { bevel: 0 });
      k.box("steel#a8acae", 0.024, 0.03, 0.004, x, h * 0.5, d / 2 + 0.003, { bevel: 0.001 });
    }
    k.cyl("paint#8d1a1c", 0.014, 0.006, 0, 0.17, d / 2 + 0.004, { axis: "z", sides: 24, bevel: 0.002 });
  }
  k.print(drawnKey(`crate_mark_${number}`, { w: 0.2, h: 0.07, pxPerM: 1800, roughness: 0.8, draw: (c, pw, ph) => {
    c.fillStyle = "#ad8853";
    c.fillRect(0, 0, pw, ph);
    text(c, `VAL  ${number} OF 4`, pw / 2, ph * 0.3, ph * 0.34, { align: "center", colour: "#241a10", weight: 700, font: "'Courier New', monospace" });
    text(c, "GROSS 28.0 KG  KSV", pw / 2, ph * 0.72, ph * 0.24, { align: "center", colour: "#241a10", weight: 700, font: "'Courier New', monospace" });
  } }), 0.2, 0.07, 0, 0.075, d / 2 + 0.0008);
}

/** Cast kilogram bar, 117 x 51 x 9 mm. */
export function goldBar(k: Kit) {
  const s = new THREE.Shape([[-0.0585, -0.0255], [0.0585, -0.0255], [0.0585, 0.0255], [-0.0585, 0.0255]].map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.005, bevelEnabled: true, bevelSize: 0.0022, bevelOffset: -0.0022, bevelThickness: 0.002, bevelSegments: 4 });
  g.rotateX(-Math.PI / 2).translate(0, 0.002, 0);
  k.geo("chrome#e2a63a", g);
  k.print(drawnKey("gold_stamp", { w: 0.08, h: 0.036, pxPerM: 6000, roughness: 0.3, draw: (c, w, h) => {
    c.fillStyle = "#e8b04a";
    c.fillRect(0, 0, w, h);
    for (const [i, l] of ["1 KILO", "FINE GOLD 999.9", "CV 048213"].entries()) {
      text(c, l, w / 2 + 2, h * (0.22 + i * 0.3) + 2, h * (i ? 0.17 : 0.26), { align: "center", colour: "#fbe0a0", weight: 700 });
      text(c, l, w / 2, h * (0.22 + i * 0.3), h * (i ? 0.17 : 0.26), { align: "center", colour: "#9a6a18", weight: 700 });
    }
  } }), 0.08, 0.036, 0, 0.0092, 0, { rx: -Math.PI / 2 });
}

/** Pallet racking along x: `bays` of 2.7 m, load beams at the given heights. Facing both ways, 1.05 deep, foot at y = 0. */
export function racking(k: Kit, bays: number, levels: readonly number[], h: number, name = "A") {
  const [bay, d] = [2.7, 1.05];
  const blue = "paint#1f4b8c";
  for (let i = 0; i <= bays; i++) {
    const x = i * bay;
    for (const s of [-1, 1]) {
      const z = s * (d / 2 - 0.045);
      // Open back channel with its rows of slots.
      k.box(blue, 0.1, h, 0.008, x, 0, z + s * 0.036, { bevel: 0.002 });
      for (const e of [-1, 1]) k.box(blue, 0.008, h, 0.075, x + e * 0.046, 0, z, { bevel: 0.002 });
      for (let y = 0.15; y < Math.min(h, 3.4); y += 0.075) for (const e of [-1, 1]) k.box("rubber#0b1220", 0.013, 0.03, 0.001, x + e * 0.024, y, z + s * 0.0405, { bevel: 0 });
      k.box("steel", 0.16, 0.008, 0.14, x, 0, z, { bevel: 0.002 });
      for (const e of [-1, 1]) k.cyl("steel", 0.009, 0.02, x + e * 0.062, 0.008, z, { sides: 6 });
      k.box("paint#d9ad12", 0.13, 0.42, 0.012, x, 0.01, z + s * 0.062, { bevel: 0.004 });
    }
    const n = Math.floor((h - 0.4) / 0.62);
    for (let j = 0; j < n; j++) {
      const [y0, y1] = [0.25 + j * 0.62, 0.25 + (j + 1) * 0.62];
      const [z0, z1] = j % 2 ? [d / 2 - 0.05, -d / 2 + 0.05] : [-d / 2 + 0.05, d / 2 - 0.05];
      k.pipe(blue, [[x, y0, z0], [x, y1, z1]], 0.018, { sides: 8 });
    }
  }
  for (let i = 0; i < bays; i++)
    for (const [l, y] of levels.entries())
      for (const s of [-1, 1]) {
        const x = (i + 0.5) * bay;
        const z = s * (d / 2 - 0.03);
        k.box("paint#d4581a", bay - 0.1, 0.115, 0.045, x, y - 0.115, z, { bevel: 0.006 });
        for (const e of [-1, 1]) {
          k.box("paint#b9480f", 0.012, 0.2, 0.06, x + e * (bay / 2 - 0.056), y - 0.17, z, { bevel: 0.002 });
          k.cyl("steel", 0.006, 0.01, x + e * (bay / 2 - 0.056), y - 0.03, z + s * 0.034, { axis: "z", sides: 8 });
        }
        k.print(plateKey(`${name} ${String(i + 1).padStart(2, "0")} ${"ABCDE"[l + 1]}`, 0.22, 0.06, "#f2d21b", "#15181b"), 0.22, 0.06, x - 0.7, y - 0.057, z + s * 0.0235, { ry: s > 0 ? 0 : Math.PI });
      }
}
