import * as THREE from "three";

import { type AreaSpec, type BuildOptions, OUTSIDE, Stage } from "../area";
import type { Kit } from "../kit";
import { plateKey } from "../prints";
import { panel, text } from "../signs";
import { domeCamera, fireExtinguisher, linearLamp, serviceDoor, skirting, sprinkler } from "../things/building";
import { baggageCart, cone, uldContainer, uldDolly } from "../things/carts";
import { clipboard, gloveBox, heapedCoat, notice, paperCup, radio, standMat, wasteBin, wornFloor } from "../things/clutter";
import { belt, beltCurve, chute, copies, holdScanner, Loop, loopRing, type P3, plates, polyline, ridingBags } from "../things/conveyor";
import { carton } from "../things/goods";
import { bag, BAGS, lyingBag } from "../things/luggage";
import { exitSign } from "../things/overhead";
import { steelTable, taskChair } from "../things/security";

export const BAGGAGE = { width: 48, depth: 32, height: 5.6, sorterY: 2.75, makeupY: 0.78 } as const;

export const BAGGAGE_SPEC: AreaSpec = {
  name: "baggage",
  room: { min: [0, 0, 0], max: [BAGGAGE.width, BAGGAGE.height, BAGGAGE.depth] },
  eye: [20, 1.8, 11],
  spacing: 2.2,
  air: 0.004,
  exposure: 3.1,
  live: { centre: [24, 2, 10], radius: 32 },
  outside: OUTSIDE,
};

const { width: W, depth: D, height: H, sorterY, makeupY } = BAGGAGE;
const sorter = new Loop(22, 17.5, 20, 3.4);
const carousel = new Loop(31, 7.2, 11, 1.75);
const LATERALS = [14.5, 18.5, 22.5] as const;
const TABLE = { x: 12.2, y: 0.78, bend: 1.5, z: 7.4 } as const;
const FEED = { x: 30.5, belt: 2.35, from: 13.5, edge: 11.6, foot: 9.62, low: 0.95 } as const;
const CHUTES = [TABLE.x, ...LATERALS, FEED.x] as const;
const WALKWAY = { from: 24.4, z: 12.55 } as const;

export async function baggage(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}) {
  const stage = new Stage();
  building(stage.kit);
  infeed(stage);
  await sorting(stage);
  await makeup(stage);
  handStation(stage);
  inspection(stage.kit);
  unclaimed(stage);
  signs(stage);
  inUse(stage);
  return stage.finish(renderer, BAGGAGE_SPEC, opts);
}

function building(k: Kit) {
  k.floor("concrete", 0, 0, W, D, 0);
  serviceRoad(k);
  k.wall("block#d6d5cd", 0, D, W, D, 0, H, 0.25);
  k.wall("block#d6d5cd", 0, 0, 0, D, 0, H, 0.25);
  k.wall("block#d6d5cd", W, 0, W, D, 0, H, 0.25);
  const doors = [4, 18, 32].map((u) => ({ u0: u, u1: u + 6, v0: 0, v1: 4 }));
  k.wall("block#d6d5cd", 0, 0, W, 0, 0, H, 0.25, doors);
  for (const d of doors) {
    const x = (d.u0 + d.u1) / 2;
    k.cyl("paint#8f9498", 0.24, 6.3, x, 4.3, 0.36, { axis: "x", sides: 24 });
    k.box("corrugated#b4b8ba", 6, 0.55, 0.03, x, 3.5, 0.16, { bevel: 0.002 });
    k.box("rubber#17181a", 6, 0.06, 0.05, x, 3.45, 0.16);
    for (const u of [d.u0, d.u1]) {
      const post = u + (u === d.u0 ? -0.35 : 0.35);
      k.box("steel#8d9295", 0.1, 4.1, 0.16, u, 0, 0.14, { bevel: 0.004 });
      k.box("paint#e0b010", 0.16, 1.1, 0.16, post, 0, 0.5, { bevel: 0.02 });
      for (let i = 0; i < 3; i++) k.box("rubber#17181a", 0.165, 0.12, 0.165, post, 0.2 + i * 0.32, 0.5, { bevel: 0.01 });
    }
  }
  skirting(k, "paint#53585c", 0, D - 0.13, W, D - 0.13, 0.9);
  skirting(k, "paint#53585c", 0.13, 0, 0.13, D, 0.9);
  frame(k);
  services(k);
  const line = (x: number, z: number, w: number, d: number, colour = "#d6ab13") => k.box(`paint${colour}`, w, 0.0016, d, x, 0, z, { bevel: 0 });
  for (const s of [-0.5, 0.5]) line((WALKWAY.from + W - 3) / 2, WALKWAY.z + s, W - 3 - WALKWAY.from, 0.1);
  for (let x = WALKWAY.from + 0.7; x < W - 3; x += 1.6) line(x, WALKWAY.z, 0.8, 0.35, "#4c8a58");
  for (const d of doors) for (const x of [d.u0 + 0.6, d.u1 - 0.6]) line(x, 1.6, 0.1, 3.2);
  k.at(0.16, 0.15, 13.6, Math.PI / 2, () => fireExtinguisher(k));
  serviceDoor(k, 44.5, D - 0.13, { ry: Math.PI, colour: "#7f8a92", double: true, vision: true });
  exitSign(k, 44.5, 2.32, D - 0.16, { ry: Math.PI });
  for (const [x, z] of [[8.6, 10.2], [24.6, 10.2], [40.6, 24], [16.6, 24]] as const) domeCamera(k, x, H - 0.55, z);
}

