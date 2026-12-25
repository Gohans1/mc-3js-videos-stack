import * as THREE from "three";

import type { Kit } from "../kit";

/** Linear lamp in an aluminium channel, hung at its underside y, running along x or z. */
export function linearLamp(k: Kit, length: number, x: number, y: number, z: number, along: "x" | "z", radiance = 14, width = 0.09) {
  k.at(x, y, z, along === "x" ? 0 : Math.PI / 2, () => {
    k.box("alu", length, 0.07, width + 0.02, 0, 0.004, 0, { bevel: 0.004 });
    k.box(`glow${radiance}#fff6ea`, length - 0.02, 0.006, width, 0, 0, 0, { bevel: 0 });
  });
}

/** Recessed square panel lamp in a metal-tile ceiling; its face is at y. */
export function panelLamp(k: Kit, w: number, l: number, x: number, y: number, z: number, radiance = 9) {
  k.box("paint#e8e8e4", w + 0.04, 0.03, l + 0.04, x, y, z, { bevel: 0.006 });
  k.box(`glow${radiance}#fffaf0`, w - 0.04, 0.006, l - 0.04, x, y - 0.005, z, { bevel: 0 });
}

export function downlight(k: Kit, x: number, y: number, z: number, radiance = 30) {
  k.lathe("paint#e6e6e2", [[0.062, 0.03], [0.07, 0], [0.09, 0], [0.09, 0.006], [0.075, 0.03]], x, y - 0.004, z, { sides: 28 });
  // Flush with the ring's lip: any higher and the ceiling panel itself would cover the lamp.
  k.cyl(`glow${radiance}#fff1dd`, 0.066, 0.003, x, y - 0.004, z, { sides: 24 });
}

/** Door leaf set in a steel frame, facing +z, hung on its left. */
export function serviceDoor(k: Kit, x: number, z: number, opts: { w?: number; h?: number; colour?: string; y?: number; ry?: number; double?: boolean; vision?: boolean } = {}) {
  const w = opts.w ?? 0.95;
  const h = opts.h ?? 2.1;
  const colour = opts.colour ?? "#8b9196";
  k.at(x, opts.y ?? 0, z, opts.ry ?? 0, () => {
    const total = opts.double ? w * 2 : w;
    for (const s of [-1, 1]) k.box("paint#6f757a", 0.05, h + 0.05, 0.12, s * (total / 2 + 0.025), 0, 0, { bevel: 0.004 });
    k.box("paint#6f757a", total + 0.1, 0.05, 0.12, 0, h, 0, { bevel: 0.004 });
    for (const leaf of opts.double ? [-1, 1] : [0]) {
      const cx = (leaf * w) / 2;
      k.box(`paint${colour}`, w - 0.008, h - 0.012, 0.045, cx, 0.008, 0, { bevel: 0.003 });
      k.box("steel", w - 0.08, 0.2, 0.004, cx, 0.03, 0.024, { bevel: 0.001 });
      const side = leaf === -1 ? 1 : leaf === 1 ? -1 : 1;
      k.box("steel", 0.06, 0.22, 0.004, cx + side * (w / 2 - 0.08), 0.93, 0.024, { bevel: 0.002 });
      k.pipe("steel", [[cx + side * (w / 2 - 0.08), 1.03, 0.025], [cx + side * (w / 2 - 0.08), 1.03, 0.07], [cx + side * (w / 2 - 0.2), 1.03, 0.07]], 0.009, { bend: 0.02 });
      for (const y of [0.25, 1.05, 1.85]) k.cyl("steel", 0.008, 0.1, cx - side * (w / 2 + 0.002), y, 0.026, { sides: 10 });
      if (opts.vision) {
        k.box("rubber#141516", 0.17, 0.72, 0.006, cx + side * (w / 2 - 0.2), 1.2, 0.024, { bevel: 0.002 });
        k.box("glassDark#3b444a", 0.13, 0.68, 0.004, cx + side * (w / 2 - 0.2), 1.22, 0.028, { bevel: 0 });
      }
    }
    k.box("paint#33373b", 0.09, 0.13, 0.03, total / 2 + 0.2, 1.12, 0.05, { bevel: 0.008 });
    k.box("glow2#ff3a2a", 0.012, 0.006, 0.002, total / 2 + 0.2, 1.225, 0.066, { bevel: 0 });
  });
}

