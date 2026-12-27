import * as THREE from "three";

import { type AreaSpec, type BuildOptions, OUTSIDE, Stage } from "../area";
import { airlineMark, DEPARTURES, flightTable } from "../flights";
import type { Kit } from "../kit";
import { scannedBag } from "../models";
import { drawnKey, plateKey } from "../prints";
import { panel, screen, text } from "../signs";
import { advert, wallAdvert } from "../things/adverts";
import { bagWrapper, floorScale } from "../things/bag-wrap";
import { passport } from "../things/border";
import { binStation, domeCamera, downlight, fireExtinguisher, serviceDoor, skirting } from "../things/building";
import { cone } from "../things/carts";
import { belt, polyline, ridingBags } from "../things/conveyor";
import { bag, BAGS } from "../things/luggage";
import { bikeBox, golfBag, guitarCase, oversizeCounter, skiBag, stroller } from "../things/oversize";
import { exitSign, hangingSign } from "../things/overhead";
import { passage } from "../things/passage";
import { beltLine, taskChair } from "../things/security";
import { beamSeats, checkinDesk, curtainWall, DESK, kiosk, lightBox, slidingDoors, trolley } from "../things/terminal";

export const CHECKIN = { width: 48, depth: 24, truss: 6.6, roof: 8.2, deskZ: 4.4, desks: 16, firstDesk: 7 } as const;

export const CHECKIN_SPEC: AreaSpec = {
  name: "checkin",
  room: { min: [0, 0, 0], max: [CHECKIN.width, CHECKIN.truss, CHECKIN.depth] },
  eye: [24, 1.9, 13],
  spacing: 2.4,
  air: 0.0035,
  exposure: 1.5,
  live: { centre: [24, 2, 18], radius: 34 },
  outside: OUTSIDE,
};

const { width: W, depth: D, truss: T, roof: R, deskZ: Z } = CHECKIN;
const deskX = (i: number) => W / 2 + (i - (CHECKIN.desks - 1) / 2) * DESK.pitch;

export async function checkin(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}) {
  const stage = new Stage();
  const k = stage.kit;
  shell(k);
  roof(k);
  outside(k);
  desks(stage);
  await hall(stage);
  return stage.finish(renderer, CHECKIN_SPEC, opts);
}

function shell(k: Kit) {
  k.floor("terrazzo#cfccc4", -0.24, 0, W + 0.24, D, 0);
  for (let z = 0; z <= D; z += 1.2) k.box("rubber#8a877f", W, 0.0012, 0.004, W / 2, -0.0004, z, { bevel: 0 });
  for (let x = 0; x <= W; x += 1.2) k.box("rubber#8a877f", 0.004, 0.0012, D, x, -0.0004, D / 2, { bevel: 0 });
  k.box("wall#dcdbd6", W, R, 0.25, W / 2, 0, -0.125, { bevel: 0 });
  for (let x = 0; x < W; x += 2.4) for (const [y, h] of [[0.12, 2.36], [2.5, 1.1]] as const) k.box(y > 1 ? "laminate#d4d4ce" : "laminate#a9adae", 2.39, h - 0.012, 0.03, x + 1.2, y, 0.015, { bevel: 0.002 });
  backWall(k);
  for (let x = 0; x < W; x += 1.2) k.box("wood#b39470", 1.19, 2.7, 0.03, x + 0.6, 4.6, 0.015, { bevel: 0.002 });
  for (const s of [0, 1]) {
    const x = s ? W : 0;
    const face = s ? -1 : 1;
    k.wall("wall#dcdbd6", x - face * 0.12, 0, x - face * 0.12, D, 0, R, 0.24, [{ u0: 9, u1: 19, v0: 0, v1: 3.4 }]);
    for (let z = 0; z < D; z += 1.5) {
      const through = z > 8.4 && z < 19;
      k.box("laminate#d6d4cd", 0.03, through ? 2.9 : 6.3, 1.488, x + face * 0.015, through ? 3.44 : 0.12, z + 0.75, { bevel: 0.002 });
    }
    k.box("steel", 0.3, 0.04, 10, x - face * 0.12, 3.4, 14, { bevel: 0.004 });
    skirting(k, "steel", x + face * 0.035, 0, x + face * 0.035, 9, 0.12);
    skirting(k, "steel", x + face * 0.035, 19, x + face * 0.035, D, 0.12);
    k.at(x - face * 0.24, 0, 14, (face * Math.PI) / 2, () => {
      passage(k, 10, 3.5, { run: 4.2, wings: [4.8, 4.8], floor: "terrazzo#cfccc4" });
      for (const u of [-3.6, -1.2, 1.2, 3.6]) for (const d of [1.2, 3.2]) downlight(k, u, 3.49, -d, 26);
    });
  }
  for (const x of [10.5, 37.5]) exitSign(k, x, 3.07, D - 0.18, { ry: Math.PI });
  exitSign(k, 2.2, 2.3, 0.07);
  serviceDoor(k, 2.2, 0.06, { colour: "#c9c8c2" });
  k.at(0.16, 0.14, 19.35, Math.PI / 2, () => fireExtinguisher(k));
}

