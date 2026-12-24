import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type AreaSpec, type Daylight, OUTSIDE, Stage } from "../area";
import type { Kit } from "../kit";
import { model } from "../models";
import { plateKey } from "../prints";
import { airliner, DOORS } from "../things/aircraft";
import { serviceDoor } from "../things/building";
import { baggageCart, chock, cone, uldContainer, uldDolly } from "../things/carts";
import { BAGS, lyingBag } from "../things/luggage";
import { barrier, beltLoader, containerLoader, controlTower, groundPower, jetBridge, lightMast, LOADER, pushbackTug, towbar } from "../things/ramp";
import { curtainWall } from "../things/terminal";

/**
 * Stand 12 and what surrounds it, in site metres: the terminal is at z > -12, the runway at z = -290.
 * The aircraft is parked nose-in on x = 8; its port side, with the jet bridge, faces +x, its hold doors -x.
 */
export const LOUNGE = { x0: -18, x1: 42, z0: -12, z1: 9, floor: 5.4, ceiling: 5 } as const;
export const STAND = { x: 8, noseZ: -24, front: -12, taxiway: -112, runway: -290 } as const;

/** From aircraft coordinates (nose tip at the origin, z to the tail) to the stand. */
export const parked = (x: number, y: number, z: number): [number, number, number] => [STAND.x - x, y, STAND.noseZ - z];

const mast = (x: number) => ({ at: [x, 17.6, -21] as [number, number, number], to: [x * 0.35 + 5, 0, -44] as [number, number, number], candela: 2200, colour: [1, 0.93, 0.8] as [number, number, number], angle: 0.95 });

export const APRON_SPEC: AreaSpec = {
  name: "apron",
  room: { min: [-24, 0, -66], max: [34, 9, -12] },
  eye: [-6, 2.4, -30],
  spacing: 5,
  exposure: { day: 0.72, sunset: 1, night: 0.8 },
  live: { centre: [6, 0, -42], radius: 46 },
  outside: {
    day: { ...OUTSIDE.day, haze: { colour: "#b9c6d2", density: 0.0011 } },
    sunset: { ...OUTSIDE.sunset, haze: { colour: "#c98f6a", density: 0.0016 } },
    night: { ...OUTSIDE.night, spots: [mast(-17), mast(31)], haze: { colour: "#07090d", density: 0.0014 } },
  },
};

export async function apron(renderer: THREE.WebGLRenderer, opts: { baked?: boolean; daylight?: Daylight } = {}) {
  const stage = new Stage();
  terminalFront(stage.kit, false);
  await airside(stage);
  return stage.finish(renderer, APRON_SPEC, opts);
}

/** Everything outside the terminal; the gate lounge looks out on it. `forwardHold: false` leaves the forward hold to its own area. */
export async function airside(stage: Stage, { forwardHold = true } = {}) {
  const k = stage.kit;
  ground(k);
  k.at(STAND.x, 0, STAND.noseZ, Math.PI, () => airliner(k, { open: ["l1", "holdFront", "holdAft"] }));
  insides(k, forwardHold);
  const door = DOORS.l1;
  jetBridge(k, [27, 5.2, -12.4], [27, 4.45, -19.5], parked(-1.72, door.y0, (door.s0 + door.s1) / 2) as [number, number, number]);
  neighbours(k);
  far(k);
  masts(k);
  await equipment(stage);
}

