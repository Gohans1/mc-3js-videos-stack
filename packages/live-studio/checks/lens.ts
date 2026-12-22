import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";

export const LENS_MARGIN = 0.05;
const SKIN_REACH = 0.5;
const OWN_HEAD_METRES = 0.25;
const SIX_WAYS = [0, 1, 2].flatMap((axis) =>
  [1, -1].map((sign) => new THREE.Vector3(0.013, 0.027, 0.019).setComponent(axis, sign).normalize()),
);

export interface LensFault {
  kind: "near" | "crossed" | "inside";
  name: string;
}

interface InstanceBoxes {
  version: number;
  geometry: THREE.BufferGeometry;
  minMax: Float32Array;
}

export interface LensOptions {
  bvhs?: WeakMap<THREE.BufferGeometry, MeshBVH>;
  rows?: WeakMap<THREE.InstancedMesh, InstanceBoxes>;
  labels?: Map<THREE.Object3D, string>;
}

type Drawn = THREE.Material & { transmission?: number };

const isWall = (m: Drawn | undefined) =>
  !!m &&
  m.visible &&
  m.colorWrite &&
  m.depthWrite &&
  m.depthTest &&
  !(m.transparent && m.opacity < 0.5) &&
  !((m.transmission ?? 0) > 0);

const clip = (polygon: THREE.Vector3[], plane: THREE.Plane) =>
  polygon.flatMap((a, i) => {
    const b = polygon[(i + 1) % polygon.length]!;
    const da = plane.distanceToPoint(a);
    const db = plane.distanceToPoint(b);
    const crossing = da * db < 0 ? [a.clone().lerp(b, da / (da - db))] : [];
    return da >= 0 ? [a, ...crossing] : crossing;
  });

const drawn = (polygon: THREE.Vector3[], planes: THREE.Plane[], intersection: boolean) =>
  intersection
    ? polygon.some((p) => planes.some((plane) => plane.distanceToPoint(p) >= 0))
    : planes.reduce(clip, polygon).length > 0;

const faces = (box: THREE.Box3) =>
  [0, 1, 2].flatMap((axis) => {
    const way = new THREE.Vector3().setComponent(axis, 1);
    return [
      new THREE.Plane(way, -box.min.getComponent(axis)),
      new THREE.Plane(way.clone().negate(), box.max.getComponent(axis)),
    ];
  });

const nearBox = (camera: THREE.Camera & { near: number }) => {
  const e = camera.projectionMatrix.elements;
  const depth = camera.near + LENS_MARGIN;
  const ortho = e[11] === 0;
  const x = (side: number) => (ortho ? (side - e[12]!) / e[0]! : (depth * (e[8]! + side)) / e[0]!);
  const y = (side: number) => (ortho ? (side - e[13]!) / e[5]! : (depth * (e[9]! + side)) / e[5]!);
  return {
    ortho,
    box: new THREE.Box3(new THREE.Vector3(x(-1), y(-1), -depth), new THREE.Vector3(x(1), y(1), 0)),
  };
};

const sideOf = (materials: Drawn[]) =>
  materials.some((m) => m.side === THREE.DoubleSide)
    ? THREE.DoubleSide
    : materials.every((m) => m.side === THREE.BackSide)
      ? THREE.BackSide
      : THREE.FrontSide;

const facingSign = { [THREE.FrontSide]: 1, [THREE.BackSide]: -1, [THREE.DoubleSide]: 0 };

const labelOf = (mesh: THREE.Mesh, labels?: Map<THREE.Object3D, string>) => {
  let named = "";
  for (let o: THREE.Object3D | null = mesh; o && !(o as THREE.Scene).isScene; o = o.parent) {
    const name = labels?.get(o) ?? o.name;
    if (name && "soleNow" in o) return name;
    named ||= name;
  }
  if (named) return named;
  const at = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
  return `an unnamed mesh at (${at.toArray().map((v) => v.toFixed(2)).join(", ")})`;
};

const instanceBoxes = (mesh: THREE.InstancedMesh, cache: WeakMap<THREE.InstancedMesh, InstanceBoxes>) => {
  const { version, array, count } = mesh.instanceMatrix;
  const geometry = mesh.geometry;
  const held = cache.get(mesh);
  if (held?.version === version && held.geometry === geometry) return held.minMax;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const mid = geometry.boundingBox!.getCenter(new THREE.Vector3()).toArray();
  const half = geometry.boundingBox!.getSize(new THREE.Vector3()).multiplyScalar(0.5).toArray();
  const minMax = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) {
    const m = i * 16;
    for (let axis = 0; axis < 3; axis++) {
      let at = array[m + 12 + axis]!;
      let reach = 0;
      for (let k = 0; k < 3; k++) {
        const v = array[m + k * 4 + axis]!;
        at += v * mid[k]!;
        reach += Math.abs(v) * half[k]!;
      }
      minMax[i * 6 + axis] = at - reach;
      minMax[i * 6 + 3 + axis] = at + reach;
    }
  }
  cache.set(mesh, { version, geometry, minMax });
  return minMax;
};

