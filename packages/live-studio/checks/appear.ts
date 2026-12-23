import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";

import { instanceBoxes } from "./lens";

export interface Switched {
  kind: "appears" | "vanishes";
  name: string;
  at: number;
  x: number;
  y: number;
}

const NONE = 0;
const FAINT = 1;
const SOLID = 2;
const NOTICED = 0.03;
const SAMPLES = 64;
const SEEN_SAMPLES = 4;
const UNCOVERED = 0.25;
const STAND_IN = 0.6;
const STAND_IN_REACH = 1.5;
const STAND_IN_SIZE = 2.5;
const SKIN_REACH = 0.5;

type Mesh = THREE.Mesh & {
  isInstancedMesh?: boolean;
  isInstancedMesh2?: boolean;
  isSkinnedMesh?: boolean;
  LODinfo?: { objects: THREE.Object3D[] } | null;
  count?: number;
  capacity?: number;
  poseBounds?: THREE.Box3;
  getActiveAndVisibilityAt?: (instance: number) => boolean;
  getMatrixAt?: (instance: number, matrix: THREE.Matrix4) => void;
  getInstanceVertexPosition?: (instance: number, vertex: number, target: THREE.Vector3) => THREE.Vector3;
};
type Kept = {
  trees: WeakMap<THREE.BufferGeometry, { version: unknown; bvh: MeshBVH }>;
  rows: Parameters<typeof instanceBoxes>[2];
};
type Pose = Kept & { camera: THREE.Camera; meshes: Mesh[]; posed: Map<string, MeshBVH> };
type Surface = { box: THREE.Box3; world: THREE.Matrix4; side: THREE.Side; geometry: THREE.BufferGeometry; tree: () => MeshBVH };
type Entity = { root: THREE.Object3D; name: string };
type Look = { points: THREE.Vector3[]; x: number; y: number; whole: THREE.Box3 };

const materialState = (m: THREE.Material) => {
  if (!m.visible || !m.colorWrite) return NONE;
  if (!m.transparent) return SOLID;
  if (m.opacity < 0.02) return NONE;
  return m.opacity >= 0.5 && m.depthWrite ? SOLID : FAINT;
};

const meshState = (object: THREE.Object3D, camera: THREE.Camera) => {
  const mesh = object as Mesh;
  if (!mesh.isMesh || !mesh.layers.test(camera.layers) || (mesh.isInstancedMesh && !mesh.count)) return NONE;
  if (mesh.matrixWorld.determinant() === 0) return NONE;
  return Math.max(...[mesh.material].flat().map(materialState));
};

const treeState = (object: THREE.Object3D, camera: THREE.Camera): number => {
  if (!object.visible) return NONE;
  let best = meshState(object, camera);
  for (let i = 0; best < SOLID && i < object.children.length; i++) best = Math.max(best, treeState(object.children[i]!, camera));
  return best;
};

const stateOf = (root: THREE.Object3D, camera: THREE.Camera) => {
  for (let p = root.parent; p; p = p.parent) if (!p.visible) return NONE;
  return treeState(root, camera);
};

const under = (object: THREE.Object3D, root: THREE.Object3D) => {
  for (let p: THREE.Object3D | null = object; p; p = p.parent) if (p === root) return true;
  return false;
};

const solidMeshes = (from: THREE.Object3D, camera: THREE.Camera, but?: THREE.Object3D) => {
  const meshes: Mesh[] = [];
  from.traverseVisible((o) => {
    if (meshState(o, camera) === SOLID && !(but && under(o, but))) meshes.push(o as Mesh);
  });
  return meshes;
};

const skeletonsUnder = (object: THREE.Object3D) => {
  const skeletons = new Set<unknown>();
  object.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) skeletons.add((o as THREE.SkinnedMesh).skeleton.bones[0]);
  });
  return skeletons.size;
};

const actorOf = (mesh: THREE.Object3D, scene: THREE.Object3D) => {
  for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if ("soleNow" in p) return p;
  let root = mesh;
  while (root.parent && root.parent !== scene && skeletonsUnder(root.parent) === 1) root = root.parent;
  return root;
};

const entitiesOf = (scene: THREE.Object3D, labels: Map<THREE.Object3D, string>) => {
  const named = new Map(labels);
  scene.traverse((o) => {
    if (!(o as THREE.SkinnedMesh).isSkinnedMesh) return;
    const root = actorOf(o, scene);
    if (!named.has(root)) named.set(root, root.name || o.name || "an unnamed actor");
  });
  return [...named].map(([root, name]) => ({ root, name }));
};