function serviceRoad(k: Kit) {
  k.box("corrugated#b4b8ba", W - 2, 0.12, 1.7, W / 2, 4.5, -1.1, { bevel: 0.006 });
  k.box("paint#8b9194", W - 2, 0.2, 0.06, W / 2, 4.46, -1.96, { bevel: 0.004 });
  k.floor("asphalt", -40, -60, W + 40, 0, -0.012);
  for (const z of [-3.4, -11.4]) k.box("paint#e4e4de", W + 60, 0.0016, 0.12, W / 2, -0.012, z, { bevel: 0 });
  for (let x = -24; x < W + 24; x += 6) k.box("paint#e4e4de", 3, 0.0016, 0.12, x, -0.012, -7.4, { bevel: 0 });
  k.box("block#b9b8b1", W + 60, 1.1, 0.4, W / 2, 0, -21.8, { bevel: 0.02 });
  k.box("corrugated#c3c8ca", W + 60, 7.4, 0.3, W / 2, 1.1, -22, { bevel: 0.01 });
  k.box("glassDark", W + 60, 1.5, 0.06, W / 2, 4.6, -21.83, { bevel: 0 });
  for (let x = -29; x < W + 30; x += 3) k.box("alu", 0.08, 1.56, 0.1, x, 4.57, -21.8, { bevel: 0.004 });
  for (let x = -18; x < W + 20; x += 18) {
    k.box("corrugated#8e979c", 4, 3.6, 0.08, x, 0, -21.58, { bevel: 0.004 });
    k.box("steel#6d7377", 4.3, 0.14, 0.2, x, 3.6, -21.55, { bevel: 0.006 });
  }
}

function frame(k: Kit) {
  k.floor("block#cfcdc4", 0, 0, W, D, H, true);
  k.box("block#cfcdc4", W + 0.4, 0.2, D + 0.4, W / 2, H + 0.02, D / 2, { bevel: 0 });
  for (let x = 8; x < W; x += 8) {
    k.box("block#cfcdc4", 0.5, 0.55, D, x, H - 0.55, D / 2, { bevel: 0.01 });
    for (const z of [10.8, 24.6]) {
      k.box("block#cfcdc4", 0.55, H - 0.5, 0.55, x, 0, z, { bevel: 0.015 });
      for (let side = 0; side < 4; side++)
        k.at(x, 0, z, (side * Math.PI) / 2, () => {
          k.print("print_hazard", 0.55, 0.12, 0, 1.15, 0.2765, { repeat: 0.7 });
          k.print("print_hazard", 0.55, 0.12, 0, 0.35, 0.2765, { repeat: 0.7 });
          k.box("steel", 0.05, 1.2, 0.05, 0.275, 0, 0.275, { bevel: 0.006 });
          if (side % 2 === 0) k.print(plateKey(`${"ABCDEF"[x / 8 - 1]}${z > 20 ? 2 : 1}`, 0.4, 0.4, "#f0efe9", "#1b2c40"), 0.4, 0.4, 0, 2.2, 0.2765);
        });
    }
  }
  for (const z of [5.4, 16, 26.6]) k.box("block#cfcdc4", W, 0.4, 0.35, W / 2, H - 0.4, z, { bevel: 0.01 });
}

function services(k: Kit) {
  for (const z of [3.1, 13.2, 23.2]) {
    for (const s of [-1, 1]) k.box("steel#a5a9ab", W - 1, 0.06, 0.012, W / 2, H - 0.95, z + s * 0.2, { bevel: 0.002 });
    for (let x = 0.8; x < W; x += 0.45) k.box("steel#a5a9ab", 0.025, 0.012, 0.4, x, H - 0.94, z, { bevel: 0 });
    for (let c = 0; c < 6; c++) {
      const at = z - 0.14 + c * 0.05;
      k.pipe(c % 3 ? "rubber#1d1e20" : "rubber#3a5a8a", [[0.6, H - 0.912, at], [W * 0.5, H - 0.918, at + 0.012], [W - 0.6, H - 0.912, at]], 0.014, { sides: 6 });
    }
    for (let x = 2; x < W; x += 4) for (const s of [-1, 1]) k.cyl("steel", 0.006, 0.95, x, H - 0.95, z + s * 0.2, { sides: 6 });
  }
  k.box("alu#a7abad", W - 2, 0.42, 0.7, W / 2, H - 1.02, 29.8, { bevel: 0.01 });
  for (let x = 2; x < W; x += 1.5) k.box("alu#a7abad", 0.04, 0.46, 0.74, x, H - 1.04, 29.8, { bevel: 0.004 });
  for (const z of [9.2, 20.2]) {
    k.pipe("paint#a32020", [[0.3, H - 0.75, z], [W - 0.3, H - 0.75, z]], 0.055);
    for (let x = 4; x < W; x += 4) sprinkler(k, x, H - 0.8, z);
  }
  for (let x = 3; x < W; x += 5) for (const z of [2.2, 6.6, 12, 21.6, 25.4, 31]) linearLamp(k, 2.4, x, H - 1.25, z, "x", 34, 0.12);
}

