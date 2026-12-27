import { mulberry32 } from "film-stage/random";
import * as THREE from "three";

import { type AreaSpec, type BuildOptions, OUTSIDE, Stage } from "../area";
import type { Kit } from "../kit";
import { model } from "../models";
import { plateKey } from "../prints";
import { airliner, DOORS } from "../things/aircraft";
import { ridge } from "../things/airfield";
import { serviceDoor } from "../things/building";
import { entrySeen } from "../things/entry";
import { baggageCart, chock, cone, uldContainer, uldDolly } from "../things/carts";
import { BAGS, lyingBag } from "../things/luggage";
import { barrier, beltLoader, containerLoader, controlTower, groundPower, HOOD, jetBridge, lightMast, LOADER, pushbackTug, towbar } from "../things/ramp";
import { curtainWall } from "../things/terminal";
import { fuelTruck } from "../things/vehicles";
import { plant, treeLine } from "../things/woods";

export const LOUNGE = { x0: -18, x1: 42, z0: -12, z1: 9, floor: 5.4, ceiling: 5 } as const;
export const STAND = { x: 8, noseZ: -24, front: -12, taxiway: -112, runway: -290 } as const;

const STANDS = [[-44, 11], [STAND.x, 12], [52, 14]] as const;

export const parked = (x: number, y: number, z: number): [number, number, number] => [STAND.x - x, y, STAND.noseZ - z];

const MASTS = [-60, -17, 31, 76] as const;
const mast = (x: number) => ({ at: [x, 17.6, -21] as [number, number, number], to: [x * 0.35 + 5, 0, -44] as [number, number, number], candela: 2200, colour: [1, 0.93, 0.8] as [number, number, number], angle: 0.95 });

export const APRON_SPEC: AreaSpec = {
  name: "apron",
  room: { min: [-24, 0, -66], max: [34, 9, -12] },
  eye: [-6, 2.4, -30],
  near: 0.1,
  far: 2000,
  spacing: 5,
  exposure: { day: 0.72, overcast: 1.8, sunset: 1, night: 0.8 },
  live: { centre: [6, 0, -42], radius: 46 },
  outside: {
    day: { ...OUTSIDE.day, haze: { colour: "#b9c6d2", density: 0.0011 } },
    overcast: OUTSIDE.overcast,
    sunset: { ...OUTSIDE.sunset, haze: { colour: "#c98f6a", density: 0.0016 } },
    night: { ...OUTSIDE.night, spots: MASTS.map(mast), haze: { colour: "#07090d", density: 0.0014 } },
  },
};

export async function apron(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}) {
  const stage = new Stage();
  terminalFront(stage.kit, false);
  await airside(stage, renderer);
  return stage.finish(renderer, APRON_SPEC, opts);
}

export async function airside(stage: Stage, renderer: THREE.WebGLRenderer, { forwardHold = true } = {}) {
  const k = stage.kit;
  ground(k);
  k.at(STAND.x, 0, STAND.noseZ, Math.PI, () => airliner(k, { open: ["l1", "holdFront", "holdAft"] }));
  insides(k, forwardHold);
  const door = DOORS.l1;
  const [dx, dy, dz] = parked(-1.72, door.y0, (door.s0 + door.s1) / 2);
  jetBridge(k, 12, [27, 5.2, -12.4], [27, 4.45, -19.5], [dx, dy, dz + HOOD]);
  neighbours(k);
  far(k);
  masts(k);
  await equipment(stage);
  await plant(stage, renderer, treeLine(-880, 880, -470, 420, 77));
}