function ground(k: Kit) {
  const slab = 7.5;
  k.floor("slab#9b9991", -150, -100, 150, -12, 0);
  for (let x = -150 + slab / 2; x < 150; x += slab) k.box("rubber#4c4b48", 0.022, 0.002, 88, x, -0.0008, -56, { bevel: 0 });
  for (let z = -98; z < -12; z += slab) k.box("rubber#4c4b48", 300, 0.002, 0.022, 0, -0.0008, z, { bevel: 0 });
  const paint = (w: number, d: number, x: number, z: number, colour = "#d8a512", ry = 0) => k.box(`paint${colour}`, w, 0.002, d, x, 0.0006, z, { bevel: 0, ry });
  // Service road along the terminal.
  for (const z of [-13.2, -19.4]) paint(300, 0.15, 0, z, "#dcdcd6");
  for (let x = -148; x < 148; x += 4) paint(2, 0.12, x, -16.3, "#dcdcd6");
  // Stand: lead-in line with stop bars, safety lines, equipment boxes, numbers.
  for (const x of [-36, STAND.x, 52]) {
    paint(0.18, 78, x, -61);
    paint(0.32, 78, x, -61.001, "#26282a");
    for (const [z, words] of [[-28, "737"], [-29.6, "A320"]] as const) {
      paint(2.4, 0.18, x, z);
      k.print(plateKey(words, 0.9, 0.4, "#d8a512", "#1b1c1e"), 0.9, 0.4, x + 1.9, 0.004, z, { rx: -Math.PI / 2, ry: Math.PI });
    }
    for (const s of [-1, 1]) {
      paint(0.15, 46, x + s * 20.5, -45, "#b52a1c");
      paint(0.12, 14, x + s * 8.4, -29, "#b52a1c", s * 0.35);
    }
    paint(41, 0.15, x, -22, "#b52a1c");
    paint(41, 0.15, x, -68, "#b52a1c");
  }
  k.print(plateKey("12", 2.6, 2.6, "#d8a512", "#1b1c1e"), 2.6, 2.6, STAND.x + 3.4, 0.004, -66, { rx: -Math.PI / 2, ry: Math.PI });
  for (const [x, z, w, d] of [[-19, -28, 8, 12], [-19, -44, 8, 14]] as const) {
    for (const s of [-1, 1]) {
      paint(0.12, d, x + (s * w) / 2, z, "#dcdcd6");
      paint(w, 0.12, x, z + (s * d) / 2, "#dcdcd6");
    }
    for (let i = -3; i < 4; i++) paint(0.12, w * 0.7, x + i * 1.1, z, "#dcdcd6", 0.6);
  }
  // Drain with its grating, hydrant pits.
  k.box("steel#5f6264", 120, 0.012, 0.4, 0, -0.008, -69.5, { bevel: 0.002 });
  for (const [x, z] of [[-5, -43], [21, -44], [-6, -52]] as const) {
    k.cyl("steel#6d7072", 0.36, 0.014, x, 0, z, { sides: 36 });
    paint(1.6, 0.12, x, z - 1, "#b52a1c");
    paint(1.6, 0.12, x, z + 1, "#b52a1c");
  }
  const random = mulberry32(12);
  for (let i = 0; i < 46; i++) {
    const s = 0.5 + random() * 2.2;
    const [x, z] = i < 18 ? [STAND.x + (random() - 0.5) * 13, -27 - random() * 26] : [-30 + random() * 76, -13 - random() * 52];
    k.stain("stain_oil", s, s, x, z, 0.004, random() * 6);
  }
  for (const [x, z, ry] of [[-6, -34, 0.1], [-9, -30, -0.4], [2, -21, 0], [-20, -16, Math.PI / 2], [18, -16, Math.PI / 2], [44, -16, Math.PI / 2], [-14, -40, 0.9], [8, -44, 0]] as const)
    for (const s of [-0.75, 0.75]) k.stain("stain_tyre", 0.8, 13, x + Math.cos(ry) * s, z - Math.sin(ry) * s, 0.0045, ry);
}