function infeed(stage: Stage) {
  const k = stage.kit;
  const z = 27.2;
  const path: P3[] = [[46.5, 5.4, z], [38.6, 1.02, z], [35.2, 1.02, z], [27.6, 1.02, z], [24, 1.02, z], [16.8, 3.05, z], [13.6, 3.05, z]];
  belt(k, path[0]!, path[1]!, { hazard: true });
  belt(k, path[1]!, [33.6, 1.02, z], {});
  k.at(30.8, 0, z, 0, () => holdScanner(k, 1.02));
  belt(k, [28, 1.02, z], path[4]!, { hazard: true });
  belt(k, path[4]!, path[5]!, {});
  belt(k, path[5]!, path[6]!, {});
  beltCurve(k, 13.6, 3.05, z - 1.5, 1.5, Math.PI / 2, Math.PI, {});
  belt(k, [12.1, 3.05, z - 1.5], [12.1, 2.98, 21.6], {});
  for (const s of [-1, 1]) k.box("steel", 1.6, 0.5, 0.05, 46.2, H - 0.5, z + s * 0.66);
  belt(k, [26, 1, 26.6], [26, 0.92, 24], { width: 0.95 });
  belt(k, [26.6, 0.86, INSPECTION.belt], [8.6, 0.86, INSPECTION.belt], {});
  stage.piece("Bag for inspection", (b) => lyingBag(b, { ...BAGS[6]!, seed: 63 }), [11.4, 0.862, INSPECTION.belt], 0.12);
  k.box("paint#c7a013", 0.7, 0.16, 0.18, 26, 1.06, z + 0.62, { bevel: 0.02 });
  const track = polyline(path);
  ridingBags(stage, "Incoming bag", { count: 9, length: track.length, speed: 0.6, seed: 5 }, (d) => track.at(d));
}

async function sorting(stage: Stage) {
  const k = stage.kit;
  const y = sorterY;
  loopRing(k, sorter, "paint#5d7f9c", -0.75, -0.62, y - 0.42, y - 0.12);
  loopRing(k, sorter, "paint#5d7f9c", 0.62, 0.75, y - 0.42, y - 0.12);
  loopRing(k, sorter, "paint#2f3438", -0.3, 0.3, y - 0.34, y - 0.24);
  for (let s = 0.6; s < sorter.length; s += 2.6) {
    const p = sorter.at(s);
    k.at(p.x, 0, p.z, p.heading, () => {
      for (const e of [-0.68, 0.68]) {
        k.box("paint#5d7f9c", 0.08, y - 0.42, 0.08, 0, 0, e, { bevel: 0.005 });
        k.box("steel", 0.2, 0.012, 0.2, 0, 0, e, { bevel: 0.002 });
      }
      k.box("paint#5d7f9c", 0.08, 0.08, 1.4, 0, y - 0.5, 0);
    });
  }
  const n = Math.floor(sorter.length / 1.24);
  const step = sorter.length / n;
  const trays = await copies("Tilt trays", n, (t) => {
    t.box("plastic#8a8f93", 1.12, 0.02, 0.98, 0, 0, 0, { bevel: 0.008 });
    for (const s of [-1, 1]) t.box("plastic#8a8f93", 0.05, 0.05, 0.98, s * 0.545, 0.004, 0, { rz: s * -0.5, bevel: 0.008 });
    for (let i = -4; i <= 4; i++) t.box("plastic#7c8185", 0.012, 0.004, 0.94, i * 0.11, 0.02, 0, { bevel: 0.001 });
    t.box("paint#2f3438", 0.3, 0.16, 0.34, 0, -0.17, 0, { bevel: 0.01 });
    t.box("paint#2f3438", 1.22, 0.05, 0.1, 0, -0.21, 0);
  });
  stage.add(trays.group, "Tilt trays");
  const speed = 1.1;
  const chuteOf = (i: number) => CHUTES[(i / 3) % CHUTES.length]!;
  const dropAt = (i: number) => sorter.straight + Math.PI * sorter.r + (sorter.cx + sorter.straight / 2 - chuteOf(i));
  const travelled = (i: number, t: number) => (((i * step + t * speed) % sorter.length) + sorter.length) % sorter.length;
  const tiltOf = (i: number, s: number) => {
    const past = s - dropAt(i);
    return i % 3 === 0 && past > -0.5 && past < 1.8 ? 0.6 * Math.sin(((past + 0.5) / 2.3) * Math.PI) : 0;
  };
  const feed = polyline([[FEED.x, FEED.belt, FEED.from], [FEED.x, FEED.belt, FEED.edge], [FEED.x, FEED.low, FEED.foot], [FEED.x, makeupY + 0.012, carousel.cz + carousel.r]]);
  const m = new THREE.Matrix4();
  const e = new THREE.Euler(0, 0, 0, "YXZ");
  stage.tick((t) => {
    for (let i = 0; i < n; i++) {
      const s = travelled(i, t);
      const p = sorter.at(s);
      trays.set(i, m.makeRotationFromEuler(e.set(tiltOf(i, s), p.heading, 0)).setPosition(p.x, y, p.z));
    }
  });
  for (let i = 0; i + 2 < n; i += 3) {
    const spec = { ...BAGS[(i * 5) % BAGS.length]!, seed: i + 50 };
    const g = stage.piece(`Sorted bag ${i / 3 + 1}`, (b) => b.at(0, 0.02, 0, ((i * 37) % 10) * 0.06 - 0.3, () => lyingBag(b, spec)));
    stage.tick((t) => {
      const s = travelled(i, t);
      const p = sorter.at(s);
      const past = s - dropAt(i);
      if (chuteOf(i) === FEED.x && past > 0.55 && past < 4.8) {
        const q = feed.at(Math.min(feed.length - 0.01, (past - 0.55) * 0.95))!;
        g.visible = true;
        g.position.set(q.x, q.y, q.z);
        g.rotation.set(-q.pitch, p.heading, 0, "YXZ");
      } else if (past > 0.55 && past < 4.6) {
        const u = Math.min(1, (past - 0.55) / 2.4);
        g.visible = true;
        g.position.set(chuteOf(i) - (1 - u) * 0.2, y - 0.12 - u * u * 1.72, sorter.cz - sorter.r - 0.7 - u * u * 3.2);
        g.rotation.set(0.45 * (1 - u * u * 0.9), p.heading, 0, "YXZ");
      } else {
        g.visible = past < 0 || past > 9;
        g.position.set(p.x, y, p.z);
        g.rotation.set(tiltOf(i, s), p.heading, 0, "YXZ");
      }
    });
  }
  const edge = sorter.cz - sorter.r - 0.62;
  k.at(TABLE.x, 0, edge, Math.PI, () => chute(k, 1.3, y - 0.14, TABLE.y + 0.04, edge - TABLE.z - TABLE.bend - 1.1, { open: true }));
  beltCurve(k, TABLE.x - TABLE.bend, TABLE.y, TABLE.z + TABLE.bend, TABLE.bend, 0, -Math.PI / 2, { guard: 0.2 });
  belt(k, [FEED.x, FEED.belt, FEED.from + 0.05], [FEED.x, FEED.belt, FEED.edge], { width: 1.2, motor: false, hazard: true });
  k.at(FEED.x, 0, FEED.edge + 0.04, Math.PI, () => chute(k, 1.2, FEED.belt - 0.02, FEED.low, FEED.edge - FEED.foot, { lip: 0 }));
  for (const [c, x] of LATERALS.entries()) {
    k.at(x, 0, edge, Math.PI, () => chute(k, 1.3, y - 0.14, 0.92, 3.3));
    stage.piece(`Bag at chute ${c + 1}`, (b) => b.at(x + 0.1, 0.945, 9.45, Math.PI / 2 + 0.1, () => lyingBag(b, { ...BAGS[(c * 3 + 1) % 14]!, seed: 71 + c })));
  }
}

