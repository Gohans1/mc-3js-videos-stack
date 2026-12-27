import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, type Daylight, OUTSIDE, Stage } from "../area";
import { AWAY } from "../casting";
import { CABIN, type CabinRow, curtain, DECK_DOOR, flightDeckLeaf, mainCabin, partition } from "../things/cabin";
import { type FrontSeat, guestAt, readingSpots } from "../things/guests";
import { armTable, DOMESTIC_FIRST, RECLINER, recliners, reclinerStep, trayMeal } from "../things/recliner";
import { bench, SEAT_ROW } from "../things/seat";
import { CRUISE, front } from "./cabin";

const FRONT = { rows: 4, row1: 7.15, x: 0.99 } as const;
const wall = FRONT.row1 + (FRONT.rows - 1) * RECLINER.domestic + 0.62;
const BACK = { rows: 7, row1: wall + 0.86 } as const;
export const DOMESTIC = { ...FRONT, wall, economy: BACK, back: BACK.row1 + BACK.rows * SEAT_ROW.pitch - 0.05 } as const;

const ROWS: readonly CabinRow[] = [
  ...Array.from({ length: FRONT.rows }, (_, i): CabinRow => ({ n: i + 1, z: FRONT.row1 + i * RECLINER.domestic, seats: 2 })),
  ...Array.from({ length: BACK.rows }, (_, i): CabinRow => ({ n: i + 7, z: BACK.row1 + i * SEAT_ROW.pitch, seats: 3 })),
];

export const domesticSeats = (hour: Daylight): FrontSeat[] =>
  ROWS.flatMap(({ n: row, z, seats }) => [-1, 1].flatMap((s) => Array.from({ length: seats }, (_, i) => ({ row, z, seats, x: s * (seats === 2 ? FRONT.x : 1.015) + (i - (seats - 1) / 2) * (seats === 2 ? reclinerStep(DOMESTIC_FIRST) : SEAT_ROW.seat + SEAT_ROW.arm), letter: (seats === 2 ? (s < 0 ? "AB" : "EF") : s < 0 ? "ABC" : "DEF")[i]! }))))
    .map(({ row, z, seats, x, letter }, n) => {
      const guest = guestAt(hour, n * 2 + 1);
      return { name: `${row}${letter}`, n, guest: guest === "left the bed" ? "absent" : guest === "meal" && seats === 3 ? "screen" : guest, x, z, hinge: [x, z], yaw: AWAY };
    });

const spots = (hour: Daylight) => readingSpots(domesticSeats(hour).slice(0, FRONT.rows * 4), hour, 1.55);

export const DOMESTIC_SPEC: AreaSpec = {
  name: "domestic",
  room: { min: [-1.8, 0, CABIN.front], max: [1.8, 2.24, DOMESTIC.back] },
  eye: [0, 1.6, 9],
  spacing: 0.8,
  exposure: { day: 4, boarding: 3.1, overcast: 3.6, sunset: 5.6, night: 16, dawn: 4.8 },
  outside: {
    day: { ...CRUISE.day, spots: spots("day") },
    boarding: { ...OUTSIDE.day, spots: spots("boarding") },
    overcast: { ...OUTSIDE.overcast, spots: spots("overcast") },
    sunset: { ...CRUISE.sunset, mood: [0.34, 0.25, 0.16], spots: spots("sunset") },
    night: { ...CRUISE.night, mood: [0.012, 0.017, 0.036], spots: spots("night") },
    dawn: { ...CRUISE.sunset, mood: [0.34, 0.26, 0.24], spots: spots("dawn") },
  },
};

/** The front of a 737 as flown at home: four rows of first class two and two, a divider with a curtain, then economy. */
export async function domestic(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const hour = opts.daylight ?? "day";
  const stage = new Stage();
  const k = stage.kit;
  mainCabin(k, DOMESTIC.back, ROWS);
  front(k);
  for (const s of [-1, 1]) partition(k, s * 0.4, s * 1.76, wall, { h: 1.56 });
  k.box("alu#aeb2b4", 0.84, 0.03, 0.03, 0, 2.03, wall, { bevel: 0.006 });
  curtain(k, 0.3, wall, 0.2);
  curtain(k, 0, DOMESTIC.back - 0.03, 0.86, true);
  for (const s of [-1, 1]) partition(k, s * 0.42, s * 1.76, DOMESTIC.back - 0.01);
  k.box("rubber#15171a", 3.6, 2.4, 0.02, 0, -0.05, DOMESTIC.back + 0.3, { bevel: 0 });
  k.box("rubber#15171a", 3.6, 0.02, 0.4, 0, -0.02, DOMESTIC.back + 0.15, { bevel: 0 });
  stage.piece("Flight deck door", (p) => p.at(-DECK_DOOR.w / 2, 0, 0, 0, () => flightDeckLeaf(p)), [DECK_DOOR.w / 2, 0, CABIN.front - 0.02]);
  const seats = domesticSeats(hour);
  for (let r = 0; r < FRONT.rows; r++) for (const s of [-1, 1]) {
    const at = r * 4 + (s > 0 ? 2 : 0);
    const states = seats.slice(at, at + 2).map(({ guest }) => ({ show: "off" as const, back: guest === "lounge" || guest === "asleep", ready: guest === "absent" && hour === "boarding" }));
    stage.piece(`First class seats ${r + 1}${s < 0 ? "AB" : "EF"}`, (p) => recliners(p, DOMESTIC_FIRST, 2, at, states), [s * FRONT.x, 0, FRONT.row1 + r * RECLINER.domestic]);
  }
  for (const i of [0, 1, 2, 3]) stage.repeat("Seats", (p) => bench(p, i + 3), Array.from({ length: BACK.rows * 2 }, (_, n) => n).filter((n) => (n * 3) % 4 === i).map((n) => [n % 2 ? 1.015 : -1.015, 0, BACK.row1 + Math.floor(n / 2) * SEAT_ROW.pitch, 0]));
  const eating = seats.filter(({ guest }) => guest === "meal").map(({ x, z }): [number, number, number, number] => [x, 0, z, 0]);
  if (eating.length) stage.repeat("Meal tables", (p) => armTable(p, () => trayMeal(p, 1)), eating);
  return stage.finish(renderer, DOMESTIC_SPEC, opts);
}
