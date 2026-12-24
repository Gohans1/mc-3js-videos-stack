import * as THREE from "three";

import { type Kit, polygon, roundRect } from "../kit";
import { airlineMark } from "../flights";
import { drawnKey, plateKey } from "../prints";
import { text } from "../signs";

/** A road wheel standing on the ground, its axle along x. */
export function wheel(k: Kit, r: number, w: number, x: number, z: number, hub = "#c9cbcc") {
  const profile: [number, number][] = [
    [r * 0.55, -w / 2],
    [r * 0.9, -w / 2],
    [r * 0.98, -w * 0.34],
    [r, -w * 0.2],
    [r, w * 0.2],
    [r * 0.98, w * 0.34],
    [r * 0.9, w / 2],
    [r * 0.55, w / 2],
  ];
  const disc: [number, number][] = [
    [0, -w * 0.3],
    [r * 0.3, -w * 0.32],
    [r * 0.5, -w * 0.18],
    [r * 0.57, -w * 0.46],
    [r * 0.57, w * 0.46],
    [r * 0.5, w * 0.18],
    [r * 0.3, w * 0.32],
    [0, w * 0.3],
  ];
  k.with(new THREE.Matrix4().makeRotationZ(-Math.PI / 2).setPosition(x, r, z), () => {
    k.lathe("rubber#1b1c1d", profile, 0, 0, 0, { sides: 32 });
    k.lathe(`paint${hub}`, disc, 0, 0, 0, { sides: 32 });
    for (const s of [-1, 1])
      for (let i = 0; i < 6; i++) k.cyl("steel", r * 0.045, 0.012, Math.cos(i * 1.047) * r * 0.22, s * w * 0.32 - 0.006, Math.sin(i * 1.047) * r * 0.22, { sides: 6 });
  });
}

/** Baggage cart, 2.9 x 1.45 m deck, towed towards +x; covered carts have a roof and curtains tied up. */
export function baggageCart(k: Kit, opts: { covered?: boolean; colour?: string; number?: number } = {}) {
  const colour = opts.colour ?? "#d9a514";
  const [L, W] = [2.9, 1.45];
  const deck = 0.52;
  for (const s of [-1, 1]) {
    k.box(`paint${colour}`, L, 0.1, 0.06, 0, deck - 0.1, s * (W / 2 - 0.03), { bevel: 0.006 });
    k.box(`paint${colour}`, 0.06, 0.1, W, s * (L / 2 - 0.03), deck - 0.1, 0, { bevel: 0.006 });
  }
  k.box("tread", L - 0.1, 0.012, W - 0.1, 0, deck - 0.012, 0, { bevel: 0.002 });
  for (const x of [-1, 0, 1]) k.box("paint#2c3033", 0.06, 0.08, W - 0.1, x * 0.95, deck - 0.09, 0);
  for (const sx of [-1, 1]) {
    k.box("paint#2c3033", 0.08, 0.08, W - 0.2, sx * 0.95, 0.17, 0);
    k.box("paint#2c3033", 0.3, 0.2, 0.3, sx * 0.95, 0.24, 0);
    for (const sz of [-1, 1]) k.at(sx * 0.95, 0, sz * (W / 2 - 0.14), Math.PI / 2, () => wheel(k, 0.2, 0.12, 0, 0));
  }
  k.pipe("paint#2c3033", [[1.0, 0.3, 0.2], [2.05, 0.3, 0], [1.0, 0.3, -0.2]], 0.025, { bend: 0.05 });
  k.cyl("steel", 0.045, 0.03, 2.08, 0.285, 0, { sides: 18 });
  k.box("steel", 0.16, 0.05, 0.07, -L / 2 - 0.06, 0.29, 0);
  k.cyl("steel", 0.014, 0.12, -L / 2 - 0.1, 0.29, 0, { sides: 12 });
  const top = opts.covered ? 1.95 : 1.55;
  for (const s of [-1, 1]) {
    const x = s * (L / 2 - 0.04);
    k.pipe("paint#8d9498", [[x, deck, -W / 2 + 0.05], [x, top, -W / 2 + 0.05], [x, top, W / 2 - 0.05], [x, deck, W / 2 - 0.05]], 0.021, { bend: 0.12 });
    for (const y of [0.78, 1.05, 1.32]) k.pipe("paint#8d9498", [[x, y, -W / 2 + 0.05], [x, y, W / 2 - 0.05]], 0.012);
    for (const z of [-0.35, 0, 0.35]) k.pipe("paint#8d9498", [[x, deck, z], [x, top, z]], 0.01);
    for (const e of [-1, 1]) k.box("gloss#a3141a", 0.006, 0.05, 0.12, x + s * 0.034, deck - 0.075, e * (W / 2 - 0.16));
  }
  if (opts.covered) {
    const roof = new THREE.Shape();
    roof.moveTo(-W / 2 - 0.02, 0);
    roof.quadraticCurveTo(0, 0.16, W / 2 + 0.02, 0);
    roof.lineTo(W / 2 + 0.02, 0.03);
    roof.quadraticCurveTo(0, 0.19, -W / 2 - 0.02, 0.03);
    k.extrude("paint#c9cbc8", roof, L + 0.06, { bevel: 0.003, matrix: new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0, 1.95, 0) });
    for (const s of [-1, 1]) {
      for (let i = 0; i < 2; i++)
        k.pipe("fabric#2f4a63", [[-L / 2 + 0.1 + (i * L) / 2, 1.9, s * (W / 2 + 0.03)], [(i * L) / 2 - 0.1, 1.9, s * (W / 2 + 0.03)]], 0.055, { sides: 10 });
      for (const x of [-L / 2 + 0.05, 0, L / 2 - 0.05]) k.pipe("paint#8d9498", [[x, deck, s * (W / 2 - 0.02)], [x, 1.97, s * (W / 2 - 0.02)]], 0.017);
    }
  }
  const number = plateKey(`C ${opts.number ?? 214}`, 0.3, 0.08, colour, "#16181a");
  for (const s of [-1, 1]) {
    k.print("print_redwhite", 0.5, 0.05, L / 2 - 0.35, deck - 0.05, s * (W / 2 + 0.001), { ry: s > 0 ? 0 : Math.PI });
    k.print(number, 0.3, 0.08, -L / 2 + 0.4, deck - 0.05, s * (W / 2 + 0.001), { ry: s > 0 ? 0 : Math.PI });
  }
}