function island(k: Kit) {
  const top = 0.86;
  const { cx, cz, straight } = carousel;
  k.box("steel#8d9295", straight, 0.004, 0.006, cx, top, cz, { bevel: 0 });
  for (let x = -straight / 2; x <= straight / 2 + 0.01; x += straight / 6) k.box("rubber#3a3d3f", 0.006, 0.002, 1.98, cx + x, top, cz, { bevel: 0 });
  k.at(cx - 3.4, top, cz, 0, () => {
    k.box("paint#8d9498", 0.6, 1.1, 0.32, 0, 0, 0, { bevel: 0.008 });
    k.box("paint#7f868a", 0.54, 0.98, 0.012, 0, 0.06, 0.162, { bevel: 0.003 });
    k.print("print_warning", 0.14, 0.14, 0, 0.8, 0.1695);
    k.box("rubber#1a1b1c", 0.03, 0.09, 0.02, 0.21, 0.5, 0.17, { bevel: 0.004 });
    k.cyl("glow3#ffb52e", 0.04, 0.07, 0.2, 1.1, 0, { sides: 20 });
  });
  for (const s of [-0.13, 0.13]) k.pipe("rubber#1a1b1c", [[cx - 3.05, top + 0.015, cz + s], [cx - 0.4, top + 0.015, cz + s * 1.6], [cx + 1.8, top + 0.015, cz + s]], 0.013, { bend: 0.3, sides: 8 });
  for (const [x, z, ry] of [[-1.7, 0.5, 0.4], [0.9, -0.55, 2.1], [2.6, 0.35, 1.2], [4.1, -0.3, 0.1], [4.6, 0.6, 2.6]] as const) k.box("paint#eceae2", 0.05, 0.001, 0.36, cx + x, top + 0.002, cz + z, { ry, bevel: 0 });
  k.stain("stain_grime", 5, 1.7, cx - 2, cz, top + 0.0012, 0.05);
  k.stain("stain_scuff", 4, 1.6, cx + 2.6, cz, top + 0.0014, 3.1);
}

