import type { Kit } from "../kit";
import { drawnKey } from "../prints";
import { text } from "../signs";

/** Van body for models.ts `truckChassis`, rear doors folded back: 2.42 wide outside, bed 1.16 above the road, rear end at z = -3.88. */
export function truckBody(k: Kit) {
  const [w, h, z0, z1, y] = [2.42, 2.4, -3.88, 1.9, 1.02];
  const l = z1 - z0;
  const mid = (z0 + z1) / 2;
  k.box("paint#3a3e41", w, 0.12, l, 0, y, mid, { bevel: 0.006 });
  k.box("timber#6f5a3c", w - 0.12, 0.02, l - 0.08, 0, y + 0.12, mid, { bevel: 0 });
  for (const s of [-1, 1]) {
    k.box("paint#e9eae7", 0.045, h - 0.1, l, s * (w / 2 - 0.022), y + 0.1, mid, { bevel: 0.006 });
    for (const r of [0, 1]) k.box("alu#b9bdbf", 0.055, 0.07, l + 0.01, s * (w / 2 - 0.024), y + 0.06 + r * (h - 0.13), mid, { bevel: 0.008 });
    for (let z = z0 + 0.5; z < z1; z += 0.6) k.box("alu#aeb2b4", 0.02, h - 0.2, 0.05, s * (w / 2 - 0.055), y + 0.14, z, { bevel: 0.003 });
    for (const t of [0.75, 1.35]) k.box("steel", 0.014, 0.05, l - 0.2, s * (w / 2 - 0.072), y + t, mid, { bevel: 0.002 });
    k.box("alu#b9bdbf", 0.07, h, 0.06, s * (w / 2 - 0.035), y, z0 + 0.03, { bevel: 0.006 });
    // Rear doors laid back along the sides.
    k.box("paint#e9eae7", 0.04, h - 0.16, w / 2 - 0.06, s * (w / 2 + 0.045), y + 0.09, z0 + w / 4 + 0.02, { bevel: 0.006 });
    k.cyl("steel", 0.014, h - 0.2, s * (w / 2 + 0.082), y + 0.11, z0 + w / 2 - 0.2, { sides: 12 });
    k.print(drawnKey("truck_mark", { w: 3.2, h: 0.95, pxPerM: 420, roughness: 0.35, draw: (c, pw, ph) => {
      c.fillStyle = "#e9eae7";
      c.fillRect(0, 0, pw, ph);
      text(c, "Harrow Freight", pw * 0.5, ph * 0.4, ph * 0.42, { align: "center", colour: "#1f5a4a", weight: 800, max: pw * 0.94 });
      text(c, "Regional collection and delivery", pw * 0.5, ph * 0.78, ph * 0.17, { align: "center", colour: "#3a4145", weight: 500 });
    } }), 3.2, 0.95, s * (w / 2 + 0.0015), y + 1.35, 0.1, { ry: (s * Math.PI) / 2 });
    k.box("gloss#8f1210", 0.24, 0.09, 0.03, s * 0.95, 0.86, z0 + 0.06, { bevel: 0.008 });
  }
  k.box("paint#e9eae7", w, h - 0.1, 0.05, 0, y + 0.1, z1 - 0.025, { bevel: 0.006 });
  k.box("paint#e4e5e2", w, 0.05, l, 0, y + h, mid, { bevel: 0.012 });
  k.box("paint#c9b03a", 1.9, 0.1, 0.05, 0, 0.62, z0 + 0.1, { bevel: 0.008 });
}
