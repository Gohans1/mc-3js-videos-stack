import type * as THREE from "three";

import { type Area, type AreaSpec, type BuildOptions, type Daylight, type SkyLight, Stage } from "../area";
import { DECK_DOOR, flightDeckFrame, flightDeckLeaf, partition } from "../things/cabin";
import { cruise, displays, type FlightState } from "../things/displays";
import { DECK, flightDeck, instruments } from "../things/flightdeck";
import { CRUISE } from "./cabin";

const { day, sunset, night: dark } = CRUISE;
const AHEAD: Record<Daylight, SkyLight> = {
  day: { sky: { ...day.sky!, seen: 0.22 }, sun: { ...day.sun!, irradiance: 1.7 }, mood: [1.6, 1.45, 1.25] },
  sunset: { ...sunset, sky: { ...sunset.sky!, seen: 0.45 } },
  night: dark,
};

export const COCKPIT_SPEC: AreaSpec = {
  name: "cockpit",
  room: { min: [-1.5, 0, 1.75], max: [1.5, 2.1, DECK.wall] },
  eye: [0, 1.2, 2.75],
  spacing: 0.4,
  exposure: { day: 4.6, sunset: 2.4, night: 3 },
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
  for (const s of [-1, 1]) k.cyl("mood136#fff1dc", 0.05, 0.006, s * 0.5, 1.86, 3.1, { sides: 28 });
  stage.piece("Flight deck door", (p) => p.at(-DECK_DOOR.w / 2, 0, 0, 0, () => flightDeckLeaf(p)), [DECK_DOOR.w / 2, 0, DECK.wall + 0.02]);
  stage.add(await instruments(night ? 0.12 : 0), "Instruments");
  const faces = displays(opts.state ?? cruise, night ? 0.2 : 1);
  stage.add(faces.group);
  stage.tick(faces.update);
  return stage.finish(renderer, COCKPIT_SPEC, opts);
}