export async function makeup(stage: Stage) {
  const k = stage.kit;
  loopRing(k, carousel, "steel", 0.6, 0.72, 0.1, makeupY + 0.03);
  loopRing(k, carousel, "steel", -0.72, -0.6, 0.1, makeupY + 0.03);
  loopRing(k, carousel, "rubber#17181a", 0.6, 0.76, makeupY - 0.28, makeupY - 0.16, 0.02);
  loopRing(k, carousel, "paint#2f3438", -0.7, 0.7, 0, 0.1);
  island(k);
  k.extrude("tread#a3a7a8", carousel.shape(-0.73), 0.5, {
    bevel: 0.01,
    curveSegments: 28,
    matrix: new THREE.Matrix4().makeRotationX(-Math.PI / 2).setPosition(carousel.cx, 0.35, carousel.cz),
  });
  await plates(stage, carousel, { width: 1.18, y: makeupY, speed: 0.35, name: "Make-up plates" });
  ridingBags(stage, "Make-up bag", { count: 13, length: carousel.length, speed: 0.35, seed: 11, gapJitter: 0.4 }, (d) => ({ ...carousel.at(d), y: makeupY + 0.012 }));
  const carts = [26, 29.7, 33.4];
  for (const [i, x] of carts.entries()) k.at(x, 0, 3.3, 0, () => baggageCart(k, { covered: i === 1, number: 214 + i }));
  stage.piece("Bags on carts", (b) => {
    for (const [i, x] of carts.entries())
      for (let n = 0; n < 5 - (i % 2) * 2; n++)
        b.at(x - 0.95 + (n % 3) * 0.95, 0.52 + (n > 2 ? 0.29 : 0), 3.3 + (n % 2 ? 0.12 : -0.1), Math.PI / 2 + n * 0.05, () => lyingBag(b, { ...BAGS[(n * 3 + i * 5) % 14]!, seed: n + i * 9 }));
  });
  for (const [i, x] of [15.7, 21.3].entries()) {
    k.at(x, 0, 6.3, 0, () => baggageCart(k, { number: 221 + i }));
    stage.piece(`Bags on cart ${221 + i}`, (b) => {
      for (let n = 0; n < 7 - i * 3; n++) b.at(x - 0.98 + (n % 4) * 0.66, 0.52 + (n > 3 ? 0.3 : 0), 6.3 + (n % 2 ? 0.1 : -0.1), Math.PI / 2 + n * 0.04, () => lyingBag(b, { ...BAGS[(n * 5 + i * 3 + 2) % 14]!, seed: n + 140 + i * 9 }));
    });
  }
  for (const [i, x] of [41.4, 44.2].entries()) {
    k.at(x, 0, 7.4, 0, () => uldDolly(k));
    k.at(x - 0.22, 0.49, 7.4, 0, () => uldContainer(k, { open: i === 0, code: `AKE ${40817 + i * 203} NW` }));
  }
  stage.piece("Bags in container", (b) => {
    for (let n = 0; n < 6; n++) b.at(41.4 - 0.55 + (n % 2) * 0.72, 0.6 + Math.floor(n / 2) * 0.3, 7.45, Math.PI / 2, () => lyingBag(b, { ...BAGS[(n * 2 + 1) % 14]!, seed: n + 30 }));
  });
}

export function handStation(stage: Stage) {
  const k = stage.kit;
  k.at(7.2, 0, TABLE.z, Math.PI / 2, () => {
    for (let i = 0; i < 74; i++) k.cyl("steel", 0.025, 0.78, 0, 0.72, -3.4 + i * 0.092, { axis: "x", sides: 14 });
    for (const s of [-1, 1]) {
      k.box("paint#5d7f9c", 0.045, 0.14, 7, s * 0.42, 0.63, 0, { bevel: 0.005 });
      k.box("steel", 0.02, 0.08, 7, s * 0.455, 0.72, 0, { bevel: 0.004 });
      if (s < 0) k.box("rubber#17181a", 0.86, 0.16, 0.05, 0, 0.72, s * 3.5, { bevel: 0.015 });
      for (const z of [-3.2, -1.1, 1.1, 3.2]) k.box("paint#5d7f9c", 0.06, 0.64, 0.06, s * 0.4, 0, z, { bevel: 0.004 });
    }
  });
  k.box("mat", 6.2, 0.012, 0.95, 7.2, 0, 6.35, { bevel: 0.005 });
  for (const [i, x] of [4.6, 8.7].entries()) k.at(x, 0, 4.2, 0, () => baggageCart(k, { number: 118 + i }));
  stage.piece("Bags on the rollers", (b) => {
    for (const [n, x] of [4.5, 5.6, 6.9, 9.4].entries()) b.at(x, 0.748, 7.4, 0.06 * n, () => lyingBag(b, { ...BAGS[[0, 5, 2, 11][n]!]!, seed: n + 80, padlock: n === 1 }));
    for (let n = 0; n < 3; n++) b.at(7.9 + n * 0.8, 0.52, 4.2 - (n % 2) * 0.1, Math.PI / 2, () => lyingBag(b, { ...BAGS[(n * 4 + 6) % 14]!, seed: n + 190 }));
    for (let n = 0; n < 4; n++) b.at(3.6 + n * 0.75, 0.52, 4.2 + (n % 2) * 0.1, Math.PI / 2, () => lyingBag(b, { ...BAGS[(n * 5 + 3) % 14]!, seed: n + 90 }));
    b.at(11.6, 0, 6.2, 0.4, () => bag(b, { ...BAGS[1]!, seed: 99 }));
  });
  k.at(9.2, 0, 9.4, -Math.PI / 2, () => {
    k.box("paint#3a4249", 0.5, 1.02, 0.42, 0, 0, 0, { bevel: 0.01 });
    k.box("steel", 0.56, 0.03, 0.5, 0, 1.02, 0, { rx: 0.14, bevel: 0.006 });
    k.box("plastic#17191b", 0.42, 0.3, 0.03, 0, 1.2, -0.12, { rx: -0.15, bevel: 0.008 });
    k.box("plastic#1f2123", 0.036, 0.13, 0.05, 0.2, 1.05, 0.1, { rx: 0.4, bevel: 0.012 });
  });
}