function backWall(k: Kit) {
  for (const [name, x] of [["harbour", 5], ["beach", 14.4], ["meadow", 33.6], ["sunrise", 43]] as const) k.at(x, 4.82, 0.035, 0, () => wallAdvert(k, name, 6, 2.2));
  k.box("paint#b4b8ba", W - 4, 0.11, 0.05, W / 2, 1.62, 0.055, { bevel: 0.004 });
  k.box("paint#8d9294", W, 0.05, 0.012, W / 2, 2.465, 0.036, { bevel: 0.002 });
  for (let i = 0; i < CHECKIN.desks; i++) {
    const x = deskX(i) + DESK.counterX;
    for (const dx of [-0.16, -0.06, 0.2]) k.box("plastic#eceae3", 0.08, 0.08, 0.012, x + dx, 1.635, 0.082, { bevel: 0.003 });
    k.stain("stain_scuff", 1.6 + (i % 3) * 0.5, 0.35, 0, 0, 0, 0, new THREE.Matrix4().setPosition(x + (i % 2) * 0.6, 0.86, 0.0325));
    if (i % 4 === 1) k.box("paint#8f9496", 0.5, 0.32, 0.02, x + 0.7, 2.1, 0.035, { bevel: 0.003 });
    if (i % 4 === 1) for (let j = 0; j < 9; j++) k.box("rubber#2c2f30", 0.44, 0.012, 0.012, x + 0.7, 2.125 + j * 0.031, 0.046, { bevel: 0.002 });
    if (i % 3 === 0) k.print(notice(i / 3), 0.297, 0.42, x + 0.35, 2.05, 0.0325, { rz: ((i % 5) - 2) * 0.008 });
  }
  for (const x of [11, 37]) {
    k.cyl("paint#24282b", 0.17, 0.04, x, 2.95, 0.05, { axis: "z", sides: 48, bevel: 0.006 });
    k.print(clock, 0.3, 0.3, x, 2.95, 0.0715);
  }
}

const clock = drawnKey("wall_clock", { w: 0.3, h: 0.3, pxPerM: 1400, roughness: 0.3, draw: (c, w) => {
  const r = w / 2;
  c.fillStyle = "#24282b";
  c.fillRect(0, 0, w, w);
  c.fillStyle = "#f4f4f0";
  c.beginPath();
  c.arc(r, r, r * 0.97, 0, Math.PI * 2);
  c.fill();
  const hand = (turn: number, l: number, width: number, from = 0) => {
    c.lineWidth = width * w;
    c.beginPath();
    c.moveTo(r + Math.sin(turn) * from * r, r - Math.cos(turn) * from * r);
    c.lineTo(r + Math.sin(turn) * l * r, r - Math.cos(turn) * l * r);
    c.stroke();
  };
  c.strokeStyle = "#15181a";
  for (let i = 0; i < 60; i++) hand((i / 30) * Math.PI, 0.92, i % 5 ? 0.006 : 0.022, i % 5 ? 0.86 : 0.76);
  hand(((14 + 27 / 60) / 6) * Math.PI, 0.52, 0.032, -0.12);
  hand((27 / 30) * Math.PI, 0.8, 0.022, -0.12);
} });

