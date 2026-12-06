import * as THREE from "three";

export interface TargetRow {
  edit: string;
  path: string[];
}
export type TransformMode = "translate" | "rotate" | "scale";
export interface TargetTransform {
  at: number[];
  rot: number[];
  scale: number;
}
export interface TransformBinding {
  row: TargetRow;
  axes: Partial<Record<TransformMode, [boolean, boolean, boolean]>>;
  read(key: Record<string, unknown>): TargetTransform;
  write(key: Record<string, unknown>, value: TargetTransform): void;
}
export interface SceneTarget {
  id: string;
  title: string;
  objects: THREE.Object3D[];
  rows: TargetRow[];
  transform?: TransformBinding;
}

export const matchesRow = (binding: TargetRow, edit: string, path: string[]) =>
  binding.edit === edit && binding.path.every((p, i) => path[i] === p);

const isVec3 = (v: unknown): v is [number, number, number] =>
  Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export const inferTargetTransform = (
  row: TargetRow,
  sampleKey: Record<string, unknown> | undefined,
): TransformBinding | undefined => {
  if (!sampleKey || !isVec3(sampleKey.at)) return undefined;
  const hasRot = isVec3(sampleKey.rot),
    hasYaw = !hasRot && isNum(sampleKey.yaw),
    hasScale = isNum(sampleKey.scale);
  const axes: TransformBinding["axes"] = {
    translate: [true, true, true],
    ...(hasRot ? { rotate: [true, true, true] } : hasYaw ? { rotate: [false, true, false] } : {}),
    ...(hasScale ? { scale: [true, true, true] } : {}),
  };
  return {
    row,
    axes,
    read: (key) => ({
      at: isVec3(key.at) ? [...key.at] : [0, 0, 0],
      rot: isVec3(key.rot) ? [...key.rot] : [0, isNum(key.yaw) ? key.yaw : 0, 0],
      scale: isNum(key.scale) ? key.scale : 1,
    }),
    write: (key, value) => {
      key.at = value.at;
      if (hasRot || isVec3(key.rot)) key.rot = value.rot;
      else if (hasYaw || isNum(key.yaw)) key.yaw = value.rot[1];
      if (hasScale || isNum(key.scale)) key.scale = value.scale;
    },
  };
};

export const targetsForKeys = <T extends { rows: TargetRow[] }>(
  targets: T[],
  picks: { f: number; path: string[] }[],
  files: { edit: string }[],
) =>
  targets.filter((t) =>
    t.rows.some((r) => picks.some((p) => matchesRow(r, files[p.f]?.edit, p.path))),
  );

const shown = (object: THREE.Object3D) => {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
};
const partBox = new THREE.Box3();
export const boundsOf = (objects: THREE.Object3D[], box = new THREE.Box3()) => {
  box.makeEmpty();
  for (const root of objects) {
    if (!shown(root)) continue;
    root.updateWorldMatrix(true, true);
    root.traverseVisible((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const posed = mesh as THREE.SkinnedMesh;
      if (posed.isSkinnedMesh) {
        posed.computeBoundingBox();
        partBox.copy(posed.boundingBox!);
      } else {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        partBox.copy(mesh.geometry.boundingBox!);
      }
      box.union(partBox.applyMatrix4(mesh.matrixWorld));
    });
  }
  return box;
};

const shownInScene = (object: THREE.Object3D, scene: THREE.Scene) => {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    if (!o.visible) return false;
    if (o === scene) return true;
  }
  return false;
};

export interface IntersectVisibleOptions {
  skipNoPick?: boolean;
  skipRoots?: Set<THREE.Object3D>;
  maxDistance?: number;
}

const isRaycastLeaf = (object: THREE.Object3D) =>
  Boolean(
    (object as THREE.Mesh).isMesh ||
      (object as THREE.Points).isPoints ||
      (object as THREE.Line).isLine,
  );

export const intersectVisibleMeshes = (
  roots: readonly THREE.Object3D[],
  raycaster: THREE.Raycaster,
  opts?: IntersectVisibleOptions,
): THREE.Intersection[] => {
  const hits: THREE.Intersection[] = [];
  const skipNoPick = opts?.skipNoPick === true;
  const skipRoots = opts?.skipRoots;
  const visited = new Set<THREE.Object3D>();
  const walk = (object: THREE.Object3D) => {
    if (visited.has(object)) return;
    if (!object.visible) return;
    if (skipNoPick && object.userData?.noPick === true) return;
    if (skipRoots?.has(object)) return;
    visited.add(object);
    if (isRaycastLeaf(object) && object.layers.test(raycaster.layers)) {
      object.raycast(raycaster, hits);
    }
    const children = object.children;
    for (let i = 0; i < children.length; i++) walk(children[i]);
  };
  const hasMaxDistance = opts?.maxDistance !== undefined;
  const prevFar = raycaster.far;
  if (hasMaxDistance) raycaster.far = Math.min(prevFar, opts.maxDistance!);
  try {
    for (let i = 0; i < roots.length; i++) walk(roots[i]);
  } finally {
    if (hasMaxDistance) raycaster.far = prevFar;
  }
  hits.sort((a, b) => a.distance - b.distance);
  return hits;
};

const isPickableMeshHit = (hit: THREE.Intersection) => {
  const mesh = hit.object as THREE.Mesh;
  if (!mesh.isMesh) return false;
  const material = Array.isArray(mesh.material)
    ? mesh.material[hit.face?.materialIndex ?? 0]
    : mesh.material;
  return Boolean(
    material?.visible &&
      material.opacity !== 0 &&
      (!material.transparent || material.depthWrite),
  );
};

const ray = new THREE.Raycaster(),
  pointer = new THREE.Vector2();
export const hitTarget = <T extends { objects: THREE.Object3D[] }>(
  scene: THREE.Scene,
  camera: THREE.Camera,
  targets: T[],
  x: number,
  y: number,
  raycaster = ray,
): T | null => {
  if (targets.length === 0 || !scene.visible) return null;
  const targetRoots: THREE.Object3D[] = [];
  const targetRootSet = new Set<THREE.Object3D>();
  for (const target of targets) {
    for (const root of target.objects) {
      if (targetRootSet.has(root) || !shownInScene(root, scene)) continue;
      targetRootSet.add(root);
      targetRoots.push(root);
    }
  }
  if (targetRoots.length === 0) return null;

  raycaster.setFromCamera(pointer.set(x * 2 - 1, 1 - y * 2), camera);
  const targetHits = intersectVisibleMeshes(targetRoots, raycaster);
  let bestHit: THREE.Intersection | null = null;
  let bestTarget: T | null = null;
  for (const hit of targetHits) {
    if (!isPickableMeshHit(hit)) continue;
    for (let object: THREE.Object3D | null = hit.object; object; object = object.parent) {
      const target = targets.find((t) => t.objects.includes(object!));
      if (target) {
        bestHit = hit;
        bestTarget = target;
        break;
      }
    }
    if (bestTarget) break;
  }
  if (!bestHit || !bestTarget) return null;

  const occluderHits = intersectVisibleMeshes(scene.children, raycaster, {
    skipRoots: targetRootSet,
    maxDistance: bestHit.distance,
  });
  for (const hit of occluderHits) {
    if (hit.distance < bestHit.distance - 1e-4 && isPickableMeshHit(hit)) return null;
  }
  return bestTarget;
};