export const INSPECTION = { x0: 0.12, x1: 9.6, z0: 21.8, z1: 32, height: 3, belt: 23.4 } as const;

function inspection(k: Kit) {
  const { x0, x1, z0 } = INSPECTION;
  k.wall("wall#d6d5ce", x0, z0, x1, z0, 0, 3, 0.12, [{ u0: 1, u1: 6.2, v0: 1, v1: 2.4 }, { u0: 7.61, u1: 8.59, v0: 0, v1: 2.1 }]);
  const hatch = INSPECTION.belt - z0;
  k.wall("wall#d6d5ce", x1, z0, x1, D, 0, 3, 0.12, [{ u0: hatch - 0.62, u1: hatch + 0.62, v0: 0.6, v1: 1.62 }]);
  for (const s of [-1, 1]) k.box("steel", 0.18, 1.02, 0.04, x1, 0.6, INSPECTION.belt + s * 0.62, { bevel: 0.004 });
  k.box("steel", 0.18, 0.04, 1.28, x1, 1.6, INSPECTION.belt, { bevel: 0.004 });
  for (let i = 0; i < 9; i++) k.box("rubber#17181a", 0.005, 0.72, 0.108, x1 + 0.07, 0.88, INSPECTION.belt - 0.44 + i * 0.11, { rz: ((i % 3) - 1) * 0.02, bevel: 0.001 });
  k.box("wall#cfcec8", x1 - x0 + 0.1, 0.12, D - z0, (x0 + x1) / 2, 3, (z0 + D) / 2);
  k.box("glass#d6e8e4", 5.2, 1.4, 0.01, x0 + 3.6, 1, z0, { bevel: 0 });
  for (const u of [1, 2.73, 4.46, 6.2]) k.box("alu", 0.05, 1.44, 0.14, x0 + u, 0.98, z0, { bevel: 0.004 });
  for (const v of [0.98, 2.38]) k.box("alu", 5.25, 0.05, 0.14, x0 + 3.6, v, z0, { bevel: 0.004 });
  serviceDoor(k, x0 + 8.1, z0, { w: 0.96, h: 2.04, colour: "#6f7d86", ry: Math.PI });
  k.floor("terrazzo#a9a9a4", x0, z0, x1, D, 0.004);
  for (const z of [24.4, 28.6])
    for (const x of [2.8, 6.8]) {
      k.box("paint#e8e8e4", 1.24, 0.05, 0.34, x, 2.95, z, { bevel: 0.006 });
      k.box("glow11#fbfbff", 1.2, 0.005, 0.3, x, 2.945, z, { bevel: 0 });
    }
  k.at(5, 0, 26.4, Math.PI / 2, () => steelTable(k, 1, 2.4, 0.9));
  k.at(1.3, 0, 30.42, 0.1, () => taskChair(k));
  k.at(1.4, 0, 31.4, 0, () => {
    k.box("laminate", 1.6, 0.03, 0.75, 0, 0.72, -0.1, { bevel: 0.004 });
    for (const s of [-1, 1]) k.box("paint#8d9498", 0.04, 0.72, 0.6, s * 0.75, 0, -0.1);
    k.box("plastic#1b1c1e", 0.55, 0.34, 0.03, 0, 0.92, 0.12, { bevel: 0.006 });
    k.box("plastic#1b1c1e", 0.2, 0.17, 0.02, 0, 0.75, 0.14);
  });
  for (const x of [3.4, 4.35, 5.3])
    k.at(x, 0, D - 0.42, 0, () => {
      k.box("paint#8d9498", 0.9, 1.95, 0.5, 0, 0, 0, { bevel: 0.006 });
      for (const s of [-1, 1]) {
        k.box("paint#7f868a", 0.42, 1.84, 0.012, s * 0.22, 0.06, -0.255, { bevel: 0.003 });
        for (let v = 0; v < 5; v++) k.box("paint#2b2f33", 0.2, 0.006, 0.004, s * 0.22, 1.72 + v * 0.02, -0.262, { bevel: 0 });
        k.box("chrome", 0.016, 0.09, 0.02, s * 0.05, 0.98, -0.268, { bevel: 0.004 });
      }
    });
}

