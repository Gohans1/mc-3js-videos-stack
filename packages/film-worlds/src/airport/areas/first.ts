import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, type Daylight, Stage } from "../area";
import { AWAY } from "../casting";
import { type FrontSeat, guestAt, readingSpots, seatFor } from "../things/guests";
import { SUITE, suite, type SuiteState } from "../things/suites";
import { aisleStrips, cabinEnd, crossWall, SERVICE, serviceStrip, VENEER, wideCabin, wideService } from "../things/widebody";
import { mirrorAt, wideLight } from "./business";

export const FIRST = { rows: 2, row1: 0.1, aisle: 1.37, back: 4.62 } as const;

const COLUMNS = [
  { letter: "A", x: -1.62, mirror: -1, w: SUITE.window },
  { letter: "E", x: -1.12, mirror: 1, w: SUITE.middle },
  { letter: "F", x: 1.12, mirror: -1, w: SUITE.middle },
  { letter: "K", x: 1.62, mirror: 1, w: SUITE.window },
] as const;

export const firstSeats = (hour: Daylight): FrontSeat[] =>
  Array.from({ length: FIRST.rows * 4 }, (_, n) => {
    const { letter, x, mirror } = COLUMNS[n % 4]!;
    const row = Math.floor(n / 4);
    const z = FIRST.row1 + row * SUITE.pitch;
    return { name: `${row + 1}${letter}`, n, guest: guestAt(hour, n), x, z, hinge: [x + mirror * SUITE.seat[0], z + SUITE.seat[1]], yaw: AWAY };
  });

export const FIRST_SPEC: AreaSpec = {
  name: "first",
  room: { min: [-2.94, 0, -SERVICE], max: [2.94, 2.49, FIRST.back] },
  eye: [0, 1.75, 2.2],
  spacing: 0.8,
  exposure: { day: 2.6, boarding: 2.2, overcast: 2.5, sunset: 4, night: 10, dawn: 3.4 },
  outside: wideLight((hour) => readingSpots(firstSeats(hour), hour, 2.3)),
};

export async function first(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const { rows, row1, aisle, back } = FIRST;
  const hour = opts.daylight ?? "day";
  const stage = new Stage();
  const k = stage.kit;
  wideService(k, -SERVICE, { blind: "front" });
  wideCabin(k, { z0: 0, z1: back, carpet: "carpet#5b534b", seed: 9, shut: 0.08 });
  crossWall(k, 0.02, aisle, 0.6, { mat: VENEER });
  cabinEnd(k, back - 0.03, aisle, 0.6);
  aisleStrips(k, aisle, 0.21, 0.05, back - 0.1);
  for (let r = 0; r < rows; r++) for (const s of [-1, 1]) serviceStrip(k, s * 2.1, 1.668, row1 + r * SUITE.pitch + 1.2, 1, r ? [] : [0]);
  const [z1, h] = [row1 + rows * SUITE.pitch, SUITE.wall];
  for (const { x, mirror, w } of COLUMNS) k.box("laminate#d9d6ce", w, h, 0.045, x + (mirror * w) / 2, 0, z1, { bevel: 0.006 });
  for (const s of [-1, 1]) k.box(VENEER, 0.075, 0.03, rows * SUITE.pitch, s * 2.895, 0.66, (row1 + z1) / 2, { bevel: 0.003 });
  for (const { n, guest, x, z, name } of firstSeats(hour)) {
    const { mirror, w } = COLUMNS[n % 4]!;
    const state: SuiteState = { ...seatFor(guest, hour, n), seed: n + 1, mirrored: mirror < 0, place: name };
    stage.piece(`Suite ${name}`, (p) => p.with(mirrorAt(0, 0, mirror), () => suite(p, w, state)), [x, 0, z]);
  }
  return stage.finish(renderer, FIRST_SPEC, opts);
}