const NOTICES = [
  ["LITHIUM BATTERIES", "Spare batteries and power banks", "travel in the cabin, never in the hold."],
  ["HEAVY BAG?", "Above 23 kg: put on a HEAVY tag.", "Above 32 kg: ask to repack."],
  ["STAFF", "Belt stops at 23:10.", "Report jams to 4802."],
  ["OVERSIZE", "Skis, prams and instruments:", "send to the desk at the far end."],
  ["TAG CHECK", "Read the name and the flight", "before you send the bag."],
  ["LOCK SCREENS", "Never leave a desk open.", "Take your pass with you."],
] as const;
const notice = (n: number) =>
  drawnKey(`desk_notice_${n}`, { w: 0.297, h: 0.42, pxPerM: 1000, roughness: 0.7, draw: (c, w, h) => {
    const [head, ...lines] = NOTICES[n % NOTICES.length]!;
    c.fillStyle = "#f2f1eb";
    c.fillRect(0, 0, w, h);
    c.fillStyle = ["#a8231d", "#1d3a5c", "#d29a16"][n % 3]!;
    c.fillRect(0, 0, w, h * 0.2);
    text(c, head, w / 2, h * 0.105, h * 0.07, { align: "center", max: w * 0.88 });
    for (const [i, l] of lines.entries()) text(c, l, w / 2, h * (0.36 + i * 0.09), h * 0.046, { align: "center", colour: "#22282c", weight: 500, max: w * 0.88 });
  } });

function roof(k: Kit) {
  const strip = 1.3;
  for (let x = 0; x < W; x += 6) {
    k.box("paint#d9dad6", 6 - strip, 0.12, D + 5, x + (6 - strip) / 2, R, (D + 5) / 2 - 0.1, { bevel: 0 });
    for (let u = 0.25; u < 6 - strip; u += 0.3) k.box("paint#e4e5e1", 0.12, 0.05, D, x + u, R - 0.05, D / 2, { bevel: 0.01 });
    const g = x + 6 - strip / 2;
    k.box("glass#cfe2dd", strip, 0.02, D, g, R + 0.05, D / 2, { bevel: 0 });
    for (let z = 0; z <= D; z += 1.5) k.box("paint#e4e5e1", strip, 0.09, 0.05, g, R - 0.03, z, { bevel: 0.004 });
    const tx = x + (6 - strip) / 2;
    k.pipe("paint#e6e6e2", [[tx, T, 0.1], [tx, T, D - 0.1]], 0.075, { sides: 14 });
    for (const s of [-1, 1]) k.pipe("paint#e6e6e2", [[tx + s * 0.75, R - 0.2, 0.1], [tx + s * 0.75, R - 0.2, D - 0.1]], 0.055, { sides: 12 });
    for (let z = 0; z < D; z += 2) {
      for (const s of [-1, 1]) {
        k.pipe("paint#e6e6e2", [[tx, T, z + 1], [tx + s * 0.75, R - 0.2, z]], 0.03, { sides: 8 });
        k.pipe("paint#e6e6e2", [[tx, T, z + 1], [tx + s * 0.75, R - 0.2, Math.min(D, z + 2)]], 0.03, { sides: 8 });
      }
      k.pipe("paint#e6e6e2", [[tx - 0.75, R - 0.2, z], [tx + 0.75, R - 0.2, z]], 0.025, { sides: 8 });
    }
    for (let z = 2; z < D; z += 4) {
      for (const s of [-1, 1]) {
        k.cyl("paint#3a3e42", 0.09, 0.24, tx + s * 0.32, T - 0.12, z, { sides: 24, bevel: 0.006 });
        k.cyl("glow60#fff3e2", 0.075, 0.005, tx + s * 0.32, T - 0.124, z, { sides: 20 });
      }
      k.box("paint#3a3e42", 0.9, 0.03, 0.05, tx, T + 0.1, z, { bevel: 0.004 });
    }
  }
  for (const x of [8.35, 20.35, 32.35, 44.35]) {
    const cx = x - 6 + (6 - strip) / 2 - 0.35;
    for (const z of [8.2, 19.2]) {
      k.cyl("paint#e6e6e2", 0.28, T - 0.1, cx, 0, z, { sides: 40, bevel: 0.004 });
      k.lathe("steel", [[0.32, 0], [0.32, 0.16], [0.3, 0.175], [0.28, 0.175]], cx, 0, z, { sides: 40 });
      k.cyl("steel", 0.36, 0.04, cx, T - 0.12, z, { sides: 32 });
    }
  }
}

