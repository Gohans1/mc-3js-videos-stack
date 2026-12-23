import { fbm } from "film-stage/nature";
import * as THREE from "three";

export const smooth = (v: number, a: number, b: number) => THREE.MathUtils.smoothstep(v, a, b);
export const lerp = THREE.MathUtils.lerp;

export const LANE = 3.6;
export const LANES = 5;
export const INNER = 1.5;
export const EDGE = INNER + LANE * LANES;
export const SHOULDER = EDGE + 3;
export const RAIL_X = SHOULDER + 0.7;
export const FENCE_X = 30.5;
export const LION_AT: [number, number] = [30.8, 160.0];
export const FIELD_Z = 160;
export const ROAD_Z: [number, number] = [-2600, 2000];

export const BRIDGE = { z: -60, half: 18, top: 8.4, under: 6.7, west: -31, east: 75, abutW: -26.4, abutE: 70.2, pier: 49 };
export const WALL_LENGTHS = 10;
export const DECK_SOIL = BRIDGE.top + 0.34;
export const WING = 8;
export const TUNNEL_Z = 210;
export const CULVERT = { z: TUNNEL_Z, floor: -5.5, wide: 3.8, tall: 3.3, wall: 0.35 };
export const WIDE = { z: TUNNEL_Z, floor: -5.5, wide: 30, tall: 4.6, wall: 0.6, ramp: 21 };
export const HEADWALL_TOP = WIDE.floor + WIDE.tall + 1.125;
export const FENCE_GAPS: [number, number][] = [[BRIDGE.z + 27, BRIDGE.z + 72], [BRIDGE.z - 72, BRIDGE.z - 27]];
export const laneX = (lane: number, side: 1 | -1) => side * (INNER + LANE * (lane + 0.5));

export const AGOURA = { x: 61, half: 4.6, bend: 60 };
export const agouraX = (z: number) => AGOURA.x + (z > AGOURA.bend ? (z - AGOURA.bend) ** 2 / 110 : 0);
const agouraSlope = (z: number) => (z > AGOURA.bend ? (2 * (z - AGOURA.bend)) / 110 : 0);
export const agouraDistance = (x: number, z: number) => Math.abs(x - agouraX(z)) / Math.hypot(1, agouraSlope(z));

export function natural(x: number, z: number) {
  const west = smooth(-x, 27, 175) ** 1.25 * (88 + 70 * fbm(z * 0.0042 + 3.1, x * 0.004 - 1.7, 3));
  const east = smooth(x, 150, 520) ** 1.35 * (125 + 80 * fbm(z * 0.0031 + 11, x * 0.003 + 5, 3));
  const roll = fbm(x * 0.017 + 5, z * 0.017 - 2, 3) * 2.6 * smooth(Math.abs(x), 26, 70);
  const gullies = fbm(x * 0.05 + 2, z * 0.012 + 9, 2) * 6 * smooth(-x, 60, 160);
  return west + east + roll + gullies + fbm(x * 0.33, z * 0.33, 2) * 0.07;
}

function shaped(x: number, z: number, filled = 1) {
  let h = natural(x, z);
  const ax = Math.abs(x);
  h = lerp(-0.22, h, smooth(ax, SHOULDER + 1.2, SHOULDER + 11));
  const road = agouraDistance(x, z);
  if (x > 30 && z < 1100) {
    const centre = natural(agouraX(z), z) * 0.7;
    h = lerp(h, centre - 0.12, 1 - smooth(road, AGOURA.half + 0.6, AGOURA.half + 9));
  }
  const across = Math.abs(z - BRIDGE.z);
  const deck = BRIDGE.top + 0.35;
  const land = 1 - smooth(across, BRIDGE.half + 2, BRIDGE.half + 40);
  const walled = 1 - smooth(across, BRIDGE.half + WING - 1, BRIDGE.half + WING + 0.5);
  const face = (behind: number) => lerp(Math.max(0, behind * 0.55), deck * smooth(behind, 0.3, 1.2), walled);
  const west = Math.min(deck * land, face(BRIDGE.abutW - x));
  const east = Math.min(deck * land, face(x - BRIDGE.abutE)) * (1 - smooth(x, BRIDGE.east + 30, BRIDGE.east + 100));
  const fill = Math.max(west, east);
  return fill > 0 ? lerp(h, Math.max(h, fill), filled) : h;
}

export function fillLift(x: number, z: number) {
  if (Math.abs(z - BRIDGE.z) > 60 || x < -220 || x > 180) return 0;
  return shaped(x, z) - shaped(x, z, 0);
}

export const CULVERT_MOUTH = SHOULDER + 1.3;
export const CULVERT_WINGS = { start: CULVERT.wide / 2 + CULVERT.wall, run: 5, flare: 1 };
export const fenceX = (z: number) => lerp(CULVERT_MOUTH - 0.25, FENCE_X, smooth(Math.abs(z - WIDE.z), WIDE.wide / 2 + 2, WIDE.wide / 2 + 28));
export const WING_END = BRIDGE.half + 1.2 + WING;
export const EAST_FUNNEL = { from: [BRIDGE.east, BRIDGE.half - 0.35], to: [BRIDGE.east + 40, BRIDGE.half + 12] } as const;
const nearSegment = (x: number, z: number, [ax, az]: readonly [number, number], [bx, bz]: readonly [number, number]) => {
  const [dx, dz] = [bx - ax, bz - az];
  const u = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - ax - u * dx, z - az - u * dz);
};
export const nearFence = (x: number, z: number, room: number) => {
  const landing = x < 0 && Math.abs(z - BRIDGE.z) < WING_END;
  if (!landing && Math.abs(Math.abs(x) - fenceX(z)) < room) return true;
  if (nearSegment(x, Math.abs(z - BRIDGE.z), EAST_FUNNEL.from, EAST_FUNNEL.to) < room) return true;
  const across = Math.abs(z - BRIDGE.z);
  if (nearSegment(x, across, [BRIDGE.abutW - 1.2, WING_END], [BRIDGE.west, BRIDGE.half - 0.35]) < room) return true;
  return [-1, 1].some((s) => {
    const zl = BRIDGE.z + s * WING_END;
    return Math.abs(z - zl) < room && x > -fenceX(zl) - room && x < BRIDGE.abutW - 1.2 + room;
  });
};

