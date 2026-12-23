import * as THREE from "three";

import { isSharedGeometry, makeShallowGeometry, markSharedGeometry, registerDerivedGeometry } from "./person";

const shaped = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
const worn = new WeakMap<THREE.Mesh, { source: THREE.BufferGeometry; users: number }>();

const ss = THREE.MathUtils.smoothstep;
const RELAXED_TO = 0.75;
const INNER_UP = { inner: 0.24, to: 0.75, outer: -0.04 };
const OUTER_UP = { outer: 0.36, from: 0, to: 0.7 };
const DOWN = { inner: 0.17, all: 0.02, knit: 0.05 };
const LOWER_TEETH_DROP = 0.5;

type Shape = (p: THREE.Vector3, was: THREE.Vector3) => THREE.Vector3;

function headSpace(mesh: THREE.SkinnedMesh, rest: THREE.Quaternion) {
  const i = mesh.skeleton.bones.findIndex((b) => b.name === "mixamorigHead");
  if (i < 0) return null;
  const matrix = new THREE.Matrix4()
    .makeRotationFromQuaternion(rest)
    .multiply(mesh.skeleton.boneInverses[i]!)
    .multiply(mesh.bindMatrix);
  const linear = new THREE.Matrix3().setFromMatrix4(matrix);
  const position = mesh.geometry.getAttribute("position");
  return {
    matrix,
    linear,
    points: Array.from({ length: position.count }, (_, k) =>
      new THREE.Vector3().fromBufferAttribute(position, k).applyMatrix4(matrix),
    ),
    delta(name: string) {
      const index = mesh.morphTargetDictionary![name];
      const morph = index === undefined ? undefined : mesh.geometry.morphAttributes.position?.[index];
      return morph
        ? Array.from({ length: position.count }, (_, k) =>
            new THREE.Vector3().fromBufferAttribute(morph, k).applyMatrix3(linear),
          )
        : null;
    },
  };
}
type Space = NonNullable<ReturnType<typeof headSpace>>;

function rebuilt(
  mesh: THREE.SkinnedMesh,
  space: Space,
  points: readonly THREE.Vector3[] | null,
  shapes: Record<string, Shape>,
) {
  const geometry = makeShallowGeometry(mesh.geometry, true);
  const written = (list: readonly THREE.Vector3[]) => {
    const attribute = new THREE.Float32BufferAttribute(list.length * 3, 3);
    list.forEach((v, k) => attribute.setXYZ(k, v.x, v.y, v.z));
    return attribute;
  };
  if (points) {
    const home = space.matrix.clone().invert();
    geometry.setAttribute("position", written(points.map((p) => p.clone().applyMatrix4(home))));
  }
  const home = space.linear.clone().invert();
  for (const [name, shape] of Object.entries(shapes)) {
    const delta = space.delta(name);
    if (!delta) continue;
    geometry.morphAttributes.position![mesh.morphTargetDictionary![name]!] = written(
      delta.map((was, k) => shape((points ?? space.points)[k]!, was).applyMatrix3(home)),
    );
  }
  return geometry;
}

