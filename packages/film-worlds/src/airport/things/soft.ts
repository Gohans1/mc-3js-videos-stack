import { loadRealModel } from "film-stage/lookdev";
import * as THREE from "three";

import type { Kit, Mat } from "../kit";
import { worldUrl } from "../url";

export type SoftGood = "pillow" | "pillow_slept" | "blanket" | "blanket_folded" | "vest_hung" | "vest_hung_askew" | "vest_bench";
export type LaySoft = (k: Kit, name: SoftGood, cloth: Mat) => void;

let loaded: Promise<THREE.Object3D> | undefined;

export async function softGoods(): Promise<LaySoft> {
  const goods = await (loaded ??= loadRealModel(worldUrl("models/soft-goods.glb"), "soft-goods", { realism: false }));
  return (k, name, cloth) =>
    goods.getObjectByName(name)!.traverse((o) => {
      if (o instanceof THREE.Mesh) k.geo((o.material as THREE.Material).name === "band" ? "alu#d6d8d9" : cloth, o.geometry as THREE.BufferGeometry);
    });
}