/** LD3 / AKE container, IATA outline: base 1.562 x 1.534, full width 2.007, height 1.626. The slanted wing is on +x. */
export const LD3 = { base: 1.562, full: 2.007, height: 1.626, depth: 1.534, notch: 0.51 } as const;

const ULD_BADGE = () => drawnKey("uld_badge", { w: 0.5, h: 0.3, pxPerM: 1000, roughness: 0.45, draw: airlineMark("Cargo") });
const ULD_PLATE = () =>
  drawnKey("uld_plate", { w: 0.16, h: 0.1, pxPerM: 2000, roughness: 0.4, draw: (c, w, h) => {
    c.fillStyle = "#e9e8e2";
    c.fillRect(0, 0, w, h);
    c.fillStyle = "#b3221c";
    c.fillRect(0, 0, w, h * 0.22);
    text(c, "MAX GROSS  1588 KG", w / 2, h * 0.12, h * 0.13, { align: "center" });
    for (const [i, l] of ["TARE  82 KG", "VOL  4.3 M3", "CLOSE DOOR BEFORE MOVING"].entries()) text(c, l, w * 0.06, h * (0.38 + i * 0.21), h * 0.13, { colour: "#1b1f22", max: w * 0.88 });
  } });

export function uldContainer(k: Kit, opts: { code?: string; open?: boolean } = {}) {
  const { base, full, height: H, depth: D, notch } = LD3;
  const [x0, x1, x2] = [-base / 2, base / 2, -base / 2 + full];
  const sheet = "alu#c2c5c7";
  const edge = "alu#aeb1b3";
  const side = polygon([[x0, 0.1], [x1, 0.1], [x2, notch], [x2, H], [x0, H]]);
  for (const s of opts.open ? [-1] : [-1, 1]) k.extrude(sheet, side, 0.004, { bevel: 0, matrix: new THREE.Matrix4().setPosition(0, 0, s * (D / 2 - 0.02)) });
  k.box(sheet, 0.004, H - 0.1, D - 0.04, x0 + 0.004, 0.1, 0, { bevel: 0 });
  k.box(sheet, 0.004, H - notch, D - 0.04, x2 - 0.004, notch, 0, { bevel: 0 });
  k.box(sheet, full, 0.004, D - 0.04, x0 + full / 2, H - 0.004, 0, { bevel: 0 });
  const wing = Math.hypot(x2 - x1, notch - 0.1);
  k.with(new THREE.Matrix4().makeRotationZ(Math.atan2(notch - 0.1, x2 - x1)).setPosition(x1, 0.1, 0), () => k.box(sheet, wing, 0.004, D - 0.04, wing / 2, 0, 0, { bevel: 0 }));
  k.box("alu#a9acae", base + 0.02, 0.1, D, 0, 0, 0, { bevel: 0.012 });
  const outline = [[x0, 0.1], [x1, 0.1], [x2, notch], [x2, H], [x0, H]] as const;
  const code = plateKey(opts.code ?? "AKE 40817 NW", 0.9, 0.12, "#c5c8ca", "#17202b");
  for (const s of [-1, 1]) {
    const z = s * (D / 2 - 0.02);
    for (let i = 0; i < 5; i++) {
      const a = outline[i]!;
      const b = outline[(i + 1) % 5]!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      k.with(new THREE.Matrix4().makeRotationZ(Math.atan2(b[1] - a[1], b[0] - a[0])).setPosition(a[0], a[1], z), () => {
        k.box(edge, l + 0.02, 0.05, 0.035, l / 2, -0.012, 0, { bevel: 0.006 });
        for (let x = 0.05; x < l; x += 0.075) k.cyl("alu#8f9294", 0.005, 0.004, x, 0.012, s * 0.02, { axis: "z", sides: 8 });
      });
    }
    if (opts.open && s > 0) continue;
    for (const x of [-0.26, 0.3]) k.box(edge, 0.05, H - 0.14, 0.02, x, 0.12, z + s * 0.008, { bevel: 0.004 });
    k.print(code, 0.9, 0.12, 0.02, 1.36, z + s * 0.024, { ry: s > 0 ? 0 : Math.PI });
    k.print(ULD_BADGE(), 0.5, 0.3, 0.02, 0.98, z + s * 0.024, { ry: s > 0 ? 0 : Math.PI });
    k.print(ULD_PLATE(), 0.16, 0.1, s * -0.5, 0.62, z + s * 0.0026, { ry: s > 0 ? 0 : Math.PI });
    // Patches riveted over old forklift holes, and the scrapes round them.
    for (const [px, py, pw, ph] of [[-0.52, 0.3, 0.2, 0.16], [0.62, 1.02, 0.16, 0.22]] as const) {
      k.box("alu#d0d3d4", pw, ph, 0.0025, px * s, py, z + s * 0.003, { rz: 0.03 * s, bevel: 0.0008 });
      for (const cx of [-1, 1]) for (const cy of [-1, 0, 1]) k.cyl("alu#8f9294", 0.004, 0.003, px * s + cx * (pw / 2 - 0.014), py + ph / 2 + cy * (ph / 2 - 0.014), z + s * 0.005, { axis: "z", sides: 8 });
    }
  }
  if (opts.open) {
    // Fabric door rolled up under the top edge, with its straps.
    k.pipe("fabric#36597a", [[x0 + 0.06, H - 0.08, D / 2 + 0.03], [x2 - 0.06, H - 0.08, D / 2 + 0.03]], 0.06, { sides: 14 });
    for (const x of [x0 + 0.3, 0.1, x2 - 0.35]) k.box("fabric#c8a21a", 0.04, 0.16, 0.006, x, H - 0.17, D / 2 + 0.094, { bevel: 0.001 });
  }
}