function unclaimed(stage: Stage) {
  const k = stage.kit;
  const levels = [0.12, 1.02, 1.92];
  const racks = [15.6, 18.4, 21.2];
  const x = 43.4;
  for (const [r, z] of racks.entries()) {
    k.at(x, 0, z, 0, () => {
      for (const sx of [-2, 0, 2]) {
        for (const sz of [-0.42, 0.42]) k.box("paint#2d5f93", 0.07, 2.9, 0.06, sx, 0, sz, { bevel: 0.004 });
        k.box("paint#2d5f93", 0.03, 0.04, 0.84, sx, 2.7, 0);
      }
      for (const y of levels) {
        for (const sz of [-0.42, 0.42]) k.box("paint#c9651d", 4, 0.1, 0.045, 0, y - 0.1, sz, { bevel: 0.004 });
        k.box("steel#a7abad", 4, 0.008, 0.9, 0, y, 0, { bevel: 0.001 });
      }
    });
    stage.piece(`Unclaimed bags ${r + 1}`, (b) => {
      for (const [l, y] of levels.entries())
        for (let i = 0; i < 7; i++) {
          const spec = BAGS[(i * 3 + l * 5 + r * 4) % 14]!;
          const turn = spec.size[0] > 0.55 ? Math.PI / 2 : ((i * 13) % 5) * 0.05 - 0.1;
          b.at(x - 1.72 + i * 0.57, y + 0.008, z + ((i * 7) % 3) * 0.05 - 0.05, turn, () => bag(b, { ...spec, seed: i + l * 10 + r * 40 }));
        }
    });
  }
  const fence = (ax: number, az: number, bx: number, bz: number) => {
    const l = Math.hypot(bx - ax, bz - az);
    k.at((ax + bx) / 2, 0, (az + bz) / 2, -Math.atan2(bz - az, bx - ax), () => {
      const bays = Math.max(1, Math.round(l / 2));
      for (let i = 0; i <= bays; i++) k.box("paint#3a4249", 0.05, 2.4, 0.05, -l / 2 + (i * l) / bays, 0, 0, { bevel: 0.004 });
      for (const y of [0.1, 1.2, 2.36]) k.box("paint#3a4249", l, 0.03, 0.03, 0, y, 0);
      for (let u = -l / 2 + 0.06; u < l / 2; u += 0.06) k.box("steel#8d9295", 0.0035, 2.26, 0.0035, u, 0.12, 0.002, { bevel: 0 });
      for (let y = 0.17; y < 2.36; y += 0.06) k.box("steel#8d9295", l, 0.0035, 0.0035, 0, y, -0.002, { bevel: 0 });
    });
  };
  fence(40.4, 14.2, 47.8, 14.2);
  fence(40.4, 14.2, 40.4, 19);
  fence(40.4, 20.4, 40.4, 23);
  fence(40.4, 20.4, 39.2, 19.94);
  k.box("steel#6d7377", 0.05, 0.2, 0.12, 39.26, 1, 19.96, { bevel: 0.004 });
}

