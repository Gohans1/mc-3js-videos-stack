import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";

export const LENS_MARGIN = 0.05;
const SKIN_REACH = 0.5;

export interface LensFault {
  kind: "near" | "crossed";
  name: string;
}

export interface LensOptions {
  bvhs?: WeakMap<THREE.BufferGeometry, MeshBVH>;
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
    ? 0
    : materials.every((m) => m.side === THREE.BackSide)
      ? -1
      : 1;

const labelOf = (mesh: THREE.Mesh, labels?: Map<THREE.Object3D, string>) => {
  for (let o: THREE.Object3D | null = mesh; o && !(o as THREE.Scene).isScene; o = o.parent) {
    const name = labels?.get(o) ?? o.name;
    if (name) return name;
  }
  const at = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
  return `an unnamed mesh at (${at.toArray().map((v) => v.toFixed(2)).join(", ")})`;
};

export function lensFaults(
  scene: THREE.Object3D,
  camera: THREE.Camera & { near: number },
  from?: THREE.Vector3,
  { bvhs = new WeakMap(), labels }: LensOptions = {},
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
  const touches = (tri: THREE.Triangle, side: number, flip: number, cuts: Cuts) => {
    triangle.a.copy(tri.a).applyMatrix4(toCamera);
    triangle.b.copy(tri.b).applyMatrix4(toCamera);
    triangle.c.copy(tri.c).applyMatrix4(toCamera);
    if (side) {
      triangle.getNormal(normal);
      const facing = ortho ? normal.z : -normal.dot(triangle.a);
      if (facing * side * flip <= 0) return false;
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

  const skinned = (mesh: THREE.SkinnedMesh, side: number, cuts: Cuts) => {
    const at = new THREE.Vector3();
    const bones = new THREE.Box3();
    for (const bone of mesh.skeleton.bones) bones.expandByPoint(bone.getWorldPosition(at));
    if (!bones.expandByScalar(SKIN_REACH).intersectsBox(worldNear)) return;
    const { index, attributes } = mesh.geometry;
    const points = Array.from({ length: attributes.position!.count }, (_, i) =>
      mesh.getVertexPosition(i, new THREE.Vector3()),
    );
    toCamera.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    const flip = Math.sign(mesh.matrixWorld.determinant());
    const tri = new THREE.Triangle();
    for (let i = 0, n = index?.count ?? points.length; i < n; i += 3) {
      tri.set(
        points[index ? index.getX(i) : i]!,
        points[index ? index.getX(i + 1) : i + 1]!,
        points[index ? index.getX(i + 2) : i + 2]!,
      );
      if (touches(tri, side, flip, cuts)) return add("near", mesh);
    }
  };

  const rigid = (mesh: THREE.Mesh, side: number, world: THREE.Matrix4, cuts: Cuts) => {
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const bounds = geometry.boundingBox!.clone().applyMatrix4(world);
    if (!bounds.intersectsBox(reach)) return;
    let bvh = bvhs.get(geometry);
    if (!bvh) bvhs.set(geometry, (bvh = new MeshBVH(geometry, { indirect: true })));
    if (bounds.intersectsBox(worldNear)) {
      toCamera.multiplyMatrices(camera.matrixWorldInverse, world);
      const flip = Math.sign(world.determinant());
      const scratch = new THREE.Box3();
      if (
        bvh.shapecast({
          intersectsBounds: (box) => scratch.copy(box).applyMatrix4(toCamera).intersectsBox(near),
          intersectsTriangle: (tri) => touches(tri, side, flip, cuts),
        })
      )
        add("near", mesh);
    }
    if (!moved) return;
    const inverse = world.clone().invert();
    const start = moved.clone().applyMatrix4(inverse);
    const step = eye.clone().applyMatrix4(inverse).sub(start);
    const ray = new THREE.Ray(start, step.clone().normalize());
    const hits = bvh.raycast(ray, THREE.DoubleSide, 0, step.length());
    const solid = (at: THREE.Vector3) => !cuts || drawn([at], cuts.planes, cuts.intersection);
    if (hits.some((hit) => solid(hit.point.clone().applyMatrix4(world)))) add("crossed", mesh);
  };

  scene.traverseVisible((o) => {
    const mesh = o as THREE.Mesh & Partial<THREE.InstancedMesh> & { isBatchedMesh?: boolean };
    if (!mesh.isMesh || mesh.isBatchedMesh || !mesh.geometry.attributes.position) return;
    if (!mesh.layers.test(camera.layers) || mesh.userData.skipClearance) return;
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (p === camera) return;
    const walls = ([mesh.material].flat() as Drawn[]).filter(isWall);
    if (!walls.length) return;
    const side = sideOf(walls);
    const cuts = cutsOf(walls[0]!);
    if ((mesh as unknown as THREE.SkinnedMesh).isSkinnedMesh)
      return skinned(mesh as unknown as THREE.SkinnedMesh, side, cuts);
    if (!mesh.isInstancedMesh) return rigid(mesh, side, mesh.matrixWorld, cuts);
    const instance = new THREE.Matrix4();
    for (let i = 0; i < mesh.count!; i++) {
      mesh.getMatrixAt!(i, instance);
      rigid(mesh, side, instance.premultiply(mesh.matrixWorld), cuts);
    }
  });
  return [...found.values()];
}
