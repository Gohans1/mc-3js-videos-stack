import { loadRealModel } from "film-stage/lookdev";
import * as THREE from "three";

import { worldUrl } from "./url";

const loaded = new Map<string, Promise<THREE.Object3D>>();

/** Models kept as a folder with their textures; the rest are models/<name>.glb. */
const FILES: Record<string, string> = {
  "potted-plant-01": "potted-plant-01/potted_plant_01_1k.gltf",
  "potted-plant-02": "potted-plant-02/potted_plant_02_1k.gltf",
};

/** Downloaded models whose front does not face +z in the file, in radians. */
const TURN: Record<string, number> = {};

/** A downloaded model at a real height in metres, standing on y = 0 at its middle, front to +z. */
export async function model(name: string, height: number): Promise<THREE.Object3D> {
  let source = loaded.get(name);
  if (!source) {
    source = loadRealModel(worldUrl(`models/${FILES[name] ?? `${name}.glb`}`), name);
    loaded.set(name, source);
  }
  const copy = (await source).clone();
  const box = new THREE.Box3().setFromObject(copy);
  const s = height / (box.max.y - box.min.y);
  copy.scale.multiplyScalar(s);
  copy.position.multiplyScalar(s).sub(new THREE.Vector3(((box.min.x + box.max.x) / 2) * s, box.min.y * s, ((box.min.z + box.max.z) / 2) * s));
  const holder = new THREE.Group();
  holder.add(copy);
  holder.rotation.y = TURN[name] ?? 0;
  const out = new THREE.Group();
  out.name = name;
  out.add(holder);
  return out;
}