/** What is seen of the building from outside: bag hall doors below, the lounge behind glass above. */
export function terminalFront(k: Kit, lounge: boolean) {
  const z = STAND.front;
  const [x0, x1] = [-62, 74];
  const w = x1 - x0;
  const cx = (x0 + x1) / 2;
  const doors = [-20, -6, 8, 40].map((x) => ({ u0: x - x0, u1: x - x0 + 6, v0: 0, v1: 4 }));
  k.wall("block#bab7af", x0, z + 2, x1, z + 2, 0, 5, 0.3, doors);
  for (const d of doors) {
    const x = x0 + (d.u0 + d.u1) / 2;
    k.box("corrugated#a9aeb1", 6, 0.9, 0.05, x, 3.1, z + 2, { bevel: 0.002 });
    for (const s of [-1, 1]) {
      k.box("paint#d8a512", 0.2, 1.1, 0.2, x + s * 3.25, 0, z + 1.55, { bevel: 0.03 });
      k.box("rubber#17181a", 0.205, 0.14, 0.205, x + s * 3.25, 0.5, z + 1.55, { bevel: 0.01 });
    }
    k.box("glow14#fff0d8", 1.6, 0.05, 0.16, x, 4.55, z + 1.7, { bevel: 0 });
    // The lit hall behind.
    k.box("block#a7a49c", 9, 5, 0.2, x, 0, z + 11);
    k.floor("concrete", x - 5, z + 2, x + 5, z + 11, 0.002);
    for (const dz of [4, 8]) k.box("glow18#fff6ea", 2.4, 0.05, 0.14, x, 4.6, z + dz, { bevel: 0 });
  }
  for (const x of [-26, 20, 33, 60]) serviceDoor(k, x, z + 1.82, { ry: Math.PI, colour: "#6f7d86" });
  // Upper floor overhang on columns.
  k.box("paint#d9dad5", w, 0.55, 9, cx, 4.85, z + 4.5, { bevel: 0.02 });
  for (let x = x0 + 4; x < x1; x += 8) k.box("concrete#b0ada5", 0.6, 4.9, 0.6, x, 0, z + 0.7, { bevel: 0.03 });
  const parts: [number, number][] = lounge ? [[x0, LOUNGE.x0], [LOUNGE.x1, x1]] : [[x0, x1]];
  for (const [a, b] of parts) k.at((a + b) / 2, 5.4, z, 0, () => curtainWall(k, b - a, 5.4, { module: 2, transoms: [2.7], sill: 0.4, frame: "paint#4b5257" }));
  k.box("paint#e2e3de", w + 3, 0.5, 14, cx, 10.8, z + 5, { bevel: 0.05 });
  k.box("alu", w + 3.04, 0.12, 0.1, cx, 11.3, z - 2, { bevel: 0.01 });
  if (lounge) return;
  // The lounge seen from below: ceiling lamps, back wall, a few lit shop fronts.
  k.floor("wood#b39470", x0, z, x1, z + 12, 10.4, true);
  k.box("wall#cfccc3", w, 5, 0.2, cx, 5.4, z + 12);
  k.floor("carpet", x0, z, x1, z + 12, 5.42);
  for (let x = x0 + 2; x < x1; x += 4) for (const dz of [2, 5, 8, 11]) k.cyl("glow30#fff0dc", 0.09, 0.02, x, 10.37, z + dz, { sides: 16 });
  for (const x of [-50, -30, -8, 12, 44, 62]) k.box("glow3#ffe3bd", 9, 2.6, 0.05, x, 6, z + 11.86, { bevel: 0 });
  for (const x of [-44, -18, 10, 48]) {
    k.box("paint#b9bdbd", 6, 2.2, 3.4, x, 11.3, z + 8, { bevel: 0.03 });
    for (let i = 0; i < 3; i++) k.cyl("paint#5c6266", 0.7, 0.3, x - 2 + i * 2, 13.5, z + 8, { sides: 28 });
  }
}

/** The entry with its galley side, seen through the open front door; in aircraft metres. */
export function entrySeen(k: Kit) {
  const d = DOORS.l1;
  const mid = (d.s0 + d.s1) / 2;
  k.box("paint#dcd9d0", 0.04, 2, 2.2, 0.75, d.y0, mid, { bevel: 0 });
  k.box("carpet#2c3a4c", 2.3, 0.03, 2.2, -0.5, d.y0 - 0.03, mid, { bevel: 0 });
  k.box("paint#e3e1da", 2.3, 0.03, 2.2, -0.5, d.y0 + 2.02, mid, { bevel: 0 });
  for (const s of [-1.05, 1.05]) k.box("paint#dcd9d0", 2.3, 2, 0.04, -0.5, d.y0, mid + s, { bevel: 0 });
  k.box("glow9#fff3df", 0.7, 0.01, 0.12, -0.7, d.y0 + 2.005, mid, { bevel: 0 });
}