function outside(k: Kit) {
  k.at(W / 2, 0, D, Math.PI, () => curtainWall(k, W, R, { module: 1.5, transoms: [3, 5.6], openings: [[-16.5, -10.5, 3], [10.5, 16.5, 3]], tie: true }));
  for (const x of [10.5, 37.5]) k.at(x, 0, D, Math.PI, () => {
    for (const s of [-1.5, 1.5]) k.at(s, 0, 0, 0, () => slidingDoors(k, 3, 3, 1.3));
    k.box("mat", 5.4, 0.008, 2, 0, 0, 1.4, { bevel: 0.003 });
  });
  k.floor("slab#a3a099", -20, D, W + 20, D + 6, -0.02);
  for (let x = -20; x < W + 20; x += 1) k.box("rubber#6c6a65", 0.008, 0.002, 6, x, -0.021, D + 3, { bevel: 0 });
  k.box("concrete#b0aea7", W + 40, 0.16, 0.16, W / 2, -0.18, D + 6.08, { bevel: 0.02 });
  k.floor("asphalt", -30, D + 6, W + 30, D + 20, -0.16);
  for (let x = -30; x < W + 30; x += 6) k.box("paint#dcdcd6", 2.6, 0.003, 0.12, x, -0.16, D + 12.8, { bevel: 0 });
  for (const cx of [10.5, 37.5]) for (let i = 0; i < 8; i++) k.box("paint#dcdcd6", 0.5, 0.003, 3.2, cx - 3.5 + i, -0.16, D + 9.4, { bevel: 0 });
  for (let x = 1.5; x < W; x += 1.8) if (Math.abs(x - 10.5) > 3 && Math.abs(x - 37.5) > 3) k.cyl("steel", 0.055, 0.95, x, -0.02, D + 5.4, { sides: 20, bevel: 0.01 });
  const pz = D + 24;
  for (let level = 0; level < 4; level++) {
    k.box("concrete#a9a7a0", W + 60, 0.35, 14, W / 2, level * 2.9 - 0.4, pz + 6, { bevel: 0.02 });
    k.box("concrete#bab8b1", W + 60, 1, 0.16, W / 2, level * 2.9 - 0.05, pz - 0.95, { bevel: 0.01 });
    for (let x = -26; x < W + 30; x += 4) k.box("glow3#fff2d8", 1.2, 0.05, 0.12, x, level * 2.9 + 2.4, pz + 4, { bevel: 0 });
  }
  for (let x = -28; x < W + 30; x += 8) k.box("concrete#a9a7a0", 0.5, 11.6, 0.5, x, -0.2, pz - 0.6, { bevel: 0.02 });
  k.box("concrete#8f8d87", W + 60, 11, 0.3, W / 2, 0, pz + 13);
  k.floor("slab#a3a099", -30, D + 20, W + 30, pz + 13, -0.05);
}

