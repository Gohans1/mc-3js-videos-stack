import type { Stage } from "../area";
import { plateKey } from "../prints";
import { panel, screen, text } from "../signs";
import { serviceDoor } from "./building";
import { taskChair } from "./security";

/** Pick-up office in a corner of the cargo shed, x from 0: customers stand at z > counter, the clerk behind it. */
export const OFFICE = { x1: 6.4, z0: 19.6, counter: 25.2, h: 2.9 } as const;

/** Glazed office up to the shed's landside wall at z = depth. */
export function cargoOffice(stage: Stage, depth: number) {
  const k = stage.kit;
  const { x1, z0, counter, h } = OFFICE;
  const z1 = depth - 0.12;
  k.floor("carpet#5d666e", 0.12, z0, x1, counter, 0.004);
  k.floor("terrazzo#b8b5ab", 0.12, counter, x1, z1, 0.004);
  // Outer walls: solid to 1, glass to 2.2, solid above; a door to the shed in the long one.
  const wallTo = (xa: number, za: number, xb: number, zb: number, door?: number) => {
    const l = Math.hypot(xb - xa, zb - za);
    const panes: (readonly [number, number])[] = door ? [[0.5, door - 0.6], [door + 0.6, l - 0.5]] : [[0.5, l - 0.5]];
    k.wall("wall#d8d6cd", xa, za, xb, zb, 0, h, 0.1, [...panes.map(([u0, u1]) => ({ u0, u1, v0: 1, v1: 2.2 })), ...(door ? [{ u0: door - 0.48, u1: door + 0.48, v0: 0, v1: 2.1 }] : [])]);
    k.at(xa, 0, za, -Math.atan2(zb - za, xb - xa), () => {
      for (const [a, b] of panes) {
        const n = Math.max(1, Math.round((b - a) / 1.3));
        k.box("glass#d6e8e4", b - a, 1.2, 0.01, (a + b) / 2, 1, 0, { bevel: 0 });
        for (const y of [1, 2.16]) k.box("alu#b9bdbe", b - a, 0.04, 0.12, (a + b) / 2, y, 0, { bevel: 0.003 });
        for (let i = 0; i <= n; i++) k.box("alu#b9bdbe", 0.04, 1.2, 0.12, a + ((b - a) * i) / n, 1, 0, { bevel: 0.003 });
      }
    });
  };
  wallTo(0.12, z0, x1, z0);
  wallTo(x1, z0, x1, z1, 2.2);
  k.at(x1, 0, z0 + 2.2, Math.PI / 2, () => serviceDoor(k, 0, 0, { w: 0.92, colour: "#33658f", vision: true }));
  k.floor("wall#d9d8d2", 0, z0, x1, z1, h, true);
  k.box("corrugated#b9bcba", x1 + 0.1, 0.04, z1 - z0, x1 / 2, h + 0.01, (z0 + z1) / 2, { bevel: 0 });
  for (const x of [1.7, 4.7])
    for (const z of [21.3, 23.7, 27.6]) {
      k.box("paint#e8e8e4", 1.2, 0.012, 0.3, x, h - 0.012, z, { bevel: 0.002 });
      k.box("glow26#fff8ee", 1.16, 0.006, 0.26, x, h - 0.016, z, { bevel: 0 });
    }
  // Counter with a glass screen and a pass-through.
  const cw = x1 - 0.9;
  k.box("wood#8f7a5a", cw, 1.0, 0.5, cw / 2 + 0.12, 0, counter, { bevel: 0.004 });
  k.box("laminate#d9d7cf", cw + 0.04, 0.045, 0.72, cw / 2 + 0.12, 1.0, counter + 0.03, { bevel: 0.01 });
  k.box("steel", cw, 0.12, 0.006, cw / 2 + 0.12, 0, counter + 0.253, { bevel: 0.001 });
  for (const [a, b] of [[0.14, 1.7], [2.7, cw + 0.1]] as const) {
    k.box("glass#d6e8e4", b - a, 0.95, 0.01, (a + b) / 2, 1.09, counter, { bevel: 0.001 });
    for (const x of [a + 0.03, b - 0.03]) k.box("alu#b9bdbe", 0.03, 1.0, 0.05, x, 1.045, counter, { bevel: 0.003 });
  }
  k.box("steel", 0.9, 0.012, 0.4, 2.2, 1.045, counter + 0.04, { bevel: 0.003 });
  clerkSide(stage);
  // Public side: sign, notices, bench.
  k.print(plateKey(["Cargo collection", "Show photo ID and air waybill"], 2.4, 0.42, "#16304f", "#ffffff"), 2.4, 0.42, 3, 2.42, counter + 0.02);
  k.box("wood#8f7a5a", 1.6, 0.05, 0.4, 4.9, 0.42, z1 - 0.33, { bevel: 0.01 });
  for (const x of [4.25, 5.55]) k.box("steel", 0.05, 0.42, 0.34, x, 0, z1 - 0.33, { bevel: 0.004 });
  const notice = (colour: string, title: string, lines: readonly string[], z: number) =>
    stage.add(panel(0.3, 0.42, (c, w, h2) => {
      c.fillStyle = "#f3f1ea";
      c.fillRect(0, 0, w, h2);
      c.fillStyle = colour;
      c.fillRect(0, 0, w, h2 * 0.16);
      text(c, title, w / 2, h2 * 0.085, h2 * 0.06, { align: "center", max: w * 0.92 });
      for (const [i, l] of lines.entries()) text(c, l, w * 0.07, h2 * (0.26 + i * 0.09), h2 * 0.04, { colour: "#23282c", weight: 400, max: w * 0.88 });
    }, { x: 0.14, y: 1.55, z, ry: Math.PI / 2 }, { pxPerM: 1500 }));
  notice("#b3221c", "DANGEROUS GOODS", ["Declare every item.", "Batteries, aerosols, paint", "and gas cylinders need", "a signed declaration."], 27.4);
  notice("#16304f", "OPENING HOURS", ["Monday to Friday 06 - 22", "Saturday 08 - 18", "Sunday closed", "", "Valuables by appointment"], 27.85);
  k.print(plateKey("Cargo office", 1.8, 0.32, "#16304f", "#ffffff"), 1.8, 0.32, x1 + 0.056, 2.55, z0 + 5, { ry: Math.PI / 2 });
}