const pointsOf = (root: THREE.Object3D, camera: THREE.Camera) => {
  const meshes = solidMeshes(root, camera);
  const sizes = meshes.map((m) => (m.geometry.attributes.position?.count ?? 0) * (m.isInstancedMesh ? m.count! : 1));
  const step = Math.max(1, sizes.reduce((sum, n) => sum + n, 0) / SAMPLES);
  const points: THREE.Vector3[] = [];
  const instance = new THREE.Matrix4();
  let next = step / 2;
  meshes.forEach((mesh, m) => {
    const count = mesh.geometry.attributes.position?.count ?? 0;
    for (; next < sizes[m]!; next += step) {
      const i = Math.floor(next);
      const point = new THREE.Vector3();
      if (mesh.getInstanceVertexPosition) mesh.getInstanceVertexPosition(Math.floor(i / count), i % count, point);
      else mesh.getVertexPosition(i % count, point);
      if (mesh.isInstancedMesh) {
        mesh.getMatrixAt!(Math.floor(i / count), instance);
        point.applyMatrix4(instance);
      }
      points.push(point.applyMatrix4(mesh.matrixWorld));
    }
    next -= sizes[m]!;
  });
  return points;
};

const posed = (geometry: THREE.BufferGeometry, vertexAt: (i: number, target: THREE.Vector3) => THREE.Vector3) => {
  const position = new THREE.Float32BufferAttribute(geometry.attributes.position!.count * 3, 3);
  const at = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    vertexAt(i, at);
    position.setXYZ(i, at.x, at.y, at.z);
  }
  const copy = new THREE.BufferGeometry().setAttribute("position", position).setIndex(geometry.index);
  return new MeshBVH(copy, { indirect: true });
};

const still = (geometry: THREE.BufferGeometry, trees: Kept["trees"]) => {
  const position = geometry.attributes.position as THREE.BufferAttribute & { data?: THREE.InterleavedBuffer };
  const { version } = position.data ?? position;
  let tree = trees.get(geometry);
  if (!tree || tree.version !== version) {
    geometry.computeBoundingBox();
    trees.set(geometry, (tree = { version, bvh: new MeshBVH(geometry, { indirect: true }) }));
  }
  return tree.bvh;
};

const instancesIn = (mesh: Mesh, bounds: THREE.Box3, reach: THREE.Box3, rows: Kept["rows"]) => {
  const near = reach.clone().applyMatrix4(mesh.matrixWorld.clone().invert());
  const within: number[] = [];
  if (mesh.isInstancedMesh2) {
    const matrix = new THREE.Matrix4();
    const box = new THREE.Box3();
    for (let i = 0; i < mesh.capacity!; i++) {
      if (!mesh.getActiveAndVisibilityAt!(i)) continue;
      mesh.getMatrixAt!(i, matrix);
      if (box.copy(bounds).applyMatrix4(matrix).intersectsBox(near)) within.push(i);
    }
    return within;
  }
  const each = instanceBoxes(mesh as unknown as THREE.InstancedMesh, bounds, rows!);
  const { min, max } = near;
  for (let i = 0; i < mesh.count!; i++) {
    const o = i * 6;
    if (each[o]! > max.x || each[o + 3]! < min.x) continue;
    if (each[o + 1]! > max.y || each[o + 4]! < min.y) continue;
    if (each[o + 2]! <= max.z && each[o + 5]! >= min.z) within.push(i);
  }
  return within;
};

