import { standModel } from "film-stage/assets";
import { loadRealModel } from "film-stage/lookdev";
import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import { worldUrl } from "./url";

const loaded = new Map<string, Promise<THREE.Object3D>>();

/** Models kept as a folder with their textures; the rest are models/<name>.glb. */
const FILES: Record<string, string> = {
  "potted-plant-01": "potted-plant-01/potted_plant_01_1k.gltf",
  "potted-plant-02": "potted-plant-02/potted_plant_02_1k.gltf",
  tree: "jacaranda_tree/jacaranda_tree_1k.gltf",
  croissant: "croissant/croissant_1k.gltf",
  carrot_cake: "carrot_cake/carrot_cake_1k.gltf",
  shrub: "shrub_04/shrub_04_1k.gltf",
};

/** Downloaded models whose front does not face +z in the file, in radians. */
const TURN: Record<string, number> = { dog: -Math.PI / 2, ...Object.fromEntries(["compact", "hatchback", "minivan", "offroad", "pickup", "sedan", "sport", "suv", "wagon"].map((kind) => [`car-${kind}`, Math.PI])) };

/** A downloaded model at a real height in metres, standing on y = 0 at its middle, front to +z. */
export async function model(name: string, height: number): Promise<THREE.Object3D> {
  let source = loaded.get(name);
  if (!source) {
    source = loadRealModel(worldUrl(`models/${FILES[name] ?? `${name}.glb`}`), name);
    loaded.set(name, source);
  }
  // Measured as posed: a rigged model's own bounds say nothing about its size.
  const holder = standModel(clone(await source), height);
  holder.rotation.y = TURN[name] ?? 0;
  const out = new THREE.Group();
  out.name = name;
  out.add(holder);
  return out;
}

export type CarKind = "compact" | "coupe" | "hatchback" | "minivan" | "offroad" | "pickup" | "sedan" | "sport" | "suv" | "wagon";
const CAR_HEIGHT: Record<CarKind, number> = { compact: 1.32, coupe: 1.28, hatchback: 1.35, minivan: 1.76, offroad: 1.57, pickup: 1.7, sedan: 1.34, sport: 1.04, suv: 1.73, wagon: 1.38 };

/** A plain, unbranded car in any paint, front to +z. */
export async function car(kind: CarKind, colour: string): Promise<THREE.Object3D> {
  const out = await model(`car-${kind}`, CAR_HEIGHT[kind]);
  out.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || !(o.material instanceof THREE.MeshStandardMaterial) || !o.material.name.startsWith("Body")) return;
    o.material = o.material.clone();
    o.material.color.set(colour);
  });
  return out;
}

/** Real heights of the scanned bags, handles up. They stay shut; bags that open are drawn in things/luggage.ts. */
const BAG_HEIGHT = { hard: 0.55, "soft-large": 0.82, "soft-cabin": 0.56, "soft-small": 0.39, shoulder: 0.51, hand: 0.66 } as const;
export type ScannedBag = keyof typeof BAG_HEIGHT;
export const SCANNED_BAGS = Object.keys(BAG_HEIGHT) as ScannedBag[];
export async function scannedBag(kind: ScannedBag) {
  const bag = await model(`bag-${kind}`, BAG_HEIGHT[kind]);
  // The scan's red is a toy's; polycarbonate in a hall is darker.
  if (kind === "hard")
    bag.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) (o.material = o.material.clone()).color.multiplyScalar(0.42);
    });
  return bag;
}

/** The box truck without the closed body it came with, front to +z: cargo's `truckBody` sits on it. */
export async function truckChassis(): Promise<THREE.Object3D> {
  const truck = await model("box-truck", 3.5);
  truck.updateMatrixWorld(true);
  const v = new THREE.Vector3();
  truck.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    const p = g.getAttribute("position");
    const kept: number[] = [];
    for (let i = 0; i < p.count; i += 3) {
      let inBody = true;
      for (let j = i; j < i + 3; j++) {
        v.fromBufferAttribute(p, j).applyMatrix4(o.matrixWorld);
        inBody &&= v.z < 1.93 && v.y > 0.98 && Math.abs(v.x) < 1.3;
      }
      if (!inBody) kept.push(i, i + 1, i + 2);
    }
    g.setIndex(kept);
    o.geometry = g;
  });
  return truck;
}
