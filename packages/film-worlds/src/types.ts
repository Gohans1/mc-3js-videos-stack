import type * as THREE from "three";

export interface WorldHandle {
  group: THREE.Group;
  objects: [THREE.Object3D, string][];
  update: (t: number) => void;
  afterCamera?: (camera: THREE.Camera, t: number) => void;
  warnings: string[];
}

export interface WorldPart {
  label: string;
  area: string;
  load: (renderer: THREE.WebGLRenderer) => Promise<THREE.Object3D>;
}

export interface WorldPartRecord {
  label: string;
  area: string;
  size: [number, number, number];
  files: string[];
}
