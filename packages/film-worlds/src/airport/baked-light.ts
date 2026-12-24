import { loadBakedLightmap } from "film-stage/bounce";
import { addMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";

import { worldUrl } from "./url";

interface LightRecord {
  meshes: { name: string; source: number; checksum: number; vertices: number; triangles: number }[];
  /** Mean of the light map, the level at which reflections are left at full strength. */
  mean: number;
}

/** Cheap fingerprint of a mesh, so that a light map baked for older geometry is refused instead of smeared. */
export function geometryChecksum(position: ArrayLike<number>) {
  let sum = 0;
  for (let i = 0; i < position.length; i++) sum = (sum + Math.round(position[i]! * 1000) * ((i % 97) + 1)) % 1_000_003;
  return ((sum % 1_000_003) + 1_000_003) % 1_000_003;
}

export interface BakedLight {
  texture: THREE.Texture;
  dispose: () => void;
}

/** Puts the light map `light/<name>.exr` on the kit meshes it was baked for. */
export async function attachBakedLight(renderer: THREE.WebGLRenderer, name: string, meshes: readonly THREE.Mesh[], state = ""): Promise<BakedLight> {
  const response = await fetch(worldUrl(`light/${name}.uv`));
  if (!response.ok) throw new Error(`airport: no baked light for "${name}" (light/${name}.uv: HTTP ${response.status})`);
  const [bytes, light] = await Promise.all([
    response.arrayBuffer(),
    loadBakedLightmap(worldUrl(`light/${name}${state}.exr`), { renderer, generateMipmaps: false, flipY: true }),
  ]);
  const headerLength = new DataView(bytes).getUint32(0, true);
  const record = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 4, headerLength))) as LightRecord;
  let at = 4 + headerLength;
  const byName = new Map(meshes.map((m) => [m.name, m]));
  const texture = light.texture;
  texture.channel = 1;
  for (const r of record.meshes) {
    const remap = new Uint32Array(bytes, at, r.vertices);
    at += r.vertices * 4;
    const uv1 = new Uint16Array(bytes, at, r.vertices * 2);
    at += r.vertices * 4;
    const index = new Uint32Array(bytes, at, r.triangles * 3);
    at += r.triangles * 12;
    const mesh = byName.get(r.name);
    if (!mesh) continue;
    const old = mesh.geometry;
    const source = old.getAttribute("position");
    if (source.count !== r.source || geometryChecksum(source.array) !== r.checksum)
      throw new Error(`airport: "${name}" changed since its light was baked (mesh ${r.name}); bake it again (packages/film-worlds/tools/bake-airport.mjs)`);
    const g = new THREE.BufferGeometry();
    for (const key of ["position", "normal", "uv", "color"]) {
      const from = old.getAttribute(key);
      const data = new Float32Array(r.vertices * from.itemSize);
      for (let i = 0; i < r.vertices; i++) for (let k = 0; k < from.itemSize; k++) data[i * from.itemSize + k] = from.array[remap[i]! * from.itemSize + k]!;
      g.setAttribute(key, new THREE.BufferAttribute(data, from.itemSize));
    }
    g.setAttribute("uv1", new THREE.BufferAttribute(uv1.slice(), 2, true));
    g.setIndex(new THREE.BufferAttribute(index.slice(), 1));
    old.dispose();
    mesh.geometry = g;
    const material = mesh.material as THREE.MeshStandardMaterial;
    material.lightMap = texture;
    // Cycles stores the radiance of a white surface; three.js wants irradiance.
    material.lightMapIntensity = Math.PI;
    lightByMapOnly(material, record.mean);
  }
  return {
    texture,
    dispose() {
      for (const r of record.meshes) {
        const m = byName.get(r.name)?.material as THREE.MeshStandardMaterial | undefined;
        if (m) m.lightMap = null;
      }
      light.dispose();
    },
  };
}

/** Diffuse light comes from the map alone, and reflections fade where the map is dark (under desks, behind cabinets). */
function lightByMapOnly(material: THREE.Material, mean: number) {
  addMaterialHook(material, {
    id: "airport-baked",
    key: "airport-baked",
    uniforms: { uBakedMean: { value: mean } },
    onBeforeCompile(shader) {
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform float uBakedMean;")
        .replace(
          "#include <lights_fragment_maps>",
          `#include <lights_fragment_maps>
irradiance = lightMapIrradiance;
iblIrradiance = vec3(0.0);
radiance *= clamp(pow(dot(lightMapTexel.rgb, vec3(0.2126, 0.7152, 0.0722)) / uBakedMean, 0.7), 0.0, 1.15);`,
        );
    },
  });
}