/** Skirting along a wall line, on the side the line's left hand points to. */
export function skirting(k: Kit, mat: string, x0: number, z0: number, x1: number, z1: number, h = 0.1, y = 0) {
  const length = Math.hypot(x1 - x0, z1 - z0);
  k.at((x0 + x1) / 2, y, (z0 + z1) / 2, -Math.atan2(z1 - z0, x1 - x0), () => k.box(mat, length, h, 0.012, 0, 0, 0, { bevel: 0.003 }));
}

/** Glass partition in slim posts along x, `panes` wide. */
export function glassScreen(k: Kit, length: number, h: number, pane = 1.2, foot = 0.04) {
  const n = Math.max(1, Math.round(length / pane));
  const w = length / n;
  for (let i = 0; i < n; i++) k.box("glass#d6e8e4", w - 0.012, h - foot, 0.012, -length / 2 + w * (i + 0.5), foot, 0, { bevel: 0.001 });
  k.box("alu", length, foot + 0.02, 0.04, 0, 0, 0, { bevel: 0.004 });
}

export function fireExtinguisher(k: Kit) {
  k.lathe("gloss#a5151a", [[0, 0], [0.07, 0], [0.078, 0.01], [0.078, 0.4], [0.068, 0.45], [0.03, 0.48], [0.022, 0.5], [0, 0.5]], 0, 0, 0, { sides: 28 });
  k.box("plastic#17181a", 0.03, 0.03, 0.13, 0, 0.52, 0.03, { bevel: 0.004 });
  k.box("plastic#17181a", 0.026, 0.012, 0.15, 0, 0.565, 0.04, { rx: -0.2, bevel: 0.003 });
  k.pipe("rubber", [[0.02, 0.51, 0], [0.09, 0.5, 0.02], [0.095, 0.3, 0.03], [0.09, 0.16, 0.03]], 0.009, { bend: 0.05 });
  k.cyl("alu", 0.018, 0.02, -0.03, 0.51, 0.01, { axis: "x", sides: 14 });
  k.box("paint#d9d9d4", 0.1, 0.13, 0.002, 0, 0.18, 0.0785, { bevel: 0 });
}

/** Three-stream litter station, front to +z. */
export function binStation(k: Kit, colours: readonly string[] = ["#3d4145", "#2f6f9f", "#4f7d3a"]) {
  const w = 0.42;
  for (const [i, colour] of colours.entries()) {
    const x = (i - (colours.length - 1) / 2) * w;
    k.box("steel", w - 0.006, 1.02, 0.45, x, 0.04, 0, { bevel: 0.01 });
    k.box(`paint${colour}`, w - 0.05, 0.2, 0.008, x, 0.8, 0.226, { bevel: 0.002 });
    k.box("rubber#0c0d0e", w - 0.16, 0.1, 0.01, x, 0.85, 0.228, { bevel: 0.002 });
    k.box("steel", w - 0.04, 0.68, 0.006, x, 0.08, 0.226, { bevel: 0.002 });
    k.cyl("chrome", 0.01, 0.012, x + w / 2 - 0.06, 0.6, 0.234, { axis: "z", sides: 14 });
  }
  k.box("rubber#17181a", w * colours.length - 0.04, 0.04, 0.4, 0, 0, 0);
}

export function domeCamera(k: Kit, x: number, y: number, z: number) {
  k.cyl("paint#e5e5e1", 0.075, 0.05, x, y - 0.05, z, { sides: 32, bevel: 0.008 });
  const dome = new THREE.SphereGeometry(0.055, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  k.geo("gloss#0c0d0f", dome, new THREE.Matrix4().setPosition(x, y - 0.05, z));
}

export function sprinkler(k: Kit, x: number, y: number, z: number) {
  k.cyl("chrome", 0.03, 0.006, x, y - 0.006, z, { sides: 20 });
  k.cyl("chrome", 0.007, 0.035, x, y - 0.04, z, { sides: 10 });
  k.cyl("chrome", 0.016, 0.002, x, y - 0.043, z, { sides: 14 });
}

