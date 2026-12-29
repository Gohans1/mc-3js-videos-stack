import { loadBakedLightmap } from "film-stage/bounce";
import * as THREE from "three";

import type { Daylight } from "./area";
import { worldUrl } from "./url";

interface Layout {
  meshes: { name: string; source: number; checksum: number; vertices: number; triangles: number }[];
}

const AGAIN = "bake it again: packages/film-worlds/tools/bake-korea.mjs";

export function geometryChecksum(position: ArrayLike<number>) {
  let sum = 0;
  for (let i = 0; i < position.length; i++) sum = (sum + Math.round(position[i]! * 1000) * ((i % 97) + 1)) % 1_000_003;
  return (sum + 1_000_003) % 1_000_003;
}

export const canBake = (m: THREE.Material): m is THREE.MeshStandardMaterial => m instanceof THREE.MeshStandardMaterial && !m.transparent && !m.alphaTest;

export async function attachBakedLight(renderer: THREE.WebGLRenderer, name: string, meshes: readonly THREE.Mesh[], hour: Daylight): Promise<{ dispose: () => void }> {
  const response = await fetch(worldUrl(`light/${name}.bin`));
  if (!response.ok) throw new Error(`korea-border: no baked light for "${name}" (HTTP ${response.status}); ${AGAIN}`);
  const [bytes, light] = await Promise.all([
    response.arrayBuffer(),
    loadBakedLightmap(worldUrl(`light/${name}-${hour}.exr`), { renderer, generateMipmaps: false, flipY: true }),
  ]);
  const headerLength = new DataView(bytes).getUint32(0, true);
  const { meshes: records } = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, headerLength))) as Layout;
  const byName = new Map(meshes.map((m) => [m.name, m]));
  light.texture.channel = 1;
  let at = 4 + headerLength;
  for (const r of records) {
    const remap = new Uint32Array(bytes, at, r.vertices);
    at += r.vertices * 4;
    const uv1 = new Uint16Array(bytes, at, r.vertices * 2);
    at += r.vertices * 4;
    const index = new Uint32Array(bytes, at, r.triangles * 3);
    at += r.triangles * 12;
    const mesh = byName.get(r.name);
    const source = mesh?.geometry.getAttribute("position");
    if (!mesh || !source || source.count !== r.source || geometryChecksum(source.array) !== r.checksum)
      throw new Error(`korea-border: "${name}" changed since its light was baked (${r.name}); ${AGAIN}`);
    const g = new THREE.BufferGeometry();
    for (const [key, from] of Object.entries(mesh.geometry.attributes)) {
      const data = new Float32Array(r.vertices * from.itemSize);
      for (let i = 0; i < r.vertices; i++) for (let k = 0; k < from.itemSize; k++) data[i * from.itemSize + k] = from.array[remap[i]! * from.itemSize + k]!;
      g.setAttribute(key, new THREE.BufferAttribute(data, from.itemSize));
    }
    g.setAttribute("uv1", new THREE.BufferAttribute(uv1.slice(), 2, true));
    g.setIndex(new THREE.BufferAttribute(index.slice(), 1));
    mesh.geometry.dispose();
    mesh.geometry = g;
    const material = mesh.material as THREE.MeshStandardMaterial;
    material.lightMap = light.texture;
    material.lightMapIntensity = Math.PI;
  }
  const unlit = meshes.find((m) => m.name.includes("@") && canBake(m.material as THREE.Material) && !(m.material as THREE.MeshStandardMaterial).lightMap);
  if (unlit) throw new Error(`korea-border: "${name}" has no baked light for ${unlit.name}; ${AGAIN}`);
  return light;
}