/** Seen through the open doors: the entry with its galley side, and both lined holds with bags. */
function insides(k: Kit, forwardHold: boolean) {
  k.at(STAND.x, 0, STAND.noseZ, Math.PI, () => {
    entrySeen(k);
    for (const [h, y1] of [[DOORS.holdFront, 2.42], [DOORS.holdAft, 2.42]] as const) {
      if (h === DOORS.holdFront && !forwardHold) continue;
      const c = (h.s0 + h.s1) / 2;
      const y0 = h.y0 - 0.02;
      k.box("tread#a5a8aa", 2.7, 0.02, 4.4, 0.25, y0 - 0.02, c, { bevel: 0 });
      k.box("paint#d2cdbd", 2.7, 0.02, 4.4, 0.25, y1, c, { bevel: 0 });
      k.box("paint#cfcaba", 0.02, y1 - y0, 4.4, -1.1, y0, c, { bevel: 0 });
      for (const s of [-2.2, 2.2]) k.box("paint#cfcaba", 2.7, y1 - y0, 0.02, 0.25, y0, c + s, { bevel: 0 });
      k.box("glow8#fff0d6", 0.1, 0.01, 0.3, 0.4, y1 - 0.012, c, { bevel: 0 });
    }
  });
}

/** Aircraft on the stands either side, so that no view ends in an empty apron. */
function neighbours(k: Kit) {
  k.at(-36, 0, STAND.noseZ, Math.PI, () => airliner(k));
  k.at(52, 0, STAND.noseZ, Math.PI, () => airliner(k));
  jetBridge(k, [-17, 5.2, -12.4], [-17, 4.45, -19.5], [-34.28, 2.69, -28.68]);
  jetBridge(k, [71, 5.2, -12.4], [71, 4.45, -19.5], [53.72, 2.69, -28.68]);
}

function masts(k: Kit) {
  for (const x of [-60, -17, 31, 76]) k.at(x, 0, -20.6, Math.PI, () => lightMast(k));
}

