import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, type ClearHour, OUTSIDE, type SkyLight, Stage } from "../area";
import { DECK_DOOR, flightDeckFrame, flightDeckLeaf, partition } from "../things/cabin";
import { cruise, displays, type FlightState } from "../things/displays";
import { DECK, flightDeck, instruments } from "../things/flightdeck";
import { CRUISE } from "./cabin";

const { day, sunset, night: dark } = CRUISE;
const AHEAD: Record<ClearHour | "overcast", SkyLight> = {
  day: { ...day, sky: { ...day.sky!, seen: 0.5 }, mood: [1, 0.96, 0.9] },
  overcast: { ...OUTSIDE.overcast, mood: [1, 0.96, 0.9] },
  sunset: { ...sunset, sky: { ...sunset.sky!, seen: 0.45 } },
  night: { ...dark, screens: 0.35, mood: [0.42, 0.36, 0.28] },
};

export const COCKPIT_SPEC: AreaSpec = {
  name: "cockpit",
  room: { min: [-1.5, 0, 1.75], max: [1.5, 2.1, DECK.wall] },
  eye: [0, 1.2, 2.75],
  spacing: 0.4,
  exposure: { day: 3.2, overcast: 3.2, sunset: 2.4, night: 2.6 },
  live: { centre: [0, 1, 2.6], radius: 2.2 },
  outside: AHEAD,
};

export async function cockpit(renderer: THREE.WebGLRenderer, opts: BuildOptions & { state?: (t: number) => FlightState } = {}): Promise<Area> {
  const stage = new Stage();
  const k = stage.kit;
  const night = opts.daylight === "night";
  flightDeck(k);
  const gap = DECK_DOOR.w / 2 + 0.04;
  for (const s of [-1, 1]) partition(k, s * gap, s * 1.72, DECK.wall + 0.02, { h: 2.25 });
  k.box("laminate#cfcdc6", gap * 2, 0.36, 0.035, 0, 1.9, DECK.wall + 0.02, { bevel: 0.003 });
  k.at(0, 0, DECK.wall + 0.02, 0, () => flightDeckFrame(k));
  stage.piece("Flight deck door", (p) => p.at(-DECK_DOOR.w / 2, 0, 0, 0, () => flightDeckLeaf(p)), [DECK_DOOR.w / 2, 0, DECK.wall + 0.02]);
  stage.add(await instruments(night ? 0.35 : 0), "Instruments");
  const faces = displays(opts.state ?? cruise);
  stage.add(faces.group);
  stage.tick(faces.update);
  return stage.finish(renderer, COCKPIT_SPEC, opts);
}