const surfacesOf = (mesh: Mesh, reach: THREE.Box3, pose: Pose): Surface[] => {
  const { geometry, matrixWorld } = mesh;
  if (!geometry.attributes.position || (mesh.parent as Mesh | null)?.LODinfo?.objects.includes(mesh)) return [];
  const materials = [mesh.material].flat();
  const twoSided = matrixWorld.determinant() < 0 || materials.some((m) => m.side === THREE.DoubleSide);
  const side = twoSided ? THREE.DoubleSide : materials[0]!.side;
  const posedOnce = (key: string, vertexAt: Parameters<typeof posed>[1]) => () => {
    let tree = pose.posed.get(key);
    if (!tree) pose.posed.set(key, (tree = posed(geometry, vertexAt)));
    return tree;
  };
  const surfaces = (box: THREE.Box3, world: THREE.Matrix4, tree: () => MeshBVH) =>
    box.intersectsBox(reach) ? [{ box, world, side, geometry, tree }] : [];
  const deformed = () => posedOnce(`${mesh.id}`, (i, target) => mesh.getVertexPosition(i, target));
  if (mesh.isSkinnedMesh) {
    const bones = new THREE.Box3();
    const at = new THREE.Vector3();
    for (const bone of (mesh as unknown as THREE.SkinnedMesh).skeleton.bones)
      bones.expandByPoint(at.setFromMatrixPosition(bone.matrixWorld));
    return surfaces(bones.expandByScalar(SKIN_REACH), matrixWorld, deformed());
  }
  if (mesh.morphTargetInfluences?.some((w) => w !== 0))
    return surfaces(new THREE.Box3().setFromObject(mesh, true), matrixWorld, deformed());
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const flat = () => still(geometry, pose.trees);
  if (!mesh.isInstancedMesh && !mesh.isInstancedMesh2)
    return surfaces(geometry.boundingBox!.clone().applyMatrix4(matrixWorld), matrixWorld, flat);
  const bounds = mesh.poseBounds ?? geometry.boundingBox!;
  return instancesIn(mesh, bounds, reach, pose.rows).flatMap((i) => {
    const world = new THREE.Matrix4();
    mesh.getMatrixAt!(i, world);
    world.premultiply(matrixWorld);
    const tree = mesh.getInstanceVertexPosition
      ? posedOnce(`${mesh.id}:${i}`, (v, target) => mesh.getInstanceVertexPosition!(i, v, target))
      : flat;
    return surfaces(bounds.clone().applyMatrix4(world), world, tree);
  });
};

const raysTo = (pose: Pose, points: THREE.Vector3[], but?: THREE.Object3D, also?: THREE.Box3) => {
  const { camera } = pose;
  const raycaster = new THREE.Raycaster();
  const at = new THREE.Vector2();
  const rays = points.map((point) => {
    const ndc = point.clone().project(camera);
    raycaster.setFromCamera(at.set(ndc.x, ndc.y), camera);
    return raycaster.ray.clone();
  });
  const reach = new THREE.Box3().setFromPoints([...points, ...rays.map((ray) => ray.origin)]);
  if (also) reach.union(also);
  const others = but ? pose.meshes.filter((mesh) => !under(mesh, but)) : pose.meshes;
  const surfaces = others.flatMap((mesh) => surfacesOf(mesh, reach, pose));
  const local = new THREE.Ray();
  const inverse = new THREE.Matrix4();
  const near = (camera as THREE.PerspectiveCamera).isPerspectiveCamera ? (camera as THREE.PerspectiveCamera).near : 0;
  return (i: number, hit: (at: THREE.Vector3, distance: number, reach: number) => boolean) => {
    const ray = rays[i]!;
    const length = ray.origin.distanceTo(points[i]!);
    return surfaces.some(({ box, world, side, geometry, tree }) => {
      if (!ray.intersectsBox(box)) return false;
      local.copy(ray).applyMatrix4(inverse.copy(world).invert());
      const { start, count } = geometry.drawRange;
      return tree()
        .raycast(local, side)
        .some((found) => {
          if (found.faceIndex! * 3 < start || found.faceIndex! * 3 >= start + count) return false;
          const distance = found.point.applyMatrix4(world).distanceTo(ray.origin);
          return distance >= near && hit(found.point, distance, length);
        });
    });
  };
};

const framed = (pose: Pose, points: THREE.Vector3[]) => {
  if (points.length < SEEN_SAMPLES) return null;
  const box = new THREE.Box2();
  for (const point of points) {
    const ndc = point.clone().project(pose.camera);
    box.expandByPoint(new THREE.Vector2(ndc.x, ndc.y));
  }
  const e = pose.camera.projectionMatrix.elements;
  const size = box.getSize(new THREE.Vector2());
  if (Math.max(size.y / 2, ((size.x / 2) * e[5]!) / e[0]!) < NOTICED) return null;
  const centre = box.getCenter(new THREE.Vector2());
  return { points, x: (centre.x + 1) / 2, y: (1 - centre.y) / 2 };
};

const lookAt = (pose: Pose, root: THREE.Object3D): Look | null => {
  const all = pointsOf(root, pose.camera);
  const inFrame = all.filter((point) => {
    const ndc = point.clone().project(pose.camera);
    return Math.abs(ndc.x) <= 1 && Math.abs(ndc.y) <= 1 && Math.abs(ndc.z) <= 1;
  });
  if (!framed(pose, inFrame)) return null;
  const cast = raysTo(pose, inFrame, root);
  const hidden = (_: THREE.Vector3, distance: number, reach: number) => distance < reach - Math.max(0.02, reach * 0.003);
  const uncovered = inFrame.filter((_, i) => !cast(i, hidden));
  if (uncovered.length < inFrame.length * UNCOVERED) return null;
  const seen = framed(pose, uncovered);
  return seen && { ...seen, whole: new THREE.Box3().setFromPoints(all) };
};

