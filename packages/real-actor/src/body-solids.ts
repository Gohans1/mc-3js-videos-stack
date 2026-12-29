import * as THREE from "three";

export type Obstacle = ((p: THREE.Vector3) => number) & {
  exit?: (p: THREE.Vector3, from: THREE.Vector3, radius: number) => THREE.Vector3;
  snapshot?: () => Obstacle;
  flesh?: number;
};

const UP = new THREE.Vector3(0, 1, 0);
const RAMP = 1.2;
const PER_DEPTH = 3;
const PARTS = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"] as const;

function skinnedMeshes(person: THREE.Object3D) {
  const out: THREE.SkinnedMesh[] = [];
  person.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) out.push(o);
  });
  return out;
}

export function bindFrame(person: THREE.Object3D, prefix = "mixamorig") {
  const bound = new Map<THREE.Object3D, THREE.Matrix4>();
  const spaces = new Map<THREE.SkinnedMesh, THREE.Matrix4>();
  const meshes = skinnedMeshes(person).sort((a, b) => b.skeleton.bones.length - a.skeleton.bones.length);
  for (const mesh of meshes) {
    const { bones, boneInverses } = mesh.skeleton;
    const shared = bones.findIndex((b) => bound.has(b));
    const space =
      shared < 0 ? new THREE.Matrix4() : bound.get(bones[shared]!)!.clone().multiply(boneInverses[shared]!);
    spaces.set(mesh, space);
    bones.forEach((b, i) => {
      if (!bound.has(b)) bound.set(b, space.clone().multiply(boneInverses[i]!.clone().invert()));
    });
  }
  const find = (name: string) =>
    person.getObjectByName(`${prefix}${name}`) ?? person.getObjectByName(name);
  person.updateMatrixWorld(true);
  const matrix = (bone: THREE.Object3D) => bound.get(bone) ?? bone.matrixWorld;
  const spare = new THREE.Vector3();
  const position = (bone: THREE.Object3D) => new THREE.Vector3().setFromMatrixPosition(matrix(bone));
  const turn = (bone: THREE.Object3D) => {
    const q = new THREE.Quaternion();
    matrix(bone).decompose(spare, q, new THREE.Vector3());
    return q;
  };
  const between = (a: string, b: string, fallback: THREE.Vector3) => {
    const [from, to] = [find(a), find(b)];
    return from && to ? position(to).sub(position(from)).normalize() : fallback;
  };
  const left = between("RightArm", "LeftArm", new THREE.Vector3(1, 0, 0));
  const up = between("Hips", "Neck", new THREE.Vector3(0, 1, 0)).projectOnPlane(left).normalize();
  const forward = new THREE.Vector3().crossVectors(left, up);
  const vertex = (mesh: THREE.SkinnedMesh, i: number) =>
    new THREE.Vector3()
      .fromBufferAttribute(mesh.geometry.attributes.position!, i)
      .applyMatrix4(mesh.bindMatrix)
      .applyMatrix4(spaces.get(mesh)!);
  return { find, position, turn, matrix, vertex, left, up, forward };
}

function carried(
  frame: ReturnType<typeof bindFrame>,
  person: THREE.Object3D,
  part: (bone: THREE.Object3D) => string | undefined,
) {
  const out = new Map<string, { bone: THREE.Object3D; into: THREE.Matrix4; points: THREE.Vector3[] }>();
  for (const mesh of skinnedMeshes(person)) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!position || !skinIndex || !skinWeight) continue;
    const { bones } = mesh.skeleton;
    const owner = bones.map((b) => part(b));
    const step = Math.max(1, Math.floor(position.count / 4000));
    for (let i = 0; i < position.count; i += step) {
      let best = 0;
      for (let k = 1; k < 4; k++)
        if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, best)) best = k;
      const name = owner[skinIndex.getComponent(i, best)];
      if (!name) continue;
      let group = out.get(name);
      if (!group) {
        const bone = frame.find(name) ?? bones[skinIndex.getComponent(i, best)]!;
        group = { bone, into: frame.matrix(bone).clone().invert(), points: [] };
        out.set(name, group);
      }
      group.points.push(frame.vertex(mesh, i).applyMatrix4(group.into));
    }
  }
  return out;
}

const spread = (values: number[], low = 0.02, high = 0.98) => {
  values.sort((a, b) => a - b);
  const at = (q: number) => values[Math.round(q * (values.length - 1))]!;
  return [at(low), at(high)] as const;
};

export function limbRadius(person: THREE.Object3D, name: string, end: string, prefix = "mixamorig") {
  const frame = bindFrame(person, prefix);
  const [bone, tip] = [frame.find(name), frame.find(end)];
  const group = bone && carried(frame, person, (b) => (b === bone ? name : undefined)).get(name);
  if (!bone || !tip || !group) return 0.04 * person.getWorldScale(new THREE.Vector3()).x;
  const axis = tip.position.clone().normalize();
  const out = group.points.map((p) => p.clone().projectOnPlane(axis).length());
  return spread(out, 0.5, 0.8)[1] * bone.getWorldScale(new THREE.Vector3()).x;
}

