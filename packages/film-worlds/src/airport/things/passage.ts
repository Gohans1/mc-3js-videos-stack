import type { Kit, Mat } from "../kit";
import { drawnKey } from "../prints";
import { linearLamp, skirting } from "./building";

const MATT = drawnKey("matt_glass", { w: 1.44, h: 2.1, lit: 1.05, pxPerM: 180, draw: (c, w, h) => {
  const g = c.createLinearGradient(0, 0, 0, h);
  for (const [at, colour] of [[0, "#e9f0f1"], [0.45, "#dbe5e6"], [0.8, "#b9c6c6"], [1, "#98a6a5"]] as const) g.addColorStop(at, colour);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.fillStyle = "rgba(255,255,255,0.35)";
  for (let y = 0; y < 14; y++) c.fillRect(0, h * (0.52 + y * 0.013), w, h * 0.006);
} });

export function passage(k: Kit, w: number, h: number, opts: { run?: number; wings?: readonly [number, number]; floor?: Mat; joint?: number } = {}) {
  const run = opts.run ?? 1.2;
  const [left, right] = opts.wings ?? [6, 6];
  const floor = opts.floor ?? "terrazzo#c9c7c1";
  const wall = "wall#d8d6cf";
  const [x0, x1, back] = [-w / 2 - left, w / 2 + right, -run - 3.4];
  k.floor(floor, -w / 2, -run, w / 2, 0, 0);
  k.floor(floor, x0, back, x1, -run, 0);
  k.floor("paint#e3e2dd", -w / 2, -run, w / 2, 0, h, true);
  k.floor("paint#e3e2dd", x0, back, x1, -run, h, true);
  for (let x = Math.ceil(x0); x < x1; x += opts.joint ?? 1.2) k.box("rubber#807e78", 0.004, 0.0012, 3.4, x, -0.0004, -run - 1.7, { bevel: 0 });
  for (const [s, reach] of [[-1, left], [1, right]] as const) {
    k.box(wall, 0.2, h, run, s * (w / 2 + 0.1), 0, -run / 2, { bevel: 0 });
    skirting(k, "steel", s * (w / 2 - 0.01), -run, s * (w / 2 - 0.01), 0, 0.12);
    if (reach > 0.2) {
      k.box(wall, reach - 0.2, h, 0.2, s * (w / 2 + 0.2 + (reach - 0.2) / 2), 0, -run + 0.1, { bevel: 0 });
      skirting(k, "steel", s * (w / 2), -run - 0.01, s * (w / 2 + reach), -run - 0.01, 0.12);
    }
    const end = s * (w / 2 + reach);
    k.box(wall, 0.2, h, 3.6, end + s * 0.1, 0, -run - 1.7, { bevel: 0 });
    k.at(end - s * 0.01, 0, -run - 1.7, (-s * Math.PI) / 2, () => {
      for (const d of [-1, 1]) {
        k.print(MATT, 0.86, 2.1, d * 0.47, 1.12, 0.015);
        k.pipe("steel", [[d * 0.09, 0.8, 0.02], [d * 0.09, 0.8, 0.07], [d * 0.09, 1.4, 0.07], [d * 0.09, 1.4, 0.02]], 0.012, { bend: 0.03 });
        k.box("alu", 0.06, 2.24, 0.06, d * 0.95, 0, 0.02, { bevel: 0.004 });
      }
      k.box("alu", 0.05, 2.18, 0.04, 0, 0, 0.02, { bevel: 0.004 });
      k.box("alu", 1.96, 0.06, 0.06, 0, 2.18, 0.02, { bevel: 0.004 });
      k.box("steel", 1.84, 0.07, 0.03, 0, 0, 0.02, { bevel: 0.004 });
    });
  }
  const bays = Math.round((x1 - x0) / 1.5);
  const bay = (x1 - x0) / bays;
  k.box(wall, x1 - x0, h, 0.2, (x0 + x1) / 2, 0, back - 0.1, { bevel: 0 });
  for (let i = 0; i < bays; i++) k.print(MATT, bay - 0.05, 2.1, x0 + (i + 0.5) * bay, 1.6, back + 0.02);
  for (let i = 0; i <= bays; i++) k.box("alu", 0.055, 2.14, 0.07, Math.min(x1 - 0.03, Math.max(x0 + 0.03, x0 + i * bay)), 0.53, back + 0.03, { bevel: 0.004 });
  for (const y of [0.48, 2.64]) k.box("alu", x1 - x0, 0.06, 0.08, (x0 + x1) / 2, y, back + 0.03, { bevel: 0.004 });
  skirting(k, "steel", x0, back + 0.01, x1, back + 0.01, 0.12);
  k.pipe("steel", [[x0 + 0.1, 0.95, back + 0.12], [x1 - 0.1, 0.95, back + 0.12]], 0.021, { sides: 14 });
  for (let x = x0 + 0.5; x < x1; x += 1.5) k.pipe("steel", [[x, 0.89, back + 0.06], [x, 0.89, back + 0.12], [x, 0.94, back + 0.12]], 0.008, { bend: 0.02, sides: 8 });
  for (let x = x0 + 2; x < x1 - 1; x += 3.6) linearLamp(k, 2.4, x, h - 0.05, -run - 1.7, "x", 16);
}