const handedOver = (root: THREE.Object3D, { whole }: Look, left: Pose, come: Pose) => {
  const were = new Set(left.meshes);
  const size = whole.getSize(new THREE.Vector3()).length();
  const centre = whole.getCenter(new THREE.Vector3());
  const taken = new THREE.Box3();
  for (const mesh of come.meshes) {
    if (were.has(mesh) || under(mesh, root)) continue;
    const box = new THREE.Box3().setFromPoints(pointsOf(mesh, come.camera));
    if (box.getCenter(new THREE.Vector3()).distanceTo(centre) < size * STAND_IN_REACH) taken.union(box);
  }
  const ratio = taken.getSize(new THREE.Vector3()).length() / size;
  return ratio > 1 / STAND_IN_SIZE && ratio < STAND_IN_SIZE;
};

const stoodIn = (pose: Pose, { points }: Look) => {
  const place = new THREE.Box3().setFromPoints(points);
  const size = place.getSize(new THREE.Vector3());
  const centre = place.getCenter(new THREE.Vector3());
  place.expandByScalar(size.length() * 0.1);
  place.min.y += size.length() * 0.1 + size.y * 0.05;
  const aims = points.map((point) => point.clone().lerp(centre, 0.15));
  const cast = raysTo(pose, aims, undefined, place);
  return aims.filter((_, i) => cast(i, (hit) => place.containsPoint(hit))).length >= points.length * STAND_IN;
};

export const switchWatch = (
  scene: THREE.Object3D,
  labels: Map<THREE.Object3D, string>,
  cameraNow: () => THREE.Camera,
  draw: (t: number) => Promise<unknown>,
  { cuts, windows, fps }: { cuts: number[]; windows: [number, number][]; fps: number },
) => {
  let entities: Entity[] | undefined;
  let was: number[] | undefined;
  const found: Switched[] = [];
  const kept: Kept = { trees: new WeakMap(), rows: new WeakMap() };
  const poseNow = (): Pose => {
    const camera = cameraNow();
    return { ...kept, camera, meshes: solidMeshes(scene, camera), posed: new Map() };
  };
  const show = async (f: number) => {
    await draw(f / fps);
    scene.updateMatrixWorld(true);
    cameraNow().updateMatrixWorld(true);
  };
  const frame = async (f: number) => {
    entities ??= entitiesOf(scene, labels);
    const camera = cameraNow();
    const now = entities.map(({ root }) => stateOf(root, camera));
    const before = was;
    was = now;
    if (!before) return;
    const flipped = entities.flatMap((entity, i) =>
      before[i]! + now[i]! === SOLID && before[i] !== now[i]
        ? [{ ...entity, kind: now[i] ? ("appears" as const) : ("vanishes" as const) }]
        : [],
    );
    const t = f / fps;
    const from = (f - 1) / fps;
    if (!flipped.length || cuts.some((c) => c > from + 1e-6 && c <= t + 1e-6)) return;
    if (windows.some(([a, b]) => t > a && from < b)) return;
    const outer = flipped.filter((c) => !flipped.some((o) => o !== c && o.kind === c.kind && under(c.root, o.root)));
    const here = poseNow();
    const appearing = outer.filter((c) => c.kind === "appears").map((c) => ({ ...c, look: lookAt(here, c.root) }));
    if (!outer.some((c) => c.kind === "vanishes") && appearing.every((c) => !c.look)) return;
    await show(f - 1);
    const earlier = poseNow();
    const vanishing = outer.filter((c) => c.kind === "vanishes").map((c) => ({ ...c, look: lookAt(earlier, c.root) }));
    const unfilled = appearing.filter((c) => c.look && !stoodIn(earlier, c.look) && !handedOver(c.root, c.look, here, earlier));
    await show(f);
    const left = vanishing.filter((c) => c.look && !stoodIn(here, c.look) && !handedOver(c.root, c.look, earlier, here));
    for (const c of [...unfilled, ...left]) found.push({ kind: c.kind, name: c.name, at: t, x: c.look!.x, y: c.look!.y });
  };
  return { frame, found };
};
