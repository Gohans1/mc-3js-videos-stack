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
  about?: string;
  area: string;
  load: (renderer: THREE.WebGLRenderer, opts?: { people?: boolean }) => Promise<THREE.Object3D>;
}

export interface WorldPartRecord {
  label: string;
  about?: string;
  area: string;
  size: [number, number, number];
  files: string[];
  mb?: number;
  still?: string;
}

export interface WorldAreaRecord {
  label: string;
  about: string;
  size: [number, number, number];
  faces: string;
  view: string;
  still: string;
  files: string[];
  mb: number;
}