/** Desk, chair, screen, waybill printer and files behind the counter. */
function clerkSide(stage: Stage) {
  const k = stage.kit;
  const { z0, counter } = OFFICE;
  k.box("laminate#c9c6bb", 1.9, 0.03, 0.75, 1.9, 0.74, counter - 0.75, { bevel: 0.006 });
  for (const x of [1.0, 2.8]) k.box("steel#8b9092", 0.05, 0.74, 0.6, x, 0, counter - 0.75, { bevel: 0.004 });
  k.at(2.1, 0, counter - 1.55, 0.3, () => taskChair(k));
  k.box("plastic#1b1d1f", 0.52, 0.32, 0.03, 1.5, 0.93, counter - 0.6, { bevel: 0.008, ry: 0.1 });
  k.box("plastic#1b1d1f", 0.06, 0.18, 0.04, 1.5, 0.78, counter - 0.56, { bevel: 0.004 });
  k.box("plastic#1b1d1f", 0.24, 0.012, 0.18, 1.5, 0.77, counter - 0.58, { bevel: 0.003 });
  k.box("plastic#26292c", 0.44, 0.02, 0.14, 1.5, 0.77, counter - 0.88, { bevel: 0.005 });
  const rows = [["VAL", "In cage"], ["GEN", "Rack B 03"], ["VAL", "In cage"], ["PER", "Rack A 01"], ["DGR", "Dock 3"], ["GEN", "Rack C 05"], ["GEN", "Rack A 02"], ["PER", "Cool store"], ["GEN", "Dock 1"]] as const;
  stage.add(screen(0.49, 0.29, (c, w, h) => {
    c.fillStyle = "#e9ecee";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#16304f";
    c.fillRect(0, 0, w, h * 0.12);
    text(c, "Northway Cargo   Release to consignee", w * 0.02, h * 0.065, h * 0.055);
    for (const [i, [kind, place]] of rows.entries()) {
      const y = h * (0.17 + i * 0.085);
      if (i === 2) {
        c.fillStyle = "#ffe9a8";
        c.fillRect(0, y, w, h * 0.085);
      }
      for (const [j, t] of [`417-20${93 - i} 88${41 + i * 3}`, kind, `${4 + i * 3} pcs`, place].entries()) text(c, t, w * (0.03 + j * 0.25), y + h * 0.045, h * 0.048, { colour: "#1a2127", weight: i === 2 ? 700 : 400 });
    }
  }, { x: 1.5 - 0.0017, y: 1.09, z: counter - 0.6166, ry: Math.PI + 0.1 }, { lit: 0.9, pxPerM: 2200 }).mesh);
  k.box("plastic#d4d5d0", 0.44, 0.24, 0.38, 2.55, 0.77, counter - 0.72, { bevel: 0.02 });
  k.box("plastic#2a2d30", 0.4, 0.05, 0.02, 2.55, 0.9, counter - 0.918, { bevel: 0.006 });
  stage.piece("Printed waybill", (p) => p.print("print_waybill", 0.21, 0.297, 0, 0, 0, { rx: -Math.PI / 2, ry: Math.PI }), [2.55, 0.905, counter - 0.98]);
  for (let i = 0; i < 4; i++) {
    k.box("paint#7f878b", 0.46, 1.32, 0.6, 0.6 + i * 0.47, 0, z0 + 0.38, { bevel: 0.005 });
    for (let j = 0; j < 4; j++) {
      k.box("paint#8b9397", 0.43, 0.31, 0.012, 0.6 + i * 0.47, 0.03 + j * 0.322, z0 + 0.686, { bevel: 0.004 });
      k.box("steel", 0.12, 0.015, 0.02, 0.6 + i * 0.47, 0.24 + j * 0.322, z0 + 0.7, { bevel: 0.003 });
    }
  }
  for (let i = 0; i < 15; i++) k.box(`plastic${["#22364f", "#7b2320", "#2b2e31", "#3d5c3f"][(i * 7) % 4]}`, 0.07, 0.31, 0.28, 0.45 + i * 0.076, 1.32, z0 + 0.36, { bevel: 0.004, rz: i === 9 ? 0.12 : 0 });
}
