import type { Kit } from "../kit";

const RAIL = "paint#d8a512";

/** Rolling work platform along x, deck `w` x `d` at height `y`, a ladder at its left end; the long side at `gap` (+1 is +z) has no rail. */
export function platform(k: Kit, w: number, d: number, y: number, gap: 1 | -1) {
  for (const x of [-w / 2 + 0.06, w / 2 - 0.06]) for (const z of [-d / 2 + 0.06, d / 2 - 0.06]) {
    k.box(RAIL, 0.08, y - 0.18, 0.08, x, 0.18, z, { bevel: 0.006 });
    k.cyl("rubber", 0.09, 0.05, x, 0.09, z, { axis: "x", sides: 20 });
  }
  for (const z of [-d / 2 + 0.06, d / 2 - 0.06]) {
    k.pipe(RAIL, [[-w / 2, 0.5, z], [w / 2, y - 0.2, z]], 0.025, { sides: 10 });
    k.pipe(RAIL, [[w / 2, 0.5, z], [-w / 2, y - 0.2, z]], 0.025, { sides: 10 });
  }
  k.box("tread#9a9ea0", w, 0.05, d, 0, y - 0.05, 0, { bevel: 0.006 });
  const post = (x: number, z: number) => k.cyl(RAIL, 0.02, 1.1, x, y, z, { sides: 12 });
  for (const h of [0.55, 1.1])
    k.pipe(RAIL, [[-w / 2, y + h, gap * (d / 2)], [-w / 2, y + h, -gap * (d / 2)], [w / 2, y + h, -gap * (d / 2)], [w / 2, y + h, gap * (d / 2)]], 0.019, { sides: 12, bend: 0.05 });
  k.box(RAIL, w, 0.12, 0.012, 0, y, -gap * (d / 2), { bevel: 0.002 });
  for (let x = -w / 2; x <= w / 2 + 0.01; x += w / Math.ceil(w / 1.6)) post(x, -gap * (d / 2));
  for (const x of [-w / 2, w / 2]) post(x, gap * (d / 2));
  for (let r = 0.3; r < y; r += 0.28) k.cyl("alu", 0.014, 0.5, -w / 2 - 0.12, r, 0, { axis: "z", sides: 10 });
  for (const z of [-0.25, 0.25]) k.pipe("alu", [[-w / 2 - 0.12, 0.05, z], [-w / 2 - 0.12, y + 0.9, z], [-w / 2 + 0.2, y + 0.9, z]], 0.02, { bend: 0.15, sides: 12 });
}

/** Tool chest on wheels, front to +z; drawer number `open` (0 the lowest) is pulled out, -1 for none. */
export function toolChest(k: Kit, colour = "#a81b1b", open = 3) {
  for (const x of [-0.32, 0.32]) for (const z of [-0.18, 0.18]) k.cyl("rubber", 0.06, 0.03, x, 0.06, z, { axis: "x", sides: 18 });
  k.box(`gloss${colour}`, 0.74, 0.86, 0.46, 0, 0.12, 0, { bevel: 0.008 });
  k.box("mat", 0.74, 0.02, 0.46, 0, 0.98, 0, { bevel: 0.004 });
  let y = 0.15;
  for (const [i, h] of [0.2, 0.15, 0.12, 0.09, 0.09, 0.075].entries()) {
    const out = i === open ? 0.26 : 0;
    k.box(`gloss${colour}`, 0.68, h - 0.008, 0.02, 0, y, 0.236 + out, { bevel: 0.003 });
    k.box("alu", 0.64, 0.016, 0.018, 0, y + h - 0.03, 0.25 + out, { bevel: 0.004 });
    if (out) {
      const mid = 0.23 + out / 2;
      k.box(`gloss${colour}`, 0.66, 0.012, out, 0, y, mid, { bevel: 0.002 });
      for (const s of [-1, 1]) k.box(`gloss${colour}`, 0.012, h - 0.02, out, s * 0.325, y, mid, { bevel: 0.002 });
      // Spanners laid out by size in foam.
      k.box("rubber#1c2b45", 0.63, 0.01, out - 0.03, 0, y + 0.012, mid, { bevel: 0.002 });
      for (let n = 0; n < 9; n++) {
        const [x, l] = [-0.27 + n * 0.066, 0.1 + n * 0.012];
        k.box("chrome", 0.009 + n * 0.0008, 0.005, l, x, y + 0.022, mid, { bevel: 0.0015 });
        for (const e of [-1, 1]) k.cyl("chrome", 0.009 + n * 0.0014, 0.006, x, y + 0.0215, mid + (e * l) / 2, { sides: 12, bevel: 0.001 });
      }
    }
    y += h;
  }
}