/** Taxiway, grass, runway, tower, hangars, tree line and hills. */
function far(k: Kit) {
  const { taxiway, runway } = STAND;
  k.floor("grass", -900, -1300, 900, -100, -0.06);
  k.floor("grass", -900, -100, -150, 200, -0.06);
  k.floor("grass", 150, -100, 900, 200, -0.06);
  k.floor("asphalt#55554f", -900, taxiway - 12, 900, taxiway + 12, -0.02);
  k.box("paint#d8a512", 1800, 0.004, 0.2, 0, -0.02, taxiway, { bevel: 0 });
  for (const s of [-1, 1]) k.box("paint#d8a512", 1800, 0.004, 0.16, 0, -0.02, taxiway + s * 11.4, { bevel: 0 });
  for (const x of [-120, 120]) k.floor("asphalt#55554f", x - 14, runway, x + 14, taxiway, -0.03);
  k.floor("asphalt#4b4b48", -900, runway - 22.5, 900, runway + 22.5, -0.01);
  for (let x = -880; x < 900; x += 60) k.box("paint#dcdcd6", 30, 0.004, 0.9, x, -0.01, runway, { bevel: 0 });
  for (const s of [-1, 1]) k.box("paint#dcdcd6", 1800, 0.004, 0.9, 0, -0.01, runway + s * 21.6, { bevel: 0 });
  for (let x = -400; x <= 400; x += 25) for (const s of [-1, 1]) {
    k.cyl("glow6#4f7dff", 0.09, 0.2, x, -0.02, taxiway + s * 13, { sides: 10 });
    k.cyl("glow8#fff2d0", 0.1, 0.25, x, -0.02, runway + s * 24, { sides: 10 });
  }
  k.at(-172, 0, -64, 0, () => controlTower(k));
  k.box("paint#c9cbc6", 30, 7, 16, -172, 0, -46, { bevel: 0.05 });
  // Hangars and the cargo area.
  for (const [x, z, w, h, d] of [[190, -90, 70, 19, 46], [275, -80, 80, 22, 50], [-260, -70, 70, 17, 40], [-345, -80, 60, 15, 40]] as const) {
    k.box("corrugated#b5b9ba", w, h, d, x, 0, z, { bevel: 0.05 });
    k.box("paint#7d878d", w * 0.8, h * 0.78, 0.4, x, 0, z - d / 2 - 0.2);
    k.box("paint#8e979c", w + 1, 0.8, d + 1, x, h, z);
  }
  // Trees along the fence: ragged clumps, dark against the hills.
  const random = mulberry32(77);
  for (let i = 0; i < 300; i++) {
    const x = -880 + (i / 300) * 1760 + random() * 6;
    const h = 7 + random() * 8;
    k.geo(`grass${["#2f3b22", "#384628", "#29351f"][i % 3]}`, crown(h * 0.55, h, i), new THREE.Matrix4().setPosition(x, 0, -470 - random() * 60));
  }
  for (const [z, h, colour, seed] of [[-1000, 60, "#4c5a4b", 3], [-1250, 120, "#5d6d72", 9]] as const) {
    const shape = new THREE.Shape([new THREE.Vector2(-1300, -4)]);
    for (let i = 0; i <= 80; i++) {
      const u = i / 80;
      shape.lineTo(-1300 + u * 2600, h * (0.35 + 0.3 * Math.sin(u * 7 + seed) + 0.2 * Math.sin(u * 17 + seed * 2) + 0.08 * Math.sin(u * 43 + seed)));
    }
    shape.lineTo(1300, -4);
    k.extrude(`grass${colour}`, shape, 1, { bevel: 0, matrix: new THREE.Matrix4().setPosition(0, 0, z) });
  }
}

function crown(r: number, h: number, seed: number) {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.getAttribute("position");
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = 1 + 0.22 * Math.sin(v.x * 5 + seed) * Math.sin(v.y * 6 + seed * 1.7) + 0.16 * Math.sin(v.z * 9 + seed * 2.3);
    p.setXYZ(i, v.x * r * n, h * 0.5 + v.y * h * 0.52 * n, v.z * r * n);
  }
  g.computeVertexNormals();
  return g;
}

