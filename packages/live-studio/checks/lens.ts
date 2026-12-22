import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";

export const LENS_MARGIN = 0.05;
const SKIN_REACH = 0.5;
const OWN_HEAD_METRES = 0.25;
const EYE_REACH = 0.07;
const SIX_WAYS = [0, 1, 2].flatMap((axis) =>
  [1, -1].map((sign) => new THREE.Vector3(0.013, 0.027, 0.019).setComponent(axis, sign).normalize()),
);

export interface LensFault {
  kind: "near" | "crossed" | "inside";
  name: string;
}

interface InstanceBoxes {
  version: number;
  bounds: THREE.Box3;
  minMax: Float32Array;
}

export type Unjudged = "BatchedMesh" | "moved in a shader" | "inside two-sided";

interface Tree {
  bvh: MeshBVH;
  size: number;
  stale?: boolean;
}

export interface LensOptions {
  bvhs?: WeakMap<THREE.BufferGeometry, Tree>;
  versions?: WeakMap<THREE.BufferGeometry, unknown[]>;
  rows?: WeakMap<THREE.InstancedMesh, InstanceBoxes>;
  labels?: Map<THREE.Object3D, string>;
  worlds?: Map<THREE.Object3D, THREE.Matrix4>;
  shaders?: WeakMap<THREE.Material, boolean>;
  unjudged?: Map<Unjudged, Map<THREE.Object3D, string>>;
}

type Drawn = THREE.Material & { transmission?: number; isShaderMaterial?: boolean; displacementMap?: unknown };

type VertexAt = (vertex: number, target: THREE.Vector3) => THREE.Vector3;

type Any = THREE.Mesh & {
  isBatchedMesh?: boolean;
  isInstancedMesh?: boolean;
  isInstancedMesh2?: boolean;
  isSkinnedMesh?: boolean;
  LODinfo?: { objects: THREE.Object3D[] } | null;
  skeleton?: unknown;
};

type Crowd = THREE.InstancedMesh & {
  poseBounds?: THREE.Box3;
  getInstanceVertexPosition?: (instance: number, vertex: number, target: THREE.Vector3) => THREE.Vector3;
};

type Scattered = THREE.InstancedMesh & {
  capacity: number;
  getActiveAndVisibilityAt: (instance: number) => boolean;
};

const WRITES_POSITION = /\b(?:transformed|mvPosition|gl_Position)\b(?:\s*\.\w+)?\s*[-+*/]?=(?!=)/;
const PATCH_NOT_IN_SOURCE =
  /\$\{|["'`]\s*\+\s*[A-Za-z_$]|\.replace(?:All)?\(\s*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`[^`]*`)\s*,\s*(?![\s"'`])|vertexShader\s*=\s*(?![\w$.]*\.replace)[A-Za-z_$][\w$.]*\s*\(/;

const movesVertices = (material: Drawn) => {
  if (material.isShaderMaterial || material.displacementMap) return true;
  if (material.onBeforeCompile === THREE.Material.prototype.onBeforeCompile) return false;
  const source = String(material.onBeforeCompile);
  if (WRITES_POSITION.test(source)) return true;
  if (/vertexShader/.test(source)) return PATCH_NOT_IN_SOURCE.test(source);
  return !/fragmentShader|uniforms/.test(source);
};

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
  const unnamed = `an unnamed mesh at (${at.toArray().map((v) => v.toFixed(2)).join(", ")})`;
  labels?.set(mesh, unnamed);
  return unnamed;
};

const instanceBoxes = (
  mesh: THREE.InstancedMesh,
  bounds: THREE.Box3,
  cache: WeakMap<THREE.InstancedMesh, InstanceBoxes>,
) => {
  const { version, array, count } = mesh.instanceMatrix;
  const held = cache.get(mesh);
  if (held?.version === version && held.bounds === bounds) return held.minMax;
  const mid = bounds.getCenter(new THREE.Vector3()).toArray();
  const half = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5).toArray();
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
  cache.set(mesh, { version, bounds, minMax });
  return minMax;
};