/** Low roller dolly for one container, towed towards +z. The container's underside sits at y = 0.49. */
export function uldDolly(k: Kit) {
  const [W, L] = [2.2, 1.75];
  for (const s of [-1, 1]) {
    k.box("paint#d9a514", 0.08, 0.12, L, s * (W / 2 - 0.04), 0.34, 0, { bevel: 0.006 });
    k.box("paint#d9a514", W, 0.12, 0.08, 0, 0.34, s * (L / 2 - 0.04), { bevel: 0.006 });
  }
  k.box("paint#2c3033", W - 0.2, 0.02, L - 0.2, 0, 0.36, 0);
  for (let i = 0; i < 12; i++) k.cyl("steel", 0.028, W - 0.2, 0, 0.462, -L / 2 + 0.14 + i * 0.134, { axis: "x", sides: 14 });
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      wheel(k, 0.17, 0.11, sx * (W / 2 - 0.2), sz * 0.55);
      k.box("paint#b01c1c", 0.05, 0.1, 0.14, sx * (W / 2 - 0.03), 0.45, sz * (L / 2 - 0.2), { bevel: 0.006 });
    }
  k.pipe("paint#2c3033", [[0, 0.32, L / 2], [0, 0.3, L / 2 + 0.9]], 0.03);
  k.cyl("steel", 0.05, 0.03, 0, 0.285, L / 2 + 0.93, { sides: 18 });
}

export function chock(k: Kit) {
  k.extrude("rubber#17181a", polygon([[-0.13, 0], [0.13, 0], [0.03, 0.15], [-0.03, 0.15]]), 0.3, { bevel: 0.01 });
  k.extrude("paint#dda514", roundRect(0.05, 0.06, 0.01), 0.02, { matrix: new THREE.Matrix4().setPosition(0, 0.06, 0.15) });
}

export function cone(k: Kit) {
  k.box("rubber#c94a12", 0.36, 0.025, 0.36, 0, 0, 0, { bevel: 0.01 });
  k.lathe("plastic#e2571a", [[0.14, 0.024], [0.125, 0.04], [0.03, 0.7], [0.024, 0.715], [0, 0.715]], 0, 0, 0, { sides: 30 });
  for (const [y, h] of [[0.3, 0.1], [0.5, 0.075]] as const)
    k.lathe("paint#ecece8", [[0.129 - y * 0.1435, y], [0.129 - (y + h) * 0.1435, y + h]], 0, 0, 0, { sides: 30 });
}
