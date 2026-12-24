import type * as THREE from "three";

import type { Area, AreaSpec, Daylight } from "./area";
import { apron, APRON_SPEC } from "./areas/apron";
import { baggage, BAGGAGE_SPEC } from "./areas/baggage";
import { cabin, CABIN_SPEC } from "./areas/cabin";
import { cargo, CARGO_SPEC } from "./areas/cargo";
import { checkin, CHECKIN_SPEC } from "./areas/checkin";
import { cockpit, COCKPIT_SPEC } from "./areas/cockpit";
import { control, CONTROL_SPEC } from "./areas/control";
import { hold, HOLD_SPEC } from "./areas/hold";
import { lounge, LOUNGE_SPEC } from "./areas/lounge";
import { office, OFFICE_SPEC } from "./areas/office";
import { reclaim, RECLAIM_SPEC } from "./areas/reclaim";
import { security, SECURITY_SPEC } from "./areas/security";
import { simulatorHall, SIMULATOR_SPEC } from "./areas/simulator";

export type AreaBuilder = (renderer: THREE.WebGLRenderer, opts?: { baked?: boolean; daylight?: Daylight }) => Promise<Area>;

export const AREAS = {
  apron: { spec: APRON_SPEC, build: apron },
  baggage: { spec: BAGGAGE_SPEC, build: baggage },
  cabin: { spec: CABIN_SPEC, build: cabin },
  cargo: { spec: CARGO_SPEC, build: cargo },
  checkin: { spec: CHECKIN_SPEC, build: checkin },
  cockpit: { spec: COCKPIT_SPEC, build: cockpit },
  control: { spec: CONTROL_SPEC, build: control },
  hold: { spec: HOLD_SPEC, build: hold },
  lounge: { spec: LOUNGE_SPEC, build: lounge },
  office: { spec: OFFICE_SPEC, build: office },
  reclaim: { spec: RECLAIM_SPEC, build: reclaim },
  security: { spec: SECURITY_SPEC, build: security },
  simulator: { spec: SIMULATOR_SPEC, build: simulatorHall },
} as const satisfies Record<string, { spec: AreaSpec; build: AreaBuilder }>;

export type AreaName = keyof typeof AREAS;