export function ground(k: Kit) {
  const slab = 7.5;
  k.floor("slab#9b9991", -150, -100, 150, -9.9, 0);
  k.floor("asphalt#4f4e4a", -150, -9.9, 150, 60, -0.02);
  k.floor("grass", -150, 60, 150, 200, -0.06);
  for (const [a, b] of [[-150, -62], [74, 150]] as const) {
    k.box("block#b9b8b1", b - a, 2.4, 0.2, (a + b) / 2, 0, -9.6, { bevel: 0.01 });
    k.box("concrete#a5a39b", b - a, 0.08, 0.3, (a + b) / 2, 2.4, -9.6, { bevel: 0.01 });
  }
  for (let x = -150 + slab / 2; x < 150; x += slab) k.box("rubber#4c4b48", 0.022, 0.002, 90, x, -0.0008, -55, { bevel: 0 });
  for (let z = -98; z < -10; z += slab) k.box("rubber#4c4b48", 300, 0.002, 0.022, 0, -0.0008, z, { bevel: 0 });
  const paint = (w: number, d: number, x: number, z: number, colour = "#d8a512", ry = 0) => k.box(`paint${colour}`, w, 0.002, d, x, 0.0006, z, { bevel: 0, ry });
  for (const z of [-13.2, -19.4]) paint(300, 0.15, 0, z, "#dcdcd6");
  for (let x = -148; x < 148; x += 4) paint(2, 0.12, x, -16.3, "#dcdcd6");
  for (const [x, number] of STANDS) {
    k.print(plateKey(String(number), 2.6, 2.6, "#d8a512", "#1b1c1e"), 2.6, 2.6, x + 3.4, 0.004, -66, { rx: -Math.PI / 2, ry: Math.PI });
    paint(0.18, 78, x, -61);
    for (const s of [-1, 1]) paint(0.07, 78, x + s * 0.125, -61, "#26282a");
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
  for (const [x, z, w, d] of [[-19, -28, 8, 12], [-19, -44, 8, 14]] as const) {
    for (const s of [-1, 1]) {
      paint(0.12, d, x + (s * w) / 2, z, "#dcdcd6");
      paint(w, 0.12, x, z + (s * d) / 2, "#dcdcd6");
    }
    for (let i = -3; i < 4; i++) paint(0.12, w * 0.7, x + i * 1.1, z, "#dcdcd6", 0.6);
  }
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
  for (let i = 0; i < 16; i++)
    for (let j = 0; j < 11; j++) {
      if (random() < 0.45) continue;
      const [x, z] = [-150 + slab * (13 + i), -98 + slab * (j + 0.5)];
      k.stain("stain_slab", slab - 0.03, slab - 0.03, x, z, 0.0036, (Math.floor(random() * 4) * Math.PI) / 2);
      if (random() < 0.4) k.stain("stain_slab", slab - 0.03, slab - 0.03, x, z, 0.0037, (Math.floor(random() * 4) * Math.PI) / 2);
    }
  for (let i = 0; i < 26; i++) k.stain("stain_tyre", 0.5 + random() * 0.4, 6 + random() * 12, -30 + random() * 74, -15 - random() * 6, 0.0044, Math.PI / 2 + (random() - 0.5) * 0.12);
  for (const [x, z, ry] of [[-6, -34, 0.1], [-9, -30, -0.4], [2, -21, 0], [-20, -16, Math.PI / 2], [18, -16, Math.PI / 2], [44, -16, Math.PI / 2], [-14, -40, 0.9], [8, -44, 0]] as const)
    for (const s of [-0.75, 0.75]) k.stain("stain_tyre", 0.8, 13, x + Math.cos(ry) * s, z - Math.sin(ry) * s, 0.0045, ry);
}

export function terminalFront(k: Kit, lounge: boolean, gate?: number) {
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
    k.box("block#a7a49c", 9, 5, 0.2, x, 0, z + 11);
    k.floor("concrete", x - 5, z + 2, x + 5, z + 11, 0.002);
    for (const dz of [4, 8]) k.box("glow18#fff6ea", 2.4, 0.05, 0.14, x, 4.6, z + dz, { bevel: 0 });
  }
  for (const x of [-26, 20, 33, 60]) serviceDoor(k, x, z + 1.82, { ry: Math.PI, colour: "#6f7d86" });
  k.box("paint#d9dad5", w, 0.5, 9, cx, 4.85, z + 4.5, { bevel: 0.02 });
  for (let x = x0 + 4; x < x1; x += 8) k.box("concrete#b0ada5", 0.6, 4.9, 0.6, x, 0, z + 0.7, { bevel: 0.03 });
  const parts: [number, number][] = lounge ? [[x0, LOUNGE.x0], [LOUNGE.x1, x1]] : gate === undefined ? [[x0, x1]] : [[x0, gate - 6], [gate + 6, x1]];
  for (const [a, b] of parts) k.at((a + b) / 2, 5.4, z, 0, () => curtainWall(k, b - a, 5.4, { module: 2, transoms: [2.7], sill: 0.4, frame: "paint#4b5257" }));
  k.box("paint#e2e3de", w + 3, 0.5, 14, cx, 10.8, z + 5, { bevel: 0.05 });
  k.box("alu", w + 3.04, 0.12, 0.1, cx, 11.3, z - 2, { bevel: 0.01 });
  if (lounge) return;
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

export function insides(k: Kit, forwardHold: boolean) {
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

export function neighbours(k: Kit, front = -12.4) {
  for (const [x, number] of [STANDS[0], STANDS[2]]) {
    k.at(x, 0, STAND.noseZ, Math.PI, () => airliner(k));
    jetBridge(k, number, [x + 19, 5.2, front], [x + 19, 4.45, -19.5], [x + 1.72, 2.69, -28.68]);
  }
}

function masts(k: Kit) {
  for (const x of MASTS) k.at(x, 0, -20.6, Math.PI, () => lightMast(k));
}

export function far(k: Kit) {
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
  for (const [x, z, w, h, d] of [[190, -90, 70, 19, 46], [275, -80, 80, 22, 50], [-260, -70, 70, 17, 40], [-345, -80, 60, 15, 40]] as const) {
    k.box("corrugated#b5b9ba", w, h, d, x, 0, z, { bevel: 0.05 });
    k.box("paint#7d878d", w * 0.8, h * 0.78, 0.4, x, 0, z - d / 2 - 0.2);
    k.box("paint#8e979c", w + 1, 0.8, d + 1, x, h, z);
    k.box("paint#41637f", w + 0.3, 1.4, d + 0.3, x, h - 3, z, { bevel: 0 });
    k.box("block#a5a299", w + 0.3, 1.6, d + 0.3, x, 0, z, { bevel: 0 });
    for (let u = -w * 0.42; u < w * 0.42; u += 6) {
      k.box("glassDark", 4.4, 1.3, 0.1, x + u + 3, 3.6, z + d / 2 + 0.06, { bevel: 0 });
      k.box("paint#8b9194", 0.18, h, 0.18, x + u, 0, z + d / 2 + 0.12, { bevel: 0 });
    }
    for (const u of [-0.3, 0.22]) k.box("paint#6d7a82", 4.6, 4.8, 0.14, x + u * w, 0, z + d / 2 + 0.2, { bevel: 0 });
  }
  ridge(k, -1000, 60, "#4c5a4b", 3);
  ridge(k, -1250, 120, "#5d6d72", 9);
}

export async function equipment(stage: Stage) {
  const k = stage.kit;
  const reach = LOADER.length / 2 - 0.2;
  const loaderAt = (door: typeof DOORS.holdFront | typeof DOORS.holdAft, name: string, number: number, load: readonly number[]) => {
    const at = parked(1.83, door.y0, (door.s0 + door.s1) / 2);
    stage.piece(name, (b) => beltLoader(b, door.y0 + 0.16, number), [at[0] - reach - 0.18, 0, at[2]], Math.PI / 2);
    stage.piece(`Bags on the ${name.toLowerCase()}`, (b) => {
      const rise = (door.y0 + 0.16 - LOADER.low) / 7.75;
      for (const [i, d] of load.entries())
        b.with(new THREE.Matrix4().makeRotationZ(Math.atan(rise)).setPosition(at[0] - 7.9 + d, LOADER.low + rise * d + 0.01, at[2] - 0.12), () => lyingBag(b, { ...BAGS[(number + i * 5) % 14]!, seed: 401 + number * 7 + i }));
    });
    return at;
  };
  const at = loaderAt(DOORS.holdFront, "Belt loader", 7, [1.45, 3.3, 5.5, 0.42]);
  const aft = loaderAt(DOORS.holdAft, "Rear belt loader", 12, [2.4, 6.1, 0.42]);
  stage.piece("Cart at the rear hold", (b) => {
    baggageCart(b, { covered: false, number: 352 });
    for (let n = 0; n < 4; n++) b.at(-0.95 + (n % 3) * 0.95, 0.52 + (n > 2 ? 0.29 : 0), (n % 2 ? 0.1 : -0.1), Math.PI / 2 + n * 0.06, () => lyingBag(b, { ...BAGS[(n * 5 + 2) % 14]!, seed: n + 680 }));
  }, [aft[0] - 9.9, 0, aft[2] - 1.2], Math.PI / 2 + 0.12);
  const tug = await model("baggage-tractor", 2);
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
  const fuel = await fuelTruck(stage);
  fuel.position.set(-7.9, 0, -41);
  fuel.rotation.y = -0.8;
  k.pipe("rubber#1b1c1e", [[-5, 0.8, -43.6], [-4.4, 0.06, -43.8], [-1.4, 0.06, -43.4], [0.3, 0.5, -43.2], [0.42, 2.5, -43.1]], 0.05, { bend: 0.6 });
  stage.piece("Container loader", (b) => containerLoader(b), [-19, 0, -44.5], Math.PI);
  for (let i = 0; i < 3; i++)
    stage.piece(`Container dolly ${i + 1}`, (b) => {
      uldDolly(b);
      b.at(-0.22, 0.49, 0, 0, () => uldContainer(b, { code: `AKE ${40817 + i * 203} NW` }));
    }, [-19.4 + (i % 2) * 0.1, 0, -24.4 - i * 3.3], i === 1 ? Math.PI : 0);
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