function culvertCut(x: number, z: number, h: number) {
  const ax = Math.abs(x);
  const across = Math.abs(z - CULVERT.z);
  if (ax < SHOULDER + 1.2) return across < CULVERT.wide / 2 + CULVERT.wall / 2 ? CULVERT.floor - 0.05 : h;
  const drop = 2.4 * (1 - smooth(across, 14, 38)) * (1 - smooth(ax, SHOULDER + 10, SHOULDER + 28)) * smooth(ax - fenceX(z), 0.5, 6);
  const slope = lerp(0.85, 0.5, smooth(across, 12, 40));
  const bench = Math.max(h - drop, Math.min(h, -0.22 - (ax - SHOULDER - 1.2) * slope));
  const out = ax - CULVERT_MOUTH;
  const bed = CULVERT.floor - 0.05 + 0.2 * Math.max(0, out - CULVERT_WINGS.run);
  const { start, run, flare } = CULVERT_WINGS;
  const width = start + 0.05 + flare * THREE.MathUtils.clamp(out, 0, run) - 2 * smooth(out, run + 1, run + 12);
  const steep = lerp(0.15, 1.6, smooth(out, run - 0.5, run + 3));
  return Math.min(bench, bed + Math.max(0, across - width) / steep);
}

function wideCut(x: number, z: number, h: number) {
  const ax = Math.abs(x);
  const across = Math.abs(z - WIDE.z);
  if (ax < SHOULDER + 1.2) return across < WIDE.wide / 2 + WIDE.wall / 2 ? WIDE.floor - 0.05 : h;
  const out = ax - CULVERT_MOUTH;
  const bed = WIDE.floor - 0.05 + (-0.25 - WIDE.floor) * smooth(out, 1.5, WIDE.ramp) ** 1.6;
  const width = WIDE.wide / 2 + WIDE.wall + 0.05 + 0.5 * Math.max(0, out - 4);
  const steep = lerp(0.12, 1.5, smooth(out, 3, 7));
  return Math.min(h, lerp(bed + Math.max(0, across - width) / steep, h, smooth(out, WIDE.ramp + 2, WIDE.ramp + 10)));
}

export type Dug = 0 | 1 | 2;
export function groundAt(x: number, z: number, dug: Dug, filled = 1) {
  const h = shaped(x, z, filled);
  if (dug === 0) return h;
  return dug === 1 ? culvertCut(x, z, h) : wideCut(x, z, h);
}
export const groundY = (x: number, z: number) => groundAt(x, z, 2);

export const DIG_BOX = { x: 72, z: 62 };

export function earthAt(x: number, z: number, dug: number, filled = 1) {
  const unfilled = filled < 1 ? (1 - filled) * fillLift(x, z) : 0;
  const done = groundY(x, z) - unfilled;
  if (dug >= 2 || Math.abs(z - TUNNEL_Z) >= DIG_BOX.z || Math.abs(x) >= DIG_BOX.x) return done;
  const w0 = Math.max(0, 1 - dug);
  const w1 = dug <= 1 ? dug : 2 - dug;
  return w0 * groundAt(x, z, 0) + w1 * groundAt(x, z, 1) + (1 - w0 - w1) * groundY(x, z) - unfilled;
}

export function standY(x: number, z: number, dug: number, filled = 1) {
  const out = Math.abs(x) - CULVERT_MOUTH;
  const across = Math.abs(z - CULVERT.z);
  if (Math.abs(dug - 1) < 1e-3) {
    if (out < 0 && across < CULVERT.wide / 2) return CULVERT.floor;
    if (out >= -0.3 && out <= CULVERT_WINGS.run && across < CULVERT_WINGS.start + CULVERT_WINGS.flare * Math.max(0, out)) return CULVERT.floor + 0.03;
  }
  if (dug > 1 && out < 0 && Math.abs(z - WIDE.z) < WIDE.wide / 2) return WIDE.floor;
  return earthAt(x, z, dug, filled);
}

const CLEARINGS = [{ x: 33, z: 159.5, r: 5 }];

export function bareAt(x: number, z: number, even = 0) {
  const ax = Math.abs(x);
  const patches = patchesAt(x, z, even);
  const verge = 1 - smooth(ax, SHOULDER + 0.6, SHOULDER + 3.2);
  const ditchFloor = Math.max(
    (1 - smooth(Math.abs(z - CULVERT.z), 5, 9)) * (1 - smooth(ax, SHOULDER + 3, SHOULDER + 30)),
    (1 - smooth(Math.abs(z - WIDE.z), WIDE.wide / 2 + 2, WIDE.wide / 2 + 9)) * (1 - smooth(ax, SHOULDER + WIDE.ramp, SHOULDER + WIDE.ramp + 8)),
  );
  const clearing = Math.max(...CLEARINGS.map((c) => 1 - smooth(Math.hypot(x - c.x, z - c.z), c.r * 0.6, c.r)));
  return Math.max(patches * 0.85, verge, ditchFloor, clearing);
}

export const patchesAt = (x: number, z: number, even = 0) => lerp(smooth(fbm(x * 0.07 + 41, z * 0.11 + 7, 3), 0.1, 0.42), 0.3, Math.max(even, smooth(Math.abs(x), 45, 110)));