function brows(brow: THREE.SkinnedMesh, skin: THREE.SkinnedMesh, rest: THREE.Quaternion) {
  const own = headSpace(brow, rest);
  const under = headSpace(skin, rest);
  if (!own || !under) return null;

  const sides = [1, -1].map((sign) => {
    const mine = own.points.filter((p) => p.x * sign > 0);
    const lo = Math.min(...mine.map((p) => Math.abs(p.x)));
    const width = Math.max(...mine.map((p) => Math.abs(p.x))) - lo;
    const along = (p: THREE.Vector3) => (Math.abs(p.x) - lo) / width;
    const height = (from: number, to: number) => {
      const slice = mine.filter((p) => along(p) >= from && along(p) <= to);
      return slice.reduce((sum, p) => sum + p.y, 0) / slice.length;
    };
    return { width, along, lift: Math.max(0, height(0.55, 0.75) - height(0, 0.17)) };
  });
  const sideOf = (p: THREE.Vector3) => sides[p.x > 0 ? 0 : 1]!;

  const reach = 0.3 * sides[0]!.width;
  const near = new THREE.Box3().setFromPoints(own.points).expandByScalar(2 * reach);
  const around = under.points.flatMap((p, k) => (near.containsPoint(p) ? [k] : []));
  const surfaceWith = (name?: string) => {
    const delta = name ? under.delta(name) : null;
    const surface = around.map((k) => (delta ? under.points[k]!.clone().add(delta[k]!) : under.points[k]!));
    return (x: number, y: number, z: number) => {
      let sum = 0;
      let weight = 0;
      for (const s of surface) {
        const d = (s.x - x) ** 2 + (s.y - y) ** 2;
        if (d > reach ** 2 || Math.abs(s.z - z) > reach) continue;
        const k = 1 / (d * d + (reach / 6) ** 4);
        sum += s.z * k;
        weight += k;
      }
      return weight ? sum / weight : z;
    };
  };
  const still = surfaceWith();

  const relaxed = own.points.map((p) => {
    const side = sideOf(p);
    const y = p.y + side.lift * (1 - ss(side.along(p), 0, RELAXED_TO));
    return new THREE.Vector3(p.x, y, p.z + still(p.x, y, p.z) - still(p.x, p.y, p.z));
  });

  const riding = (name: string, to: (u: number, width: number, p: THREE.Vector3) => [number, number] | null): Shape => {
    const moved = surfaceWith(name);
    return (p, was) => {
      const { width, along } = sideOf(p);
      const goal = to(along(p), width, p);
      if (!goal) return was.clone();
      const [x, y] = goal;
      return new THREE.Vector3(x, y, moved(p.x + x, p.y + y, p.z) - still(p.x, p.y, p.z));
    };
  };
  const shapes: Record<string, Shape> = {
    browInnerUp: riding("browInnerUp", (u, width) => [
      0,
      width * (INNER_UP.inner * (1 - ss(u, 0, INNER_UP.to)) + INNER_UP.outer * ss(u, 0.6, 1)),
    ]),
  };
  for (const [side, sign] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    shapes[`browOuterUp${side}`] = riding(`browOuterUp${side}`, (u, width, p) =>
      p.x * sign > 0 ? [0, width * OUTER_UP.outer * ss(u, OUTER_UP.from, OUTER_UP.to)] : null,
    );
    shapes[`browDown${side}`] = riding(`browDown${side}`, (u, width, p) =>
      p.x * sign > 0
        ? [
            -sign * width * DOWN.knit * (1 - ss(u, 0, 0.6)),
            -width * (DOWN.inner * (1 - ss(u, 0, RELAXED_TO)) + DOWN.all),
          ]
        : null,
    );
  }
  return rebuilt(brow, own, relaxed, shapes);
}

function lowerJaw(mesh: THREE.SkinnedMesh, rest: THREE.Quaternion) {
  const space = headSpace(mesh, rest);
  if (!space) return null;
  const follow: Shape = (_, was) => new THREE.Vector3(was.x, was.y * (was.y < 0 ? LOWER_TEETH_DROP : 1), was.z);
  return rebuilt(mesh, space, null, { jawOpen: follow, viseme_aa: follow });
}

export function shapeMakeHumanFace(person: THREE.Object3D, rest: THREE.Quaternion) {
  const meshes: THREE.SkinnedMesh[] = [];
  person.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.morphTargetDictionary) meshes.push(o);
  });
  const skin = meshes
    .filter((m) => "browInnerUp" in m.morphTargetDictionary! && !/eyebrow/i.test(m.name))
    .sort((a, b) => b.geometry.getAttribute("position").count - a.geometry.getAttribute("position").count)[0];
  const undo: (() => void)[] = [];
  for (const mesh of meshes) {
    const source = worn.get(mesh)?.source ?? mesh.geometry;
    const brow = /eyebrow/i.test(mesh.name) && skin;
    if (source.userData.shaped || !(brow || /teeth|tongue/i.test(mesh.name))) continue;
    let geometry = shaped.get(source);
    if (!geometry) {
      const made = brow ? brows(mesh, skin!, rest) : lowerJaw(mesh, rest);
      if (!made) continue;
      geometry = made;
      geometry.userData.shaped = true;
      if (isSharedGeometry(source)) {
        markSharedGeometry(geometry);
        registerDerivedGeometry(source, geometry);
      }
      shaped.set(source, geometry);
    }
    mesh.geometry = geometry;
    const use = worn.get(mesh) ?? { source, users: 0 };
    use.users++;
    worn.set(mesh, use);
    undo.push(() => {
      if (--use.users) return;
      worn.delete(mesh);
      mesh.geometry = source;
    });
  }
  return () => undo.forEach((restore) => restore());
}
