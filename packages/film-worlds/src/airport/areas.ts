import type * as THREE from "three";

import type { Area, AreaSpec, Daylight } from "./area";
import { apron, APRON_SPEC } from "./areas/apron";
import { baggage, BAGGAGE_SPEC } from "./areas/baggage";
import { checkin, CHECKIN_SPEC } from "./areas/checkin";
import { lounge, LOUNGE_SPEC } from "./areas/lounge";
import { reclaim, RECLAIM_SPEC } from "./areas/reclaim";
import { security, SECURITY_SPEC } from "./areas/security";

export type AreaBuilder = (renderer: THREE.WebGLRenderer, opts?: { baked?: boolean; daylight?: Daylight }) => Promise<Area>;

export const AREAS = {
  apron: { spec: APRON_SPEC, build: apron },
  baggage: { spec: BAGGAGE_SPEC, build: baggage },
  checkin: { spec: CHECKIN_SPEC, build: checkin },
  lounge: { spec: LOUNGE_SPEC, build: lounge },
  reclaim: { spec: RECLAIM_SPEC, build: reclaim },
  security: { spec: SECURITY_SPEC, build: security },
} as const satisfies Record<string, { spec: AreaSpec; build: AreaBuilder }>;

export type AreaName = keyof typeof AREAS;
