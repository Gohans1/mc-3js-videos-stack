import type { Daylight, SkyLight } from "../area";
import { FILMS, type Show } from "./screens";
import type { SeatMode, SuiteState } from "./suites";

/** What somebody in a front cabin is doing; the seat, its table and its bedding follow from it. */
export type Guest = "absent" | "boarded" | "screen" | "lounge" | "meal" | "asleep" | "left the bed";

const HOURS: Record<Daylight, readonly (readonly [Guest, number])[]> = {
  boarding: [["absent", 0.55], ["boarded", 0.45]],
  overcast: [["absent", 0.55], ["boarded", 0.45]],
  day: [["screen", 0.3], ["lounge", 0.3], ["asleep", 0.15], ["left the bed", 0.05], ["absent", 0.2]],
  sunset: [["meal", 0.62], ["screen", 0.2], ["absent", 0.18]],
  night: [["asleep", 0.66], ["lounge", 0.14], ["left the bed", 0.1], ["absent", 0.1]],
  dawn: [["meal", 0.45], ["screen", 0.25], ["asleep", 0.12], ["left the bed", 0.18]],
};

const atGate = (hour: Daylight) => hour === "boarding" || hour === "overcast";

export function guestAt(hour: Daylight, n: number): Guest {
  let u = (n * 0.618034 + 0.31) % 1;
  for (const [guest, share] of HOURS[hour]) if ((u -= share) < 0) return guest;
  return "absent";
}

const SEATS: Record<Guest, SeatMode> = { absent: "upright", boarded: "upright", screen: "upright", lounge: "lounge", meal: "upright", asleep: "slept", "left the bed": "bed" };

export function seatFor(guest: Guest, hour: Daylight, n: number): Pick<SuiteState, "mode" | "screen" | "meal" | "gifts" | "door"> {
  const shows: readonly Show[] = guest === "asleep" || guest === "left the bed" ? (n % 3 ? ["off"] : ["map"]) : guest === "boarded" || atGate(hour) ? ["welcome"] : guest === "absent" ? ["off", "map"] : [FILMS[n % FILMS.length]!, "map", FILMS[(n * 3) % FILMS.length]!];
  return { mode: SEATS[guest], screen: shows[n % shows.length]!, meal: guest === "meal", gifts: guest === "absent" && atGate(hour), door: guest === "asleep" || guest === "left the bed" ? 1 : 0 };
}

export interface FrontSeat {
  /** Seat number as printed on it. */
  name: string;
  n: number;
  guest: Guest;
  x: number;
  z: number;
  /** Hinge of the backrest and the way the seat faces. */
  hinge: [number, number];
  yaw: number;
}

/** Reading lamps over whoever eats or reads in a dimmed cabin. */
export const readingSpots = (seats: readonly FrontSeat[], hour: Daylight, y: number): SkyLight["spots"] =>
  hour === "day" || hour === "boarding" || hour === "overcast" ? [] : seats.filter(({ guest }) => guest === "meal" || guest === "lounge").slice(0, 10).map(({ hinge: [x, z], yaw }) => {
    const [ax, az] = [Math.sin(yaw), Math.cos(yaw)];
    return { at: [x + ax * 0.5 - Math.sign(x) * 0.1, y, z + az * 0.35], to: [x + ax * 0.42, 0.7, z + az * 0.42], candela: { sunset: 0.42, dawn: 0.4, night: 0.05 }[hour], colour: [1, 0.86, 0.68], angle: 0.42, shadow: false, soft: 0.8 };
  });
