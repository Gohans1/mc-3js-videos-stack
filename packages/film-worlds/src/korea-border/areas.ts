import type * as THREE from "three";

import type { Area, AreaSpec, BuildOptions } from "./area";
import { CHECKPOINT_SPEC, checkpoint } from "./areas/checkpoint";
import { DMZ_SPEC, dmz } from "./areas/dmz";
import { JSA_SPEC, jsa } from "./areas/jsa";
import { TUMEN_SPEC, tumen } from "./areas/tumen";
import { YALU_SPEC, yalu } from "./areas/yalu";

export type AreaBuilder = (renderer: THREE.WebGLRenderer, opts?: BuildOptions) => Promise<Area>;

export const AREAS = {
  dmz: { spec: DMZ_SPEC, build: dmz },
  jsa: { spec: JSA_SPEC, build: jsa },
  yalu: { spec: YALU_SPEC, build: yalu },
  tumen: { spec: TUMEN_SPEC, build: tumen },
  checkpoint: { spec: CHECKPOINT_SPEC, build: checkpoint },
} as const satisfies Record<string, { spec: AreaSpec; build: AreaBuilder }>;

export type AreaName = keyof typeof AREAS;
