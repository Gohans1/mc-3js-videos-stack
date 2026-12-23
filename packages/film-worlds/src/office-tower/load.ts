import {
  DEFAULT_REAL_SANITIZE,
  loadModel,
  type LoadModelOptions,
  loadSurface,
  type SurfaceOptions,
} from "film-stage/assets";
import { applyRealismDefaults, type RealismDefaultsOptions } from "film-stage/shaders";
import * as THREE from "three";

import { worldUrl } from "./url";

export type { SurfaceOptions };

export interface LoadRealModelOptions extends LoadModelOptions {
  realism?: boolean | RealismDefaultsOptions;
}

function cloneMeshMaterials(root: THREE.Object3D): void {
  const cloned = new Map<THREE.Material, THREE.Material>();
  const cloneOne = (mat: THREE.Material): THREE.Material => {
    const prev = cloned.get(mat);
    if (prev) return prev;
    const copy = mat.clone();
    cloned.set(mat, copy);
    return copy;
  };
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (Array.isArray(obj.material)) obj.material = obj.material.map(cloneOne);
    else if (obj.material) obj.material = cloneOne(obj.material);
  });
}

export async function loadRealModel(
  url: string,
  name: string,
  opts: LoadRealModelOptions = {},
): Promise<THREE.Object3D> {
  const { realism = true, ...modelOpts } = opts;
  const sanitize = modelOpts.sanitize ?? DEFAULT_REAL_SANITIZE;
  const model = await loadModel(worldUrl(url), name, {
    ...modelOpts,
    sanitize,
  });
  if (realism !== false) {
    if (!sanitize) cloneMeshMaterials(model);
    applyRealismDefaults(model, realism === true ? undefined : realism);
  }
  return model;
}

export function loadRealSurface(
  folder: string,
  opts: SurfaceOptions = {},
): Promise<THREE.MeshStandardMaterial> {
  return loadSurface(worldUrl(folder), {
    breakTiling: opts.displacementScale ? false : true,
    ...opts,
  });
}

