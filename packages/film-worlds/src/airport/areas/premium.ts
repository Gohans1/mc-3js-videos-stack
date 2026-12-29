import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, type Daylight, Stage } from "../area";
import { AWAY } from "../casting";
import { type FrontSeat, guestAt, readingSpots, seatFor } from "../things/guests";
import { armTable, PREMIUM, RECLINER, type ReclinerState, recliners, reclinerStep, trayMeal } from "../things/recliner";
import { aisleStrips, cabinEnd, crossWall, SERVICE, serviceStrip, wideCabin, wideRowPlates, wideService } from "../things/widebody";
import { wideLight } from "./business";

export const PREMIUM_CABIN = { rows: 5, row1: 1.2, aisle: 1.425, back: 5.75, number: 20 } as const;
const BLOCKS = [{ x: -2.28, n: 2, letters: "AC" }, { x: 0, n: 4, letters: "DEFG" }, { x: 2.28, n: 2, letters: "HK" }] as const;

export const premiumSeats = (hour: Daylight): FrontSeat[] => {
  const { rows, row1, number } = PREMIUM_CABIN;
  return Array.from({ length: rows }, (_, r) => BLOCKS.flatMap(({ x, n, letters }) => Array.from({ length: n }, (__, i) => ({ row: r, x: x + (i - (n - 1) / 2) * reclinerStep(PREMIUM), letter: letters[i]! }))))
    .flat()
    .map(({ row, x, letter }, n) => {
      const z = row1 + row * RECLINER.premium;
      const guest = guestAt(hour, n);
      return { name: `${number + row}${letter}`, n, guest: guest === "left the bed" ? "absent" : guest, x, z, hinge: [x, z], yaw: AWAY };
    });
};

export const PREMIUM_SPEC: AreaSpec = {
  name: "premium",
  room: { min: [-2.94, 0, -SERVICE], max: [2.94, 2.35, PREMIUM_CABIN.back] },
  eye: [0, 1.6, 3],
  spacing: 0.8,
  exposure: { day: 3.8, boarding: 3, overcast: 3.4, sunset: 5.5, night: 16, dawn: 4.6 },
  outside: wideLight((hour) => readingSpots(premiumSeats(hour), hour, 1.6)),
};

export async function premium(renderer: THREE.WebGLRenderer, opts: BuildOptions = {}): Promise<Area> {
  const { rows, row1, aisle, back, number } = PREMIUM_CABIN;
  const hour = opts.daylight ?? "day";
  const stage = new Stage();
  const k = stage.kit;
  wideService(k, -SERVICE, { blind: "front" });
  wideCabin(k, { z0: 0, z1: back, middle: true, carpet: "carpet#46505f", seed: 12, shut: 0.12 });
  crossWall(k, 0.02, aisle, 0.6);
  cabinEnd(k, back - 0.03, aisle, 0.6);
  aisleStrips(k, aisle, 0.2, 0.05, back - 0.1);
  const seats = premiumSeats(hour);
  for (let r = 0; r < rows; r++) {
    const z = row1 + r * RECLINER.premium;
    for (const s of [-1, 1]) serviceStrip(k, s * 2.3, 1.623, z - 0.45, 2, (r + s) % 3 ? [] : [0]);
    serviceStrip(k, 0, 1.676, z - 0.45, 4, r % 2 ? [1] : []);
    wideRowPlates(k, number + r, z - 0.2, "A C", "D E F G", "H K");
    let at = r * 8;
    for (const { x, n } of BLOCKS) {
      const states = seats.slice(at, (at += n)).map(({ guest, n: i }): ReclinerState => {
        const { screen = "off", gifts } = seatFor(guest, hour, i);
        return { show: guest === "asleep" ? "off" : screen, back: guest === "lounge" || guest === "asleep", ready: gifts };
      });
      const ahead = seats.slice(at - n + 8, at + 8).map(({ guest, n: i }) => (guest === "asleep" ? "off" : (seatFor(guest, hour, i).screen ?? "off")));
      stage.piece(`Premium seats ${number + r}, ${x < 0 ? "left" : x > 0 ? "right" : "middle"}`, (p) => recliners(p, PREMIUM, n, at, states.map((s, i) => ({ ...s, show: ahead[i] ?? "off" }))), [x, 0, z]);
    }
  }
  const eating = seats.filter(({ guest }) => guest === "meal").map(({ hinge: [x, z] }): [number, number, number, number] => [x, 0, z, 0]);
  if (eating.length) stage.repeat("Meal tables", (p) => armTable(p, () => trayMeal(p, 1)), eating);
  return stage.finish(renderer, PREMIUM_SPEC, opts);
}
