import { standModel } from "film-stage/assets";
import { loadRealModel } from "film-stage/lookdev";
import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import { worldUrl } from "./url";

const loaded = new Map<string, Promise<THREE.Object3D>>();

const TURN: Record<string, number> = { ...Object.fromEntries(["compact", "hatchback", "minivan", "offroad", "pickup", "sedan", "sport", "suv", "wagon"].map((kind) => [`car-${kind}`, Math.PI])) };

export async function model(name: string, height: number): Promise<THREE.Object3D> {
  let source = loaded.get(name);
  if (!source) {
    source = loadRealModel(worldUrl(`models/${name}.glb`), name, { realism: { relief: false } });
    loaded.set(name, source);
  }
  const holder = standModel(clone(await source), height);
  holder.rotation.y = TURN[name] ?? 0;
  const out = new THREE.Group();
  out.name = name;
  out.add(holder);
  return out;
}

export type CarKind = "compact" | "coupe" | "hatchback" | "minivan" | "offroad" | "pickup" | "sedan" | "sport" | "suv" | "wagon";
const CAR_HEIGHT: Record<CarKind, number> = { compact: 1.32, coupe: 1.28, hatchback: 1.35, minivan: 1.76, offroad: 1.57, pickup: 1.7, sedan: 1.34, sport: 1.04, suv: 1.73, wagon: 1.38 };

export async function car(kind: CarKind, colour: string): Promise<THREE.Object3D> {
  const out = await model(`car-${kind}`, CAR_HEIGHT[kind]);
  out.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material) || !o.material.name.startsWith("Body")) return;
    o.material = new THREE.MeshPhysicalMaterial({ color: colour, metalness: 0.2, roughness: 0.35, clearcoat: 0.7, clearcoatRoughness: 0.12 });
  });
  return out;
}
