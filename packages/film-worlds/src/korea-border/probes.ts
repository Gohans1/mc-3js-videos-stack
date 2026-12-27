import * as THREE from "three";
import { LightProbeGridWebGL } from "three/addons/lighting/LightProbeGridWebGL.js";

import type { Area } from "./area";
import { worldUrl } from "./url";

type Vec3 = [number, number, number];

export interface ProbeBox {
  box: THREE.Box3;
  spacing: Vec3;
}

interface GridRecord {
  center: Vec3;
  size: Vec3;
  counts: Vec3;
}

export function probeBoxes(area: Area): ProbeBox[] {
  const { min, max, spacing } = area.probes;
  const heroes = new Map<string, THREE.Box3>();
  for (const { hero, box } of area.rooms) if (hero) heroes.set(hero, box.clone().union(heroes.get(hero) ?? box));
  return [
    { box: new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)), spacing },
    ...[...heroes.values()].map((box): ProbeBox => ({ box, spacing: [1.2, 1.2, 1.2] })),
  ];
}

const ATLAS_LAYERS = (z: number) => 7 * (z + 2);

export function packProbes(grids: readonly { grid: LightProbeGridWebGL; atlas: Float32Array }[]): Blob {
  const records = grids.map(({ grid }): GridRecord => ({ center: grid.position.toArray(), size: [grid.width, grid.height, grid.depth], counts: grid.resolution.toArray() as Vec3 }));
  const text = new TextEncoder().encode(JSON.stringify(records));
  const header = new Uint8Array(Math.ceil((text.length + 4) / 4) * 4).fill(32);
  new DataView(header.buffer).setUint32(0, header.length - 4, true);
  header.set(text, 4);
  return new Blob([header, ...grids.map(({ atlas }) => Uint16Array.from(atlas, THREE.DataUtils.toHalfFloat))]);
}

export async function loadProbes(area: Area): Promise<LightProbeGridWebGL[]> {
  const file = `light/${area.name}-${area.daylight}.probes`;
  const response = await fetch(worldUrl(file));
  if (!response.ok) throw new Error(`korea-border: no light probes (${file}: HTTP ${response.status}); bake them: packages/film-worlds/tools/bake-korea.mjs`);
  const bytes = await response.arrayBuffer();
  let at = 4 + new DataView(bytes).getUint32(0, true);
  return (JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, at - 4))) as GridRecord[]).map(({ center, size, counts: [x, y, z] }) => {
    const grid = new LightProbeGridWebGL(...size, x, y, z);
    const length = x * y * ATLAS_LAYERS(z) * 4;
    const atlas = new THREE.Data3DTexture(new Uint16Array(bytes, at, length), x, y, ATLAS_LAYERS(z));
    at += length * 2;
    Object.assign(atlas, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, needsUpdate: true });
    grid.position.set(...center);
    grid.texture = atlas;
    grid.updateBoundingBox();
    grid.name = "Light probes";
    return grid;
  });
}
