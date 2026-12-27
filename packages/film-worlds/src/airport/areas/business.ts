import * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, type Daylight, OUTSIDE, type SkyLight, Stage } from "../area";
import { type FrontSeat, guestAt, readingSpots, seatFor } from "../things/guests";
import { POD, pod, podFront, podSeat, type SuiteState } from "../things/suites";
import { aisleStrips, cabinEnd, crossWall, SERVICE, serviceStrip, wideCabin, wideService } from "../things/widebody";
import { CRUISE } from "./cabin";

export const BUSINESS = { rows: 6, row1: 1.42, aisle: 1.345, back: 8, number: 4 } as const;

/** Lamps by the hour in a wide cabin: `mood` over the windows, `wash` along the ceiling. */
export const wideLight = (spots: (hour: Daylight) => SkyLight["spots"]): Record<Daylight, SkyLight> => ({
  day: { ...CRUISE.day, mood: [1, 0.95, 0.88], wash: [0.85, 0.88, 0.95], spots: spots("day") },
  boarding: { ...OUTSIDE.day, mood: [1, 0.96, 0.9], wash: [1, 0.97, 0.93], spots: spots("boarding") },
  overcast: { ...OUTSIDE.overcast, mood: [1, 0.96, 0.9], wash: [1, 0.97, 0.93], spots: spots("overcast") },
  sunset: { ...CRUISE.sunset, mood: [0.36, 0.25, 0.15], wash: [0.22, 0.13, 0.085], spots: spots("sunset") },
  night: { ...CRUISE.night, mood: [0.006, 0.011, 0.034], wash: [0.004, 0.009, 0.03], spots: spots("night") },
  dawn: { ...CRUISE.sunset, mood: [0.38, 0.27, 0.22], wash: [0.3, 0.17, 0.19], spots: spots("dawn") },
});

const COLUMNS = [
  { letter: "A", x: -1.59, mirror: -1, w: POD.window },
  { letter: "D", x: -1.1, mirror: 1, w: POD.middle },
  { letter: "G", x: 1.1, mirror: -1, w: POD.middle },
  { letter: "K", x: 1.59, mirror: 1, w: POD.window },
] as const;

export const businessSeats = (hour: Daylight): FrontSeat[] =>
  Array.from({ length: BUSINESS.rows * 4 }, (_, n) => {
    const { letter, x, mirror, w } = COLUMNS[n % 4]!;
    const z = BUSINESS.row1 + Math.floor(n / 4) * POD.pitch;
    const seat = podSeat(w);
    return {
      name: `${BUSINESS.number + Math.floor(n / 4)}${letter}`,
      n,
      guest: guestAt(hour, n),
      x,
      z,
      hinge: [x + mirror * seat.x, z + seat.z],
      yaw: Math.atan2(mirror * Math.sin(seat.turn), -Math.cos(seat.turn)),
    };
  });

export const BUSINESS_SPEC: AreaSpec = {
  name: "business",
  room: { min: [-2.94, 0, -SERVICE], max: [2.94, 2.49, BUSINESS.back] },
  eye: [0, 1.75, 4],
  spacing: 0.9,
  exposure: { day: 2.6, boarding: 2, overcast: 2.3, sunset: 4, night: 10, dawn: 3.4 },
  outside: wideLight((hour) => readingSpots(businessSeats(hour), hour, 2.3)),
};

export const mirrorAt = (x: number, z: number, mirror: number) => new THREE.Matrix4().makeScale(mirror, 1, 1).setPosition(x, 0, z);

export async function business(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const { rows, row1, aisle, back } = BUSINESS;
  const hour = opts.daylight ?? "day";
  const stage = new Stage();
  const k = stage.kit;
  wideService(k, -SERVICE, { blind: "front" });
  wideCabin(k, { z0: 0, z1: back, carpet: "carpet#46505f", seed: 5, shut: 0.1 });
  crossWall(k, 0.02, aisle, 0.66);
  cabinEnd(k, back - 0.03, aisle, 0.66);
  aisleStrips(k, aisle, 0.22, 0.05, back - 0.1);
  for (let r = 0; r < rows; r++) {
    const z = row1 + r * POD.pitch + 0.1;
    for (const s of [-1, 1]) serviceStrip(k, s * 2.1, 1.668, z, 1, r % 3 === 1 ? [0] : []);
  }
  const long = rows * POD.pitch;
  const mid = row1 - POD.pitch / 2 + 0.1 + long / 2;
  k.box("laminate#d9d6ce", 0.024, 0.52, long, 0, 0.64, mid, { bevel: 0.005 });
  for (const s of [-1, 1]) k.box("wood#6d5342", 0.09, 0.026, long, s * 2.89, 0.641, mid, { bevel: 0.003 });
  for (const { x, mirror, w } of COLUMNS) k.with(mirrorAt(x, row1, mirror), () => podFront(k, w));
  seats(stage, hour);
  return stage.finish(renderer, BUSINESS_SPEC, opts);
}

function seats(stage: Stage, hour: Daylight) {
  const kinds = new Map<string, { w: number; state: SuiteState; at: [number, number, number, number][] }>();
  for (const { n, guest, x, z } of businessSeats(hour)) {
    const { mirror, w } = COLUMNS[n % 4]!;
    const state: SuiteState = { ...seatFor(guest, hour, n), seed: 1 + (n % 3), mirrored: mirror < 0 };
    const key = `${n % 4} ${JSON.stringify({ ...state, seed: 0 })}`;
    const kind = kinds.get(key) ?? { w, state, at: [] };
    kind.at.push([x, 0, z, 0]);
    kinds.set(key, kind);
  }
  for (const { w, state, at } of kinds.values()) stage.repeat("Business suites", (k) => k.with(mirrorAt(0, 0, state.mirrored ? -1 : 1), () => pod(k, w, state)), at);
}