function inUse(stage: Stage) {
  const k = stage.kit;
  wornFloor(k, 1, 0.5, W - 1, 13, 5, 1.3);
  wornFloor(k, 11, 13, 40, 31, 6, 0.6);
  for (const [x, z, s] of [[6, 3, 1.1], [9.4, 4.6, 0.7], [27.4, 3.8, 0.9], [32, 2.2, 1.3], [42.8, 8.6, 0.8]] as const) k.stain("stain_oil", s, s * 0.8, x, z, 0.0034, x);
  for (const [x, z, l, ry] of [[7, 1.8, 7, 1.45], [12, 1.6, 9, 1.6], [26, 1.7, 10, 1.54], [40, 1.9, 9, 1.6], [2.6, 7, 9, 0.08], [30, 12.6, 9, 1.55], [44, 11.8, 7, 1.62], [21, 2, 8, 1.6], [33, 2.2, 8, 1.55], [22.2, 12, 9, 1.6], [35.6, 12.2, 7, 1.5], [14, 11.8, 8, 1.52]] as const)
    for (const s of [-0.55, 0.55]) k.stain("stain_tyre", 0.26, l, x + Math.cos(ry) * s, z - Math.sin(ry) * s, 0.0036, ry);
  k.at(31, 0, 4.55, 0, () => standMat(k, 9, 0.9));
  k.at(7.2, 0, 9.6, 0, () => {
    k.box("steel#8d9295", 1.5, 0.03, 0.6, 0, 0.88, 0, { bevel: 0.004 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box("paint#5d7f9c", 0.04, 0.88, 0.04, sx * 0.7, 0, sz * 0.26, { bevel: 0.003 });
    k.box("paint#5d7f9c", 1.4, 0.02, 0.52, 0, 0.3, 0, { bevel: 0.003 });
    k.at(-0.55, 0.91, 0.05, 0.3, () => clipboard(k, 3));
    k.at(-0.2, 0.91, -0.08, 0.9, () => radio(k));
    k.at(0.08, 0.91, 0.12, 0, () => paperCup(k));
    k.at(0.2, 0.91, 0.02, 0.4, () => paperCup(k, true));
    k.at(0.5, 0.91, 0, -0.2, () => gloveBox(k));
    k.at(-0.3, 0.32, 0, 0.2, () => heapedCoat(k, "#b8c21e", 4));
    k.at(0.4, 0.32, 0.02, 0, () => carton(k, 0.4, 0.26, 0.32, "#a98457", 3));
  });
  for (const [x, z] of [[10.4, 10.3], [24.8, 25.2], [36.9, 5.2]] as const) k.at(x, 0, z, 0, () => wasteBin(k));
  const face = 0.279;
  notice(k, "lift", 8.0, 1.62, 10.8 - face, { ry: Math.PI, tilt: -0.03 });
  notice(k, "hands", 8.14, 1.94, 10.8 - face, { ry: Math.PI, tilt: 0.04 });
  notice(k, "shift", 24 - 0.12, 1.62, 10.8 - face, { ry: Math.PI, tilt: 0.02 });
  notice(k, "keys", 24 + 0.13, 1.6, 10.8 - face, { ry: Math.PI, tilt: -0.02 });
  for (const d of [11, 25, 39]) notice(k, "keys", d + 0.3, 1.6, 0.129, { scale: 1.4 });
  notice(k, "hands", 32 + face, 1.7, 10.7, { ry: Math.PI / 2 });
  for (const [i, [x, z]] of ([[5.2, 5.6], [10.4, 5.2], [28.8, 4], [34.6, 11.2], [17.2, 8.2]] as const).entries()) {
    k.box("paint#eceae2", 0.05, 0.0006, 0.24 - i * 0.02, x, 0.003, z, { ry: i * 1.3, bevel: 0 });
    k.box("paint#d9d6cc", 0.09, 0.0006, 0.06, x + 0.4, 0.003, z - 0.3, { ry: i * 0.7, bevel: 0 });
  }
  for (const x of [38.4, 39.3]) k.at(x, 0, 2.1, 0.1, () => cone(k));
}

function signs(stage: Stage) {
  const k = stage.kit;
  const hang = (words: string, x: number, z: number, w = 1.9) =>
    k.at(x, 3.15, z, 0, () => {
      const yellow = "#e9b90e";
      k.box(`paint${yellow}`, w, 0.62, 0.05, 0, 0, 0, { bevel: 0.008 });
      for (const s of [-1, 1]) {
        k.print(plateKey(words, w, 0.6, yellow, "#16181a"), w - 0.02, 0.6, 0, 0.31, s * 0.027, { ry: s > 0 ? 0 : Math.PI });
        k.cyl("steel", 0.006, H - 3.75, s * (w / 2 - 0.15), 0.6, 0, { sides: 6 });
      }
    });
  hang("MAKE-UP 1", 7.2, 6);
  hang("MAKE-UP 2", 18.5, 8.6);
  hang("MAKE-UP 3", 31, 4.9);
  hang("ULD", 43, 5.6, 1.1);
  k.print(plateKey(["UNCLAIMED", "BAGGAGE"], 1.4, 0.5, "#f0efe9", "#8c1b1b"), 1.4, 0.5, 40.37, 2, 16.5, { ry: -Math.PI / 2 });
  k.print(plateKey(["INSPECTION ROOM", "Authorised staff only"], 1.3, 0.4, "#1d3550", "#ffffff"), 1.3, 0.4, 8.2, 2.42, 21.738, { ry: Math.PI });
  k.print(plateKey(["CCTV IN OPERATION"], 1, 0.3, "#f0efe9", "#16181a"), 1, 0.3, 13, 2.2, 0.128);
  k.print(plateKey(["EAR PROTECTION", "MUST BE WORN"], 0.9, 0.45, "#1f5fa8", "#ffffff"), 0.9, 0.45, 15.2, 2.2, 0.128);
  k.print(plateKey(["10 km/h"], 0.6, 0.6, "#f0efe9", "#a81b1b"), 0.6, 0.6, 27, 2.4, 0.128);
  const flights = [["NW 0412", "KSV", "14:35", "61 / 118"], ["NW 0418", "LRM", "14:50", "22 / 96"], ["SA 2207", "ORB", "15:05", "8 / 143"], ["HV 0091", "TSN", "15:20", "0 / 87"]];
  stage.add(
    panel(1.6, 0.9, (c, w, h) => {
      c.fillStyle = "#0d1a27";
      c.fillRect(0, 0, w, h);
      text(c, "MAKE-UP 3", w * 0.04, h * 0.09, h * 0.1, { colour: "#f0b91a" });
      for (const [i, row] of flights.entries()) {
        const y = h * (0.28 + i * 0.17);
        c.fillStyle = i % 2 ? "#122436" : "#16293d";
        c.fillRect(0, y - h * 0.08, w, h * 0.16);
        for (const [j, cell] of row.entries()) text(c, cell, w * [0.04, 0.32, 0.52, 0.72][j]!, y, h * 0.085, { weight: 500, colour: j === 3 ? "#8fd18f" : "#e8eef3" });
      }
    }, { x: 31, y: 2.35, z: 7.169, ry: Math.PI }, { lit: 1.1 }),
    "Make-up screen",
  );
  k.box("plastic#141517", 1.68, 0.98, 0.06, 31, 1.86, 7.2, { bevel: 0.008 });
  k.box("paint#3a4249", 0.1, 1.3, 0.1, 31, 0.6, 7.24);
}