function desks(stage: Stage) {
  const k = stage.kit;
  for (let i = 0; i < CHECKIN.desks; i++) {
    const x = deskX(i);
    const number = CHECKIN.firstDesk + i;
    k.at(x, 0, Z, 0, () => checkinDesk(k, number, i === 5 ? "21.4" : i === 7 ? "18.6" : "0.0"));
    k.at(x + DESK.counterX, 0, Z - 1.35, 0.3 * ((i % 3) - 1), () => taskChair(k, "#23364d"));
  }
  const cz = Z + DESK.collectorZ;
  const last = deskX(CHECKIN.desks - 1) + 1.4;
  belt(k, [deskX(0) - 1.6, 0.5, cz], [last, 0.5, cz], { width: 0.95, guard: [0.25, 0], frame: "steel", motor: false });
  belt(k, [last, 0.5, cz], [last + 2.6, -0.5, cz], { width: 0.95, guard: 0.25, frame: "steel", legs: false, motor: false });
  k.box("steel", 1.6, 1.5, 0.08, last + 1.9, 0, cz + 0.62, { bevel: 0.004 });
  k.box("steel", 1.6, 0.08, 1.3, last + 1.9, 1.5, cz, { bevel: 0.004 });
  for (let i = 0; i < 9; i++) k.box("rubber#17181a", 0.005, 0.95, 0.115, last + 1.12, 0.5, cz - 0.47 + i * 0.117, { rz: ((i % 3) - 1) * 0.03, bevel: 0.001 });
  const track = polyline([[deskX(0) - 1.2, 0.5, cz], [last, 0.5, cz], [last + 1.4, 0, cz]]);
  ridingBags(stage, "Checked bag", { count: 7, length: track.length, speed: 0.45, seed: 17 }, (d) => track.at(d));

  const hz = Z - 0.75;
  k.box("paint#eceae4", deskX(CHECKIN.desks - 1) - deskX(0) + 3.4, 0.7, 0.34, W / 2, 2.9, hz, { bevel: 0.01 });
  for (let i = 0; i < CHECKIN.desks * 2; i++) {
    const x = deskX(0) + (i - 0.5) * (DESK.pitch / 2);
    k.box("glow40#fff4e4", 0.5, 0.004, 0.07, x, 2.897, hz + 0.11, { bevel: 0 });
    k.box("glow40#fff4e4", 0.5, 0.004, 0.07, x, 2.897, hz - 0.11, { bevel: 0 });
  }
  k.box("alu#8d9092", W - 0.4, 0.1, 0.22, W / 2, 4.5, 0.14, { bevel: 0.006 });
  k.box("glow26#fff4e4", W - 0.6, 0.004, 0.06, W / 2, 4.497, 0.18, { bevel: 0 });
  k.box("laminate#1d3a5c", deskX(CHECKIN.desks - 1) - deskX(0) + 3.42, 0.34, 0.36, W / 2, 3.26, hz, { bevel: 0.006 });
  k.box("paint#e8a81c", deskX(CHECKIN.desks - 1) - deskX(0) + 3.42, 0.03, 0.362, W / 2, 3.22, hz, { bevel: 0.002 });
  for (let i = 0; i < CHECKIN.desks; i++) {
    const x = deskX(i);
    const n = CHECKIN.firstDesk + i;
    k.print(plateKey(`CHECK-IN ${String(n).padStart(2, "0")}`, 1.3, 0.24, "#1d3a5c", "#ffffff"), 1.3, 0.24, x, 3.43, hz + 0.182);
    k.box("plastic#141517", 1.06, 0.6, 0.05, x, 2.24, hz + 0.02, { bevel: 0.006 });
    for (const s of [-0.3, 0.3]) k.cyl("steel", 0.012, 0.1, x + s, 2.82, hz + 0.02, { sides: 10 });
    const open = i < 14;
    stage.add(
      panel(1, 0.54, (c, w, h) => {
        if (!open) {
          c.fillStyle = "#10151b";
          c.fillRect(0, 0, w, h);
          text(c, "CLOSED", w / 2, h * 0.5, h * 0.18, { align: "center", colour: "#c9d2da" });
          return;
        }
        const f = DEPARTURES[[8, 6, 6, 8, 6, 8, 6, 11, 8, 13, 6, 11, 8, 13][i]!]!;
        if (i < PRIORITY.desks) {
          c.fillStyle = "#1a1c1f";
          c.fillRect(0, 0, w, h);
          text(c, i ? "First" : "Business", w / 2, h * 0.4, h * 0.27, { align: "center", colour: "#e6cf98", weight: 500, font: "Georgia, serif" });
          text(c, "Northway Meridian members", w / 2, h * 0.7, h * 0.1, { align: "center", colour: "#c9c2b2", weight: 500 });
          return;
        }
        airlineMark()(c, w, h * 0.34);
        c.fillStyle = "#f3f5f6";
        c.fillRect(0, h * 0.34, w, h * 0.66);
        text(c, f.flight, w * 0.04, h * 0.49, h * 0.15, { colour: "#16304f", weight: 700 });
        text(c, f.time, w * 0.96, h * 0.49, h * 0.15, { colour: "#16304f", weight: 700, align: "right" });
        text(c, i % 4 === 1 ? "Bag drop" : f.to, w * 0.04, h * 0.72, h * 0.19, { colour: "#1b242c", weight: 700, max: w * 0.9 });
        text(c, i % 4 === 1 ? "Checked in online" : "All passengers", w * 0.04, h * 0.91, h * 0.09, { colour: "#5c6974", weight: 500 });
      }, { x, y: 2.54, z: hz + 0.048 }, { lit: 0.95 }),
      `Desk screen ${n}`,
    );
  }
  for (const x of [deskX(0) - 1.5, W / 2, deskX(CHECKIN.desks - 1) + 1.5]) k.box("paint#d9dad6", 0.14, T + 0.9, 0.14, x, 0, hz - 0.1, { bevel: 0.01 });
  stage.add(panel(6, 1.2, airlineMark("", "#16304f"), { x: W / 2, y: 5.5, z: 0.09 }, { lit: 0.9, pxPerM: 220 }), "Airline sign");
  k.box("paint#16304f", 6.06, 1.26, 0.08, W / 2, 4.87, 0.045, { bevel: 0.01 });
}