export type BodySolid = Obstacle & {
  trunk?: () => { middle: THREE.Vector3; side: number; deep: number }[];
  head?: () => {
    middle: THREE.Vector3;
    left: THREE.Vector3;
    up: THREE.Vector3;
    forward: THREE.Vector3;
    half: [number, number, number];
  };
};

export function bodySolid(person: THREE.Object3D, prefix = "mixamorig", other = false): BodySolid {
  const frame = bindFrame(person, prefix);
  const plain = (bone: THREE.Object3D) =>
    bone.name.startsWith(prefix) ? bone.name.slice(prefix.length) : bone.name;
  const part = (bone: THREE.Object3D) => {
    for (let o: THREE.Object3D | null = bone; o && o !== person; o = o.parent) {
      const name = plain(o);
      if (/Arm$|Hand|UpLeg$/.test(name)) return undefined;
      if (name.endsWith("Shoulder")) return "Spine2";
      if ((PARTS as readonly string[]).includes(name)) return name;
    }
    return undefined;
  };
  const shapes = [...carried(frame, person, part)].flatMap(([name, { bone, into, points }]) => {
    if (points.length < 8) return [];
    const toLocal = new THREE.Matrix3().setFromMatrix4(into);
    const axes = [frame.left, frame.up, frame.forward].map((a) => a.clone().applyMatrix3(toLocal).normalize());
    const boxed = axes.map((axis) => spread(points.map((p) => p.dot(axis))));
    const mid = boxed.map(([a, b]) => (a + b) / 2);
    const half = boxed.map(([a, b]) => Math.max((b - a) / 2, 1e-6));
    if (name === "Head") {
      const deep = Math.min(half[2]!, 1.3 * half[0]!);
      mid[2]! += half[2]! - deep;
      half[2] = deep;
    }
    return [{ bone, axes, mid, half, round: name === "Head" }];
  });

  const local = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const poses = shapes.map(() => ({ inverse: new THREE.Matrix4(), size: 1 }));
  const refresh = () =>
    shapes.forEach((shape, i) => {
      shape.bone.updateWorldMatrix(true, false);
      poses[i]!.inverse.copy(shape.bone.matrixWorld).invert();
      poses[i]!.size = shape.bone.getWorldScale(scale).x;
    });
  const distance = (i: number, p: THREE.Vector3) => {
    const { axes, mid, half, round } = shapes[i]!;
    local.copy(p).applyMatrix4(poses[i]!.inverse);
    const x = local.dot(axes[0]!) - mid[0]!;
    const y = local.dot(axes[1]!) - mid[1]!;
    const z = local.dot(axes[2]!) - mid[2]!;
    const a = half[0]!;
    const b = half[1]!;
    const c = half[2]!;
    const reach = round ? Math.sqrt(x * x + y * y + z * z) : Math.sqrt(x * x + z * z);
    const flat = (x / a) ** 2 + (z / c) ** 2;
    const out = Math.sqrt(round ? flat + (y / b) ** 2 : flat);
    const around = (out > 1e-6 ? reach - reach / out : -Math.min(a, c)) * poses[i]!.size;
    if (round) return around;
    const past = (Math.abs(y) - b) * poses[i]!.size;
    return around > 0 && past > 0 ? Math.sqrt(around * around + past * past) : Math.max(around, past);
  };
  const size = () => person.getWorldScale(scale).x;

  const all = new Float64Array(shapes.length);
  const measure = (p: THREE.Vector3, k: number) => {
    let least = Infinity;
    for (let i = 0; i < shapes.length; i++) {
      const d = distance(i, p);
      all[i] = d;
      if (d < least) least = d;
    }
    if (least === Infinity) return least;
    let sum = 0;
    for (let i = 0; i < shapes.length; i++) sum += Math.exp((least - all[i]!) / k);
    return least - k * Math.log(sum) * 0.5;
  };

  const solid: BodySolid = (p) => {
    refresh();
    return measure(p, 0.02 * size());
  };
  const spot = (name: string, fallback: THREE.Vector3) =>
    frame.find(name)?.getWorldPosition(new THREE.Vector3()) ?? fallback;
  solid.snapshot = () => {
    refresh();
    const s = size();
    const k = 0.02 * s;
    const low = spot("Hips", person.getWorldPosition(new THREE.Vector3()));
    const axis = spot("Neck", low.clone().add(UP)).sub(low).normalize();
    const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(person.getWorldQuaternion(new THREE.Quaternion()));
    const held: Obstacle = (p) => measure(p, k);
    held.flesh = (other ? 0.06 : 0.13) * s;
    held.exit = (p, from, radius) => {
      const way = p.clone().sub(low);
      way.addScaledVector(axis, -way.dot(axis));
      const deep = radius - measure(p, k);
      if (deep <= 0) return way.set(0, 0, 0);
      const near = 1 - THREE.MathUtils.smoothstep(way.length(), 0, 0.05 * s);
      const mine = from.clone().sub(low);
      mine.addScaledVector(axis, -mine.dot(axis)).normalize();
      if (!other) way.addScaledVector(forward, 0.005 * s);
      way.normalize().addScaledVector(mine, other ? 2 : near);
      way.normalize();
      const q = new THREE.Vector3();
      let inside = 0;
      let out = s;
      for (let i = 0; i < 14; i++) {
        const middle = (inside + out) / 2;
        if (measure(q.copy(p).addScaledVector(way, middle), k) < radius) inside = middle;
        else out = middle;
      }
      return way.multiplyScalar(Math.min(out, PER_DEPTH * deep));
    };
    return held;
  };
  const middleOf = (shape: (typeof shapes)[number]) => {
    shape.bone.updateWorldMatrix(true, false);
    return shape.axes
      .reduce((sum, axis, i) => sum.addScaledVector(axis, shape.mid[i]!), new THREE.Vector3())
      .applyMatrix4(shape.bone.matrixWorld);
  };
  solid.trunk = () =>
    shapes
      .filter((shape) => !shape.round)
      .map((shape) => {
        const middle = middleOf(shape);
        const size = shape.bone.getWorldScale(new THREE.Vector3()).x;
        return { middle, side: shape.half[0]! * size, deep: shape.half[2]! * size };
      });
  const skull = shapes.find((shape) => shape.round);
  if (skull)
    solid.head = () => {
      const middle = middleOf(skull);
      const size = skull.bone.getWorldScale(new THREE.Vector3()).x;
      const [left, up, forward] = skull.axes.map((axis) =>
        axis.clone().transformDirection(skull.bone.matrixWorld),
      ) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      return {
        middle,
        left,
        up,
        forward,
        half: skull.half.map((h) => h * size) as [number, number, number],
      };
    };
  return solid;
}