async function equipment(stage: Stage) {
  const k = stage.kit;
  const front = DOORS.holdFront;
  const at = parked(1.83, front.y0, (front.s0 + front.s1) / 2);
  // Belt loader at the forward hold, pointing +x, its end just clear of the skin.
  const reach = LOADER.length / 2 - 0.2;
  stage.piece("Belt loader", (b) => beltLoader(b, front.y0 + 0.16), [at[0] - reach - 0.18, 0, at[2]], Math.PI / 2);
  stage.piece("Bags on the loader", (b) => {
    const rise = (front.y0 + 0.16 - LOADER.low) / 7.75;
    for (const [i, d] of [1.2, 3.1, 5.4].entries())
      b.with(new THREE.Matrix4().makeRotationZ(Math.atan(rise)).setPosition(at[0] - 7.9 + d, LOADER.low + rise * d + 0.01, at[2] - 0.12), () => lyingBag(b, { ...BAGS[[7, 3, 11][i]!]!, seed: 401 + i }));
  });
  // Cart train beside its low end, with a tug.
  const tug = await model("baggage-tractor", 1.95);
  const carts = [0, 3.7, 7.4];
  for (const [i, dz] of carts.entries()) {
    stage.piece(`Baggage cart ${i + 1}`, (b) => {
      baggageCart(b, { covered: i !== 0, number: 331 + i });
      for (let n = 0; n < 5; n++) b.at(-0.95 + (n % 3) * 0.95, 0.52 + (n > 2 ? 0.29 : 0), (n % 2 ? 0.12 : -0.1), Math.PI / 2 + n * 0.05, () => lyingBag(b, { ...BAGS[(n * 3 + i * 5) % 14]!, seed: n + i * 9 + 600 }));
    }, [at[0] - 10.2, 0, at[2] - 1.5 - dz + 3.7], Math.PI / 2);
  }
  const train = new THREE.Group();
  train.add(tug.clone());
  train.position.set(at[0] - 10.2, 0, at[2] + 5.9);
  stage.add(train, "Baggage tug");
  // A second train on the service road, driving past.
  const passing = new THREE.Group();
  passing.add(tug.clone());
  passing.rotation.y = Math.PI / 2;
  stage.add(passing, "Passing tug");
  const trailers = [0, 1].map((i) => stage.piece(`Passing cart ${i + 1}`, (b) => baggageCart(b, { covered: true, number: 344 + i, colour: "#c9ccce" }), [0, 0, 0]));
  stage.tick((t) => {
    const x = -34 + ((t * 4.2) % 90);
    passing.position.set(x, 0, -14.7);
    for (const [i, c] of trailers.entries()) c.position.set(x - 3.6 - i * 3.7, 0, -14.7);
  });
  stage.piece("Pushback tug", (b) => {
    pushbackTug(b);
    b.at(0, 0, 2.7, 0, () => towbar(b, 4.1));
  }, [STAND.x, 0, -20.9], Math.PI);
  stage.piece("Ground power unit", (b) => groundPower(b), [STAND.x - 4.4, 0, -26.4], -0.5);
  k.pipe("rubber#1b1c1e", [[STAND.x - 3.9, 0.9, -26.8], [STAND.x - 3.2, 0.03, -27.2], [STAND.x - 2, 0.03, -28.6], [STAND.x - 0.9, 0.03, -28.2], [STAND.x - 0.75, 1.5, -27.9]], 0.026, { bend: 0.5 });
  const fuel = await model("fuel-truck", 3.1);
  const truck = new THREE.Group();
  truck.add(fuel);
  // Ahead of the right wing, its hose to the coupling under the leading edge 7.6 m out (Boeing D6-58325-7, sheets 5-3 and 5-22).
  truck.position.set(-7.2, 0, -41);
  truck.rotation.y = 0.45;
  stage.add(truck, "Fuel truck");
  k.pipe("rubber#1b1c1e", [[-5.6, 0.8, -42], [-4.9, 0.06, -42.2], [-1.4, 0.06, -43.4], [0.3, 0.5, -43.2], [0.42, 2.5, -43.1]], 0.05, { bend: 0.6 });
  // Wide-body gear waiting in the hatched boxes.
  stage.piece("Container loader", (b) => containerLoader(b), [-19, 0, -44.5], Math.PI);
  for (let i = 0; i < 3; i++)
    stage.piece(`Container dolly ${i + 1}`, (b) => {
      uldDolly(b);
      b.at(-0.22, 0.49, 0, 0, () => uldContainer(b, { code: `AKE ${40817 + i * 203} NW` }));
    }, [-19 + (i % 2) * 0.1, 0, -24.4 - i * 3.3], i === 1 ? Math.PI : 0);
  // Chocks at the wheels, cones at the nose, wing tips, engines and tail.
  stage.piece("Chocks", (b) => {
    for (const [x, z] of [[2.86, 19.6], [-2.86, 19.6], [0, 4]] as const)
      for (const s of [-1, 1]) {
        const p = parked(x, 0, z + s * (z < 5 ? 0.42 : 0.66));
        b.at(p[0], 0, p[2], Math.PI / 2, () => chock(b));
      }
  });
  stage.piece("Cones", (b) => {
    for (const [x, z] of [[0, -1.6], [6.4, 11.6], [-6.4, 11.6], [18.2, 23], [-18.2, 23], [0, 40.6], [3.1, 10.9]] as const) {
      const p = parked(x, 0, z);
      b.at(p[0], 0, p[2], x, () => cone(b));
    }
  });
  stage.piece("Barriers", (b) => {
    for (let i = 0; i < 5; i++) b.at(23 + i * 1.55, 0, -22.4, 0, () => barrier(b, i % 2 === 1));
  });
}