/** The two desks at the left end are for first and business: a carpet, brass posts and a sign over its foot. */
export const PRIORITY = { desks: 2, x0: 4.7, x1: 7.6, z0: 5.2, z1: 11.4 } as const;

function priorityLane(k: Kit) {
  const { x0, x1, z0, z1 } = PRIORITY;
  const x = (x0 + x1) / 2;
  k.box("carpet#27364a", x1 - x0, 0.009, z1 - z0, x, 0, (z0 + z1) / 2, { bevel: 0.003 });
  for (const e of [x0 + 0.06, x1 - 0.06]) k.box("carpet#a5885a", 0.05, 0.0095, z1 - z0 - 0.1, e, 0, (z0 + z1) / 2, { bevel: 0.002 });
  const posts = [7, 8.4, 9.8, 11.2];
  for (const e of [x0 + 0.14, x1 - 0.14]) for (const [i, z] of posts.entries()) {
    k.lathe("steel#b9975a", [[0, 0.009], [0.16, 0.009], [0.165, 0.02], [0.05, 0.05], [0.024, 0.07], [0.024, 0.9], [0.034, 0.91], [0.034, 0.94], [0.02, 0.955], [0.03, 0.985], [0.018, 1.01], [0, 1.015]], e, 0, z, { sides: 32 });
    if (i) k.pipe("fabric#1d2b3f", Array.from({ length: 9 }, (_, j) => [e, 0.9 - 0.17 * (1 - (j / 4 - 1) ** 2), z - 1.4 + 0.03 + (j / 8) * 1.34] as const), 0.02, { bend: 0.05, sides: 14 });
  }
  for (const s of [-1, 1]) k.box("paint#1a1c1f", 0.09, 2.7, 0.09, x + s * 1.3, 0, z1, { bevel: 0.01 });
  k.box("paint#1a1c1f", 2.69, 0.44, 0.1, x, 2.4, z1, { bevel: 0.01 });
  for (const s of [1, -1]) k.print(drawnKey("priority_sign", { w: 2.5, h: 0.36, lit: 0.95, pxPerM: 420, draw: (c, w, h) => {
    c.fillStyle = "#1a1c1f";
    c.fillRect(0, 0, w, h);
    text(c, "First  ·  Business", w / 2, h * 0.38, h * 0.48, { align: "center", colour: "#e6cf98", weight: 500, font: "Georgia, serif" });
    text(c, "Priority check-in", w / 2, h * 0.8, h * 0.22, { align: "center", colour: "#d7d1c3", weight: 500 });
  } }), 2.5, 0.36, x, 2.62, z1 + s * 0.052, { ry: s > 0 ? 0 : Math.PI });
}

/** Oversize baggage at the left wall, with the things people bring to it. */
export const OVERSIZE = { x: 0.03, z: 21.7 } as const;

