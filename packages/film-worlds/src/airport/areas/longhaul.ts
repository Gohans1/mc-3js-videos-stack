import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, type Daylight, Stage } from "../area";
import { AWAY } from "../casting";
import { foldedQuilt, pillow } from "../things/bedding";
import { type FrontSeat, guestAt, readingSpots } from "../things/guests";
import { bassinet } from "../things/oversize";
import { armTable, trayMeal, trayTable } from "../things/recliner";
import { bench, SEAT_ROW } from "../things/seat";
import { aisleStrips, cabinEnd, SERVICE, serviceStrip, wideCabin, wideExit, wideRowPlates, wideService } from "../things/widebody";
import { wideLight } from "./business";

export const LONGHAUL = { rows: 10, row1: 1.25, aisle: 1.205, back: 9.1, number: 31 } as const;
const BLOCKS = [{ x: -2.165, n: 3, letters: "ABC" }, { x: 0, n: 4, letters: "DEFG" }, { x: 2.165, n: 3, letters: "HJK" }] as const;
const STEP = SEAT_ROW.seat + SEAT_ROW.arm;

export const longhaulSeats = (hour: Daylight): FrontSeat[] => {
  const { rows, row1, number } = LONGHAUL;
  return Array.from({ length: rows }, (_, r) => BLOCKS.flatMap(({ x, n, letters }) => Array.from({ length: n }, (__, i) => ({ row: r, x: x + (i - (n - 1) / 2) * STEP, letter: letters[i]! }))))
    .flat()
    .map(({ row, x, letter }, n) => {
      const z = row1 + row * SEAT_ROW.pitch;
      const guest = guestAt(hour, n * 3 + 1);
      return { name: `${number + row}${letter}`, n, guest: guest === "left the bed" ? "absent" : guest, x, z, hinge: [x, z], yaw: AWAY };
    });
};

export const LONGHAUL_SPEC: AreaSpec = {
  name: "longhaul",
  room: { min: [-2.94, 0, 0], max: [2.94, 2.35, LONGHAUL.back + SERVICE] },
  eye: [0, 1.6, 5],
  spacing: 0.9,
  exposure: { day: 3.8, boarding: 3, overcast: 3.4, sunset: 5.5, night: 16, dawn: 4.6 },
  outside: wideLight((hour) => readingSpots(longhaulSeats(hour).filter(({ n }) => n % 4 === 1), hour, 1.6)),
};

export async function longhaul(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const { rows, row1, aisle, back, number } = LONGHAUL;
  const hour = opts.daylight ?? "day";
  const stage = new Stage();
  const k = stage.kit;
  wideService(k, back, { blind: "aft" });
  wideCabin(k, { z0: 0, z1: back, middle: true, carpet: "carpet#4c5869", seed: 15, shut: 0.16 });
  cabinEnd(k, 0.03, aisle, 0.6, -1);
  aisleStrips(k, aisle, 0.19, 0.1, back - 0.05);
  for (const s of [-1, 1]) wideExit(k, s * aisle, 5.2, 2.33);
  for (let r = 0; r < rows; r++) {
    const z = row1 + r * SEAT_ROW.pitch;
    for (const s of [-1, 1]) serviceStrip(k, s * 2.3, 1.623, z - 0.45, 3, (r * 2 + s) % 5 ? [] : [1]);
    serviceStrip(k, 0, 1.676, z - 0.45, 4, r % 4 === 1 ? [2] : []);
    wideRowPlates(k, number + r, z - 0.2, "A B C", "D E F G", "H J K");
  }
  const places = new Map<string, [number, number, number, number][]>();
  const put = (key: string, x: number, z: number) => places.set(key, [...(places.get(key) ?? []), [x, 0, z, 0]]);
  for (let r = 0; r < rows; r++) for (const [b, { x }] of BLOCKS.entries()) put(b === 1 ? `4 ${r % 4}` : `3 ${(r * 2 + b) % 5}`, x, row1 + r * SEAT_ROW.pitch);
  for (const [key, at] of places) {
    const [n, seed] = key.split(" ").map(Number) as [number, number];
    stage.repeat("Seats", (p) => bench(p, seed + n * 7, n), at);
  }
  const seats = longhaulSeats(hour);
  const spots = (keep: (s: FrontSeat) => boolean, ahead = 0) => seats.filter(keep).map(({ x, z }): [number, number, number, number] => [x, 0, z - ahead, 0]);
  const serve = (name: string, draw: Parameters<Stage["repeat"]>[1], at: [number, number, number, number][]) => at.length && stage.repeat(name, draw, at);
  for (const i of [0, 1]) serve("Meals", (p) => trayTable(p, () => trayMeal(p, i)), spots(({ guest, n }) => guest === "meal" && n >= 10 && n % 2 === i, SEAT_ROW.pitch));
  serve("Meals in the front row", (p) => armTable(p, () => trayMeal(p, 1)), spots(({ guest, n }) => guest === "meal" && n < 10));
  if (hour === "boarding") serve("Pillows and blankets", (p) => {
    p.at(0, 0.485, -0.2, 0.1, () => foldedQuilt(p, "fabric#54627a", 0.32, 0.24, 0.05, 3));
    p.at(0.01, 0.535, -0.2, -0.12, () => pillow(p, "fabric#c9cdd2", 0.34, 0.24, 0.08, 4));
  }, spots(({ guest }) => guest === "absent"));
  if (hour !== "boarding" && hour !== "overcast") stage.piece("Bassinet", (b) => bassinet(b), [0.27, 0.88, 0.09]);
  return stage.finish(renderer, LONGHAUL_SPEC, opts);
}