function sweptOut(p: THREE.Vector3, way: THREE.Vector3, half: THREE.Vector3) {
  const low = half.clone().negate();
  const q = p.clone().addScaledVector(way, 1).clamp(low, half);
  const across = new THREE.Vector3();
  const off = () => {
    across.copy(q).sub(p);
    const along = across.dot(way);
    across.addScaledVector(way, -along);
    return along;
  };
  for (let i = 0, step = 0.2; i < 40; i++, step *= 0.9) {
    off();
    const lean = RAMP / Math.sqrt(across.lengthSq() + 1e-6);
    q.addScaledVector(way, step).addScaledVector(across, -lean * step).clamp(low, half);
  }
  return Math.max(off() - RAMP * across.length(), 0);
}

export function boxSolid(object: THREE.Object3D): Obstacle {
  object.updateWorldMatrix(true, true);
  const inverse = object.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  object.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.geometry.computeBoundingBox();
    box.union(o.geometry.boundingBox!.clone().applyMatrix4(o.matrixWorld.clone().premultiply(inverse)));
  });
  if (box.isEmpty()) throw new Error(`boxSolid: ${object.name || "object"} has no mesh`);
  const mid = box.getCenter(new THREE.Vector3());
  const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);

  const held = () => {
    object.updateWorldMatrix(true, false);
    const scale = object.getWorldScale(new THREE.Vector3());
    const turn = object.getWorldQuaternion(new THREE.Quaternion());
    const into = object.matrixWorld.clone().invert();
    const metres = (p: THREE.Vector3) => p.clone().applyMatrix4(into).sub(mid).multiply(scale);
    const reach = new THREE.Vector3(half.x * Math.abs(scale.x), half.y * Math.abs(scale.y), half.z * Math.abs(scale.z));
    const solid: Obstacle = (p) => {
      const local = metres(p).toArray();
      const past = reach.toArray().map((h, i) => Math.abs(local[i]!) - h);
      const outside = Math.hypot(...past.map((d) => Math.max(d, 0)));
      return outside + Math.min(Math.max(...past), 0);
    };
    solid.exit = (p, from, radius) => {
      const eye = metres(from).toArray();
      const way = new THREE.Vector3(
        ...(reach.toArray().map((h, i) => Math.sign(eye[i]!) * Math.max(Math.abs(eye[i]!) - h, 0) ** 2) as [
          number,
          number,
          number,
        ]),
      );
      if (way.lengthSq() < 1e-12) way.copy(UP).applyQuaternion(turn.clone().invert());
      way.normalize();
      const far = sweptOut(metres(p), way, reach.clone().addScalar(radius));
      return way.applyQuaternion(turn).multiplyScalar(far);
    };
    return solid;
  };

  const solid: Obstacle = (p) => held()(p);
  solid.snapshot = held;
  return solid;
}

export function wallSolid(point: THREE.Vector3, normal: THREE.Vector3): Obstacle {
  const n = normal.clone().normalize();
  const offset = point.dot(n);
  const solid: Obstacle = (p) => p.dot(n) - offset;
  solid.exit = (p, _from, radius) => n.clone().multiplyScalar(Math.max(radius - solid(p), 0));
  return solid;
}

export function obstacle(thing: Obstacle | THREE.Object3D, prefix = "mixamorig"): Obstacle {
  if (typeof thing === "function") return thing;
  const person = thing.getObjectByName(`${prefix}Hips`) ?? thing.getObjectByName("Hips");
  return person ? bodySolid(thing, prefix, true) : boxSolid(thing);
}
