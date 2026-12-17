import type * as THREE from "three";

import type { SetProgressiveHooks } from "../shared";

export interface SetAnchor {
  pos: THREE.Vector3;
  yaw: number;
  seatY?: number;
}

export interface SetGiSpec {
  bounds: THREE.Box3;
  floorY: number;
  ceilingY: number;
  ceilingColor?: string;
  floorColor?: string;
  probePos?: THREE.Vector3;
  spacing?: number;
}

export interface SetLightHint {
  name: string;
  kind: "area" | "spot" | "point";
  pos: THREE.Vector3;
  target?: THREE.Vector3;
  color: string;
  intensity: number;
  nightIntensity?: number;
  size?: [number, number];
  angle?: number;
  castShadow?: boolean;
}

export type SetProgressiveOptions = SetProgressiveHooks;

export interface SetHandle<A extends string = string, P extends string = string> {
  group: THREE.Group;
  bounds: THREE.Box3;
  anchors: Record<A, SetAnchor>;
  giSpec?: SetGiSpec;
  recommendedLights?: readonly SetLightHint[];
  parts: Record<P, THREE.Object3D>;
  update?: (t: number) => void;
  jolt?: (elapsed: number) => void;
  setDaylight?: (day01: number) => void;
  dispose: () => void;
}