export function lensFaults(
  scene: THREE.Object3D,
  camera: THREE.Camera & { near: number },
  from?: THREE.Vector3,
  { bvhs = new WeakMap(), rows = new WeakMap(), labels }: LensOptions = {},
): LensFault[] {
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const { box: near, ortho } = nearBox(camera);
  const eye = camera.getWorldPosition(new THREE.Vector3());
  const worldNear = near.clone().applyMatrix4(camera.matrixWorld);
  const moved = from && from.distanceTo(eye) > 1e-6 ? from : null;
  const reach = moved ? worldNear.clone().expandByPoint(moved).expandByPoint(eye) : worldNear;

  const toCamera = new THREE.Matrix4();
  const triangle = new THREE.Triangle();
  const normal = new THREE.Vector3();
  const inBox = faces(near);
  type Cuts = { planes: THREE.Plane[]; here: THREE.Plane[]; intersection: boolean } | undefined;
  const cutsOf = (material: Drawn): Cuts =>
    material.clippingPlanes?.length
      ? {
          planes: material.clippingPlanes,
          here: material.clippingPlanes.map((p) => p.clone().applyMatrix4(camera.matrixWorldInverse)),
          intersection: material.clipIntersection,
        }
      : undefined;
  const solid = (at: THREE.Vector3, cuts: Cuts) => !cuts || drawn([at], cuts.planes, cuts.intersection);
  const touches = (tri: THREE.Triangle, side: THREE.Side, flip: number, cuts: Cuts) => {
    triangle.a.copy(tri.a).applyMatrix4(toCamera);
    triangle.b.copy(tri.b).applyMatrix4(toCamera);
    triangle.c.copy(tri.c).applyMatrix4(toCamera);
    if (side !== THREE.DoubleSide) {
      triangle.getNormal(normal);
      const facing = ortho ? normal.z : -normal.dot(triangle.a);
      if (facing * facingSign[side]! * flip <= 0) return false;
    }
    if (!near.intersectsTriangle(triangle)) return false;
    if (!cuts) return true;
    const inside = inBox.reduce(clip, [triangle.a, triangle.b, triangle.c]);
    return drawn(inside, cuts.here, cuts.intersection);
  };

  const found = new Map<string, LensFault>();
  const add = (kind: LensFault["kind"], mesh: THREE.Mesh) => {
    const name = labelOf(mesh, labels);
    found.set(`${kind} ${name}`, { kind, name });
  };
  const pathIn = (inverse: THREE.Matrix4) => {
    const start = moved!.clone().applyMatrix4(inverse);
    const step = eye.clone().applyMatrix4(inverse).sub(start);
    return { ray: new THREE.Ray(start, step.clone().normalize()), length: step.length() };
  };

  interface Person {
    mesh: THREE.Mesh;
    near: boolean;
    around: boolean;
    exits: ({ distance: number; back: boolean } | undefined)[];
  }
  const people = new Map<THREE.Bone, Person>();
  const personOf = (mesh: THREE.SkinnedMesh) => {
    const root = mesh.skeleton.bones[0]!;
    let person = people.get(root);
    if (person) return person;
    const at = new THREE.Vector3();
    const bones = new THREE.Box3();
    let ownHead = false;
    for (const bone of mesh.skeleton.bones) {
      bones.expandByPoint(at.setFromMatrixPosition(bone.matrixWorld));
      ownHead ||= /head/i.test(bone.name) && at.distanceTo(eye) < OWN_HEAD_METRES;
    }
    bones.expandByScalar(SKIN_REACH);
    person = { mesh, near: bones.intersectsBox(reach), around: !ownHead && bones.containsPoint(eye), exits: [] };
    people.set(root, person);
    return person;
  };
  const skinned = (mesh: THREE.SkinnedMesh, side: THREE.Side, cuts: Cuts) => {
    const person = personOf(mesh);
    if (!person.near) return;
    const { index, attributes } = mesh.geometry;
    const points = Array.from({ length: attributes.position!.count }, (_, i) =>
      mesh.getVertexPosition(i, new THREE.Vector3()),
    );
    toCamera.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    const flip = Math.sign(mesh.matrixWorld.determinant());
    const inverse = mesh.matrixWorld.clone().invert();
    const path = moved ? pathIn(inverse) : null;
    const local = eye.clone().applyMatrix4(inverse);
    const out = person.around ? SIX_WAYS.map((way) => new THREE.Ray(local, way)) : [];
    const tri = new THREE.Triangle();
    const hit = new THREE.Vector3();
    const facing = new THREE.Vector3();
    let touched = false;
    let crossed = false;
    for (let i = 0, n = index?.count ?? points.length; i < n; i += 3) {
      tri.set(
        points[index ? index.getX(i) : i]!,
        points[index ? index.getX(i + 1) : i + 1]!,
        points[index ? index.getX(i + 2) : i + 2]!,
      );
      touched ||= touches(tri, side, flip, cuts);
      if (path && !crossed && path.ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) {
        crossed =
          hit.distanceTo(path.ray.origin) <= path.length && solid(hit.applyMatrix4(mesh.matrixWorld), cuts);
      }
      out.forEach((ray, way) => {
        if (!ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) return;
        const distance = hit.distanceTo(local);
        if (distance >= (person.exits[way]?.distance ?? Infinity)) return;
        if (!solid(hit.applyMatrix4(mesh.matrixWorld), cuts)) return;
        person.exits[way] = { distance, back: tri.getNormal(facing).dot(ray.direction) > 0 };
      });
    }
    if (touched) add("near", mesh);
    if (crossed) add("crossed", mesh);
  };

  const whole = new THREE.Box3();
  const rigid = (mesh: THREE.Mesh, side: THREE.Side, world: THREE.Matrix4, cuts: Cuts) => {
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!whole.copy(geometry.boundingBox!).applyMatrix4(world).intersectsBox(reach)) return;
    const touchesNear = whole.intersectsBox(worldNear);
    let bvh = bvhs.get(geometry);
    if (!bvh) bvhs.set(geometry, (bvh = new MeshBVH(geometry, { indirect: true })));
    if (touchesNear) {
      toCamera.multiplyMatrices(camera.matrixWorldInverse, world);
      const flip = Math.sign(world.determinant());
      const bounds = new THREE.Box3();
      if (
        bvh.shapecast({
          intersectsBounds: (box) => bounds.copy(box).applyMatrix4(toCamera).intersectsBox(near),
          intersectsTriangle: (tri) => touches(tri, side, flip, cuts),
        })
      )
        add("near", mesh);
    }
    const inverse = world.clone().invert();
    const local = eye.clone().applyMatrix4(inverse);
    const drawnAt = (hit: THREE.Intersection) => solid(hit.point.clone().applyMatrix4(world), cuts);
    const seesItsBack = (way: THREE.Vector3) => {
      const hits = bvh.raycast(new THREE.Ray(local, way), THREE.DoubleSide).filter(drawnAt);
      const first = hits.sort((a, b) => a.distance - b.distance)[0];
      return !!first && first.face!.normal.dot(way) > 0;
    };
    if (side === THREE.FrontSide && geometry.boundingBox!.containsPoint(local) && SIX_WAYS.every(seesItsBack))
      add("inside", mesh);
    if (!moved) return;
    const path = pathIn(inverse);
    if (bvh.raycast(path.ray, THREE.DoubleSide, 0, path.length).some(drawnAt)) add("crossed", mesh);
  };

  const reachHere = new THREE.Box3();
  const instance = new THREE.Matrix4();
  const instanced = (mesh: THREE.InstancedMesh, side: THREE.Side, cuts: Cuts) => {
    const each = instanceBoxes(mesh, rows);
    const { min, max } = reachHere.copy(reach).applyMatrix4(instance.copy(mesh.matrixWorld).invert());
    for (let i = 0; i < mesh.count; i++) {
      const o = i * 6;
      if (each[o]! > max.x || each[o + 3]! < min.x) continue;
      if (each[o + 1]! > max.y || each[o + 4]! < min.y) continue;
      if (each[o + 2]! > max.z || each[o + 5]! < min.z) continue;
      mesh.getMatrixAt(i, instance);
      rigid(mesh, side, instance.premultiply(mesh.matrixWorld), cuts);
    }
  };

  type Any = THREE.Mesh & { isBatchedMesh?: boolean; isInstancedMesh?: boolean; isSkinnedMesh?: boolean };
  scene.traverseVisible((o) => {
    const mesh = o as Any;
    if (!mesh.isMesh || mesh.isBatchedMesh || !mesh.geometry.attributes.position) return;
    if (!mesh.layers.test(camera.layers) || mesh.userData.skipClearance) return;
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (p === camera) return;
    const walls = ([mesh.material].flat() as Drawn[]).filter(isWall);
    if (!walls.length) return;
    const side = sideOf(walls);
    const cuts = cutsOf(walls[0]!);
    if (mesh.isSkinnedMesh) return skinned(mesh as unknown as THREE.SkinnedMesh, side, cuts);
    if (mesh.isInstancedMesh) return instanced(mesh as unknown as THREE.InstancedMesh, side, cuts);
    rigid(mesh, side, mesh.matrixWorld, cuts);
  });
  for (const person of people.values())
    if (SIX_WAYS.every((_, way) => person.exits[way]?.back)) add("inside", person.mesh);
  return [...found.values()];
}