export function lensFaults(
  scene: THREE.Object3D,
  camera: THREE.Camera & { near: number },
  from?: THREE.Vector3,
  {
    bvhs = new WeakMap(),
    versions = new WeakMap(),
    rows = new WeakMap(),
    labels,
    worlds = new Map(),
    shaders = new WeakMap(),
    unjudged = new Map(),
  }: LensOptions = {},
): LensFault[] {
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const { box: near, ortho } = nearBox(camera);
  const eye = camera.getWorldPosition(new THREE.Vector3());
  const worldNear = near.clone().applyMatrix4(camera.matrixWorld);
  const before = new Map(worlds);
  worlds.clear();

  const carried = (world: THREE.Matrix4, was?: THREE.Matrix4) => {
    if (!from) return null;
    const start = from.clone();
    if (was && !was.equals(world) && was.determinant() !== 0)
      start.applyMatrix4(was.clone().invert()).applyMatrix4(world);
    return start.distanceTo(eye) > 1e-6 ? start : null;
  };
  const reachOf = (start: THREE.Vector3 | null) =>
    start ? worldNear.clone().expandByPoint(start).expandByPoint(eye) : worldNear;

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
    const cutOut = [mesh.material].flat().every((m) => m.alphaTest > 0);
    const name = labelOf(mesh, labels) + (cutOut ? " (cut-out, counted as solid)" : "");
    found.set(`${kind} ${name}`, { kind, name });
  };
  const skip = (why: Unjudged, mesh: THREE.Mesh) => {
    let meshes = unjudged.get(why);
    if (!meshes) unjudged.set(why, (meshes = new Map()));
    if (!meshes.has(mesh)) meshes.set(mesh, labelOf(mesh, labels));
  };
  const pathIn = (inverse: THREE.Matrix4, start: THREE.Vector3) => {
    const origin = start.clone().applyMatrix4(inverse);
    const step = eye.clone().applyMatrix4(inverse).sub(origin);
    return { ray: new THREE.Ray(origin, step.clone().normalize()), length: step.length() };
  };

  type Exits = ({ distance: number; back: boolean } | undefined)[];
  const enclosed = (exits: Exits) => SIX_WAYS.every((_, way) => exits[way]?.back);
  const posed = (
    mesh: THREE.Mesh,
    vertexAt: VertexAt,
    world: THREE.Matrix4,
    side: THREE.Side,
    cuts: Cuts,
    start: THREE.Vector3 | null,
    exits: Exits | null,
    skull?: THREE.Vector3,
  ) => {
    if (world.determinant() === 0) return;
    const { index, attributes } = mesh.geometry;
    const points = Array.from({ length: attributes.position!.count }, (_, i) => vertexAt(i, new THREE.Vector3()));
    const { start: drawFrom, count: drawCount } = mesh.geometry.drawRange;
    toCamera.multiplyMatrices(camera.matrixWorldInverse, world);
    const flip = Math.sign(world.determinant());
    const inverse = world.clone().invert();
    const path = start ? pathIn(inverse, start) : null;
    const local = eye.clone().applyMatrix4(inverse);
    const out = exits ? SIX_WAYS.map((way) => new THREE.Ray(local, way)) : [];
    const tri = new THREE.Triangle();
    const hit = new THREE.Vector3();
    const facing = new THREE.Vector3();
    let touched = false;
    let crossed = false;
    for (let i = drawFrom, n = Math.min(index?.count ?? points.length, drawFrom + drawCount); i < n; i += 3) {
      tri.set(
        points[index ? index.getX(i) : i]!,
        points[index ? index.getX(i + 1) : i + 1]!,
        points[index ? index.getX(i + 2) : i + 2]!,
      );
      const own = skull && [tri.a, tri.b, tri.c].every((p) => hit.copy(p).applyMatrix4(world).distanceTo(skull) < OWN_HEAD_METRES);
      if (own) continue;
      touched ||= touches(tri, side, flip, cuts);
      if (path && !crossed && path.ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) {
        crossed = hit.distanceTo(path.ray.origin) <= path.length && solid(hit.applyMatrix4(world), cuts);
      }
      out.forEach((ray, way) => {
        if (!ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) return;
        const distance = hit.distanceTo(local);
        if (distance >= (exits![way]?.distance ?? Infinity)) return;
        if (!solid(hit.applyMatrix4(world), cuts)) return;
        exits![way] = { distance, back: tri.getNormal(facing).dot(ray.direction) > 0 };
      });
    }
    if (touched) add("near", mesh);
    if (crossed) add("crossed", mesh);
  };

  const looksOutOf = (head: THREE.Bone, eyes: THREE.Vector3[]) => {
    const was = before.get(head);
    worlds.set(head, head.matrixWorld.clone());
    const between = eyes.reduce((sum, at) => sum.addScaledVector(at, 1 / eyes.length), new THREE.Vector3());
    const atEyes = eyes.length > 0 && between.distanceTo(eye) < EYE_REACH;
    if (!from || !was || !was.determinant()) return atEyes;
    const ridden = from.clone().applyMatrix4(was.clone().invert()).applyMatrix4(head.matrixWorld);
    const drift = ridden.distanceTo(eye);
    return (ridden.distanceTo(from) > 0.001 && drift < ridden.distanceTo(from) / 2) || (atEyes && drift < 0.015);
  };

  interface Person {
    mesh: THREE.Mesh;
    bones: THREE.Box3;
    skull?: THREE.Vector3;
    exits: Exits;
  }
  const people = new Map<THREE.Bone, Person>();
  const personOf = (mesh: THREE.SkinnedMesh) => {
    const root = mesh.skeleton.bones[0]!;
    let person = people.get(root);
    if (person) return person;
    const at = new THREE.Vector3();
    const bones = new THREE.Box3();
    const eyes: THREE.Vector3[] = [];
    let head: THREE.Bone | undefined;
    for (const bone of mesh.skeleton.bones) {
      bones.expandByPoint(at.setFromMatrixPosition(bone.matrixWorld));
      if (/(left|right|[_ ][lr])eye$/i.test(bone.name)) eyes.push(at.clone());
      else if (/head/i.test(bone.name) && at.distanceTo(eye) < OWN_HEAD_METRES) head ??= bone;
    }
    const skull = head && looksOutOf(head, eyes) ? new THREE.Vector3().setFromMatrixPosition(head.matrixWorld) : undefined;
    person = { mesh, bones: bones.expandByScalar(SKIN_REACH), skull, exits: [] };
    people.set(root, person);
    return person;
  };
  const skinned = (mesh: THREE.SkinnedMesh, side: THREE.Side, cuts: Cuts, start: THREE.Vector3 | null) => {
    const person = personOf(mesh);
    if (!person.bones.intersectsBox(reachOf(start))) return;
    posed(
      mesh,
      (i, target) => mesh.getVertexPosition(i, target),
      mesh.matrixWorld,
      side,
      cuts,
      person.skull ? null : start,
      !person.skull && person.bones.containsPoint(eye) ? person.exits : null,
      person.skull,
    );
  };

  const whole = new THREE.Box3();
  const rigid = (
    mesh: THREE.Mesh,
    side: THREE.Side,
    world: THREE.Matrix4,
    cuts: Cuts,
    start: THREE.Vector3 | null,
  ) => {
    const geometry = mesh.geometry;
    if (world.determinant() === 0) return;
    if (!whole.copy(geometry.boundingBox!).applyMatrix4(world).intersectsBox(reachOf(start))) return;
    const touchesNear = whole.intersectsBox(worldNear);
    const size = geometry.index?.count ?? geometry.attributes.position!.count;
    let tree = bvhs.get(geometry);
    if (tree?.size !== size) {
      tree = { size, bvh: new MeshBVH(geometry, { indirect: true, range: { start: 0, count: size } }) };
      bvhs.set(geometry, tree);
    } else if (tree.stale) tree.bvh.refit();
    tree.stale = false;
    const { bvh } = tree;
    const { start: drawFrom, count: drawCount } = geometry.drawRange;
    const inRange = (face: number) => face * 3 >= drawFrom && face * 3 < drawFrom + drawCount;
    if (touchesNear) {
      toCamera.multiplyMatrices(camera.matrixWorldInverse, world);
      const flip = Math.sign(world.determinant());
      const bounds = new THREE.Box3();
      if (
        bvh.shapecast({
          intersectsBounds: (box) => bounds.copy(box).applyMatrix4(toCamera).intersectsBox(near),
          intersectsTriangle: (tri, face) => inRange(face) && touches(tri, side, flip, cuts),
        })
      )
        add("near", mesh);
    }
    const inverse = world.clone().invert();
    const local = eye.clone().applyMatrix4(inverse);
    const drawnAt = (hit: THREE.Intersection) =>
      inRange(hit.faceIndex!) && solid(hit.point.clone().applyMatrix4(world), cuts);
    const seesItsBack = (way: THREE.Vector3) => {
      const hits = bvh.raycast(new THREE.Ray(local, way), THREE.DoubleSide).filter(drawnAt);
      const first = hits.sort((a, b) => a.distance - b.distance)[0];
      return !!first && first.face!.normal.dot(way) > 0;
    };
    if (side !== THREE.BackSide && geometry.boundingBox!.containsPoint(local) && SIX_WAYS.every(seesItsBack)) {
      if (side === THREE.FrontSide) add("inside", mesh);
      else skip("inside two-sided", mesh);
    }
    if (!start) return;
    const path = pathIn(inverse, start);
    if (bvh.raycast(path.ray, THREE.DoubleSide, 0, path.length).some(drawnAt)) add("crossed", mesh);
  };

  const reachHere = new THREE.Box3();
  const instanceBox = new THREE.Box3();
  const instance = new THREE.Matrix4();
  const instanced = (
    mesh: Any,
    bounds: THREE.Box3,
    start: THREE.Vector3 | null,
    judge: (i: number, world: THREE.Matrix4) => void,
  ) => {
    reachHere.copy(reachOf(start)).applyMatrix4(instance.copy(mesh.matrixWorld).invert());
    const at = (i: number) => {
      (mesh as unknown as THREE.InstancedMesh).getMatrixAt(i, instance);
      judge(i, instance.premultiply(mesh.matrixWorld));
    };
    if (mesh.isInstancedMesh2) {
      const scattered = mesh as unknown as Scattered;
      for (let i = 0; i < scattered.capacity; i++) {
        if (!scattered.getActiveAndVisibilityAt(i)) continue;
        scattered.getMatrixAt(i, instance);
        if (instanceBox.copy(bounds).applyMatrix4(instance).intersectsBox(reachHere)) at(i);
      }
      return;
    }
    const each = instanceBoxes(mesh as unknown as THREE.InstancedMesh, bounds, rows);
    const { min, max } = reachHere;
    for (let i = 0; i < (mesh as unknown as THREE.InstancedMesh).count; i++) {
      const o = i * 6;
      if (each[o]! > max.x || each[o + 3]! < min.x) continue;
      if (each[o + 1]! > max.y || each[o + 4]! < min.y) continue;
      if (each[o + 2]! > max.z || each[o + 5]! < min.z) continue;
      at(i);
    }
  };

  const movedInShader = (material: Drawn) => {
    let moved = shaders.get(material);
    if (moved === undefined) shaders.set(material, (moved = movesVertices(material)));
    return moved;
  };

  scene.traverseVisible((o) => {
    const mesh = o as Any;
    if (!mesh.isMesh || (mesh.parent as Any | null)?.LODinfo?.objects.includes(mesh)) return;
    if (!mesh.layers.test(camera.layers) || mesh.userData.skipClearance) return;
    for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (p === camera) return;
    const walls = ([mesh.material].flat() as Drawn[]).filter(isWall);
    if (!walls.length) return;
    if (mesh.isBatchedMesh) return skip("BatchedMesh", mesh);
    const was = before.get(mesh);
    const start = carried(mesh.matrixWorld, was);
    worlds.set(mesh, (was ?? new THREE.Matrix4()).copy(mesh.matrixWorld));
    const side = sideOf(walls);
    const cuts = cutsOf(walls[0]!);

    const crowd = mesh as unknown as Crowd;
    if (crowd.getInstanceVertexPosition) {
      const bounds = crowd.poseBounds!;
      return instanced(mesh, bounds, start, (i, world) => {
        const exits: Exits = [];
        const around = instanceBox.copy(bounds).applyMatrix4(world).containsPoint(eye);
        posed(
          mesh,
          (vertex, target) => crowd.getInstanceVertexPosition!(i, vertex, target),
          world,
          side,
          cuts,
          start,
          around ? exits : null,
        );
        if (enclosed(exits)) add("inside", mesh);
      });
    }

    const geometry = mesh.geometry;
    const position = geometry.attributes.position as
      (THREE.BufferAttribute & { data?: THREE.InterleavedBuffer }) | undefined;
    const data = position && (position.data ?? position);
    const shape = [data, data?.version, geometry.index, geometry.index?.version];
    if (data && !versions.get(geometry)?.every((part, i) => part === shape[i])) {
      versions.set(geometry, shape);
      const tree = bvhs.get(geometry);
      if (tree) tree.stale = true;
      geometry.boundingBox = null;
      geometry.computeBoundingBox();
    }
    const placedByShader = !position || (position.count > 1 && geometry.boundingBox!.min.equals(geometry.boundingBox!.max));
    const morphed =
      !mesh.isSkinnedMesh &&
      !!geometry.morphAttributes.position &&
      !!mesh.morphTargetInfluences?.some((weight) => weight !== 0);
    const instancedBones = !!mesh.isInstancedMesh2 && !!mesh.skeleton;
    if (placedByShader || morphed || instancedBones || walls.some(movedInShader)) skip("moved in a shader", mesh);
    if (placedByShader) return;

    if (mesh.isInstancedMesh)
      return instanced(mesh, geometry.boundingBox!, start, (_, world) => rigid(mesh, side, world, cuts, start));
    if (mesh.isSkinnedMesh) return skinned(mesh as unknown as THREE.SkinnedMesh, side, cuts, start);
    rigid(mesh, side, mesh.matrixWorld, cuts, start);
  });
  for (const person of people.values()) if (enclosed(person.exits)) add("inside", person.mesh);
  return [...found.values()];
}