function oversize(stage: Stage) {
  const k = stage.kit;
  k.at(OVERSIZE.x, 0, OVERSIZE.z, Math.PI / 2, () => oversizeCounter(k));
  stage.piece("Skis on the roller table", (b) => b.at(0.98, 0.53, OVERSIZE.z + 1, 0.12, () => skiBag(b)));
  stage.piece("Bicycle in its box", (b) => bikeBox(b), [2.9, 0, 23.3], 0.15);
  stage.piece("Golf bag", (b) => golfBag(b), [2.35, 0, 22.55], 1.2);
  stage.piece("Guitar case", (b) => b.with(new THREE.Matrix4().makeRotationX(-0.16), () => guitarCase(b)), [3.3, 0.02, 23], Math.PI);
}

async function hall(stage: Stage) {
  const k = stage.kit;
  priorityLane(k);
  oversize(stage);
  stage.piece("Pushchair with a baby asleep", (b) => stroller(b), [28.7, 0, 15.6], -2.2);
  stage.piece("Pushchair at the oversize counter", (b) => stroller(b, { cloth: "#5b2f33", baby: false }), [2.6, 0, 20.1], 2);
  for (const [x0, x1] of [[8, 20], [28, 40]] as const) {
    for (const [n, z] of [7.4, 8.9, 10.4, 11.9].entries()) beltLine(k, n % 2 ? [[x0 + 1.4, z], [x1, z]] : [[x0, z], [x1 - 1.4, z]]);
    beltLine(k, [[x0, 7.4], [x0, 11.9]]);
    beltLine(k, [[x1, 8.9], [x1, 11.9]]);
  }
  for (const x of [6, 6.95, 7.9, 40.1, 41.05, 42]) k.at(x, 0, 16.6, 0, () => kiosk(k));
  for (const x of [5.7, 6.65, 7.6, 40.4, 41.35, 42.3]) k.at(x, 0, 15.7, Math.PI, () => kiosk(k));
  for (const x of [6.8, 41.2]) {
    k.box("laminate#1d3a5c", 3, 0.42, 0.12, x, 2.7, 16.15, { bevel: 0.008 });
    for (const s of [-1.45, 1.45]) k.cyl("steel", 0.03, 2.75, x + s, 0, 16.15, { sides: 18 });
    for (const s of [1, -1]) k.print(plateKey("SELF CHECK-IN", 2.6, 0.36, "#1d3a5c", "#ffffff"), 2.6, 0.36, x, 2.91, 16.15 + s * 0.0615, { ry: s > 0 ? 0 : Math.PI });
  }
  k.box("paint#22282e", 6.3, 2.75, 0.32, W / 2, 3.55, 14.6, { bevel: 0.012 });
  for (const s of [-2.6, 2.6]) k.cyl("steel", 0.025, T - 6.3, W / 2 + s, 6.3, 14.6, { sides: 14 });
  const board = screen(6.1, 2.55, (c, w, h, t) => {
    const minute = 27 + Math.floor(t / 60);
    flightTable(DEPARTURES.slice(0, 11).map((f, i) => (Math.floor(t * 1.2) % 2 && i === 2 ? { ...f, colour: "#2d5a35" } : f)), "Departures", { clock: `14:${String(minute % 60).padStart(2, "0")}` })(c, w, h);
  }, { x: W / 2, y: 4.92, z: 14.765 }, { pxPerM: 330, key: (t) => Math.floor(t * 1.2), lit: 1 });
  stage.add(board.mesh, "Departures board");
  stage.tick(board.update);
  stage.add(panel(6.1, 2.55, flightTable(DEPARTURES.slice(2, 13), "Departures"), { x: W / 2, y: 4.92, z: 14.435, ry: Math.PI }, { lit: 1, pxPerM: 330 }), "Departures board, back");
  hangingSign(stage, [12, 3.7, 19], 4.32, T, { front: { words: "Security and gates 1-24", icon: "plane", way: "left" }, back: { words: "Security and gates 1-24", icon: "plane", way: "right" } });
  hangingSign(stage, [36, 3.7, 19], 4.32, T, { front: { words: "Bag drop", icon: "bag", way: "ahead" }, back: { words: "Desks 23-34", icon: "bag", way: "left" } });
  stage.repeat("Seats", (b) => beamSeats(b, 5), [[24, 0, 20.4, 0], [24, 0, 19.65, Math.PI]]);
  stage.piece("Trolley rows", (t) => {
    for (const [x, n] of [[15.2, 11], [32.8, 8]] as const) for (let i = 0; i < n; i++) t.at(x, 0, D - 1.1 - i * 0.24, Math.PI, () => trolley(t));
  });
  stage.piece("Loose trolleys", (t) => {
    t.at(24.8, 0, 9.3, 2.4, () => trolley(t));
    t.at(3.6, 0, 12.4, 0.6, () => trolley(t));
  });
  stage.put(await scannedBag("soft-large"), [23.85, 0, 7.45], -0.4, "Large soft case");
  stage.put(await scannedBag("shoulder"), [23.45, 0, 8.05], 1.9, "Backpack");
  stage.put(await scannedBag("hard"), [22.5, 0, 8.7], 0.7, "Hard case");
  stage.piece("Bags on a trolley", (t) => {
    t.at(24.8, 0, 9.3, 2.4, () => {
      t.at(0, 0.21, -0.08, 0, () => bag(t, { ...BAGS[1]!, seed: 201, tag: false }));
      t.at(0.02, 0.21, 0.24, 0.05, () => bag(t, { ...BAGS[10]!, seed: 202, tag: false }));
    });
  });
  for (const [x, z, ry] of [[22, 22.6, Math.PI], [26, 22.6, Math.PI], [1, 6.4, Math.PI / 2], [46.8, 21, -Math.PI / 2]] as const) k.at(x, 0, z, ry, () => binStation(k));
  for (const [i, [x, z, ry]] of ([[21.9, 18.2, 0], [26.1, 18.2, 0], [3.4, 17.6, Math.PI / 2]] as const).entries()) k.at(x, 0, z, ry, () => lightBox(k, advert((["beach", "frozen-lake", "sunrise"] as const)[i]!)));
  for (const [x, z] of [[12.1, 6], [36.1, 6], [24.1, 17]] as const) domeCamera(k, x, T - 0.1, z);
  k.at(45.3, 0, 5.4, -Math.PI / 2, () => bagWrapper(k));
  k.at(43.9, 0, 6.9, -Math.PI / 2 - 0.2, () => floorScale(k));
  stage.piece("Bags in the queue", (b) => {
    for (const [i, x, z] of [[2, 17.45, 7.85], [11, 15.75, 8.5], [5, 14.1, 7.8], [12, 12.55, 8.55], [8, 10.95, 7.85], [0, 10.6, 8.3]] as const) b.at(x, 0, z, Math.PI / 2 + ((i * 7) % 5) * 0.09, () => bag(b, { ...BAGS[i]!, seed: 220 + i, tag: false, handle: i === 8 || i === 5 ? 0.35 : 0 }));
    b.at(deskX(7) + DESK.beltX, DESK.beltY + 0.01, Z - 0.42, Math.PI / 2, () => bag(b, { ...BAGS[1]!, seed: 240 }));
    b.at(deskX(5) + DESK.beltX, DESK.beltY + 0.01, Z - 0.42, Math.PI / 2, () => bag(b, { ...BAGS[7]!, seed: 241 }));
    b.at(deskX(7) + DESK.counterX + 0.08, DESK.top + 0.001, Z - 0.16, 0.2, () => passport(b));
  });
  for (const s of [0, 1]) for (const [i, z] of [6, 14, 22].entries()) {
    const face = s ? -1 : 1;
    k.at((s ? W : 0) + face * 0.032, 3.95, z, (face * Math.PI) / 2, () => wallAdvert(k, (["harbour", "meadow", "rocks", "beach", "sunrise", "frozen-lake"] as const)[s * 3 + i]!, 4, 2));
  }
  stage.piece("Cone", (t) => cone(t), [31.2, 0, 17.8], 0.3);
  for (let i = 2; i < 14; i++) k.box("paint#e8a81c", 1.5, 0.0016, 0.06, deskX(i), 0, Z + 1.5, { bevel: 0 });
}
