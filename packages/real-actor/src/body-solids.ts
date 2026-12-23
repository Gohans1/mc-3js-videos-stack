import * as THREE from "three";

export type Obstacle = ((p: THREE.Vector3) => number) & {
  away?: (p: THREE.Vector3, side: 1 | -1) => THREE.Vector3;
  shift?: (p: THREE.Vector3, from: THREE.Vector3, radius: number) => THREE.Vector3;
  snapshot?: () => Obstacle;
};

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

export function bodySolid(person: THREE.Object3D, prefix = "mixamorig"): BodySolid {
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
  const coords = (i: number, p: THREE.Vector3) => {
    const shape = shapes[i]!;
    local.copy(p).applyMatrix4(poses[i]!.inverse);
    return shape.axes.map((axis, k) => local.dot(axis) - shape.mid[k]!) as [number, number, number];
  };
  const distance = (i: number, p: THREE.Vector3) => {
    const shape = shapes[i]!;
    const [x, y, z] = coords(i, p);
    const [a, b, c] = shape.half as [number, number, number];
    const reach = shape.round ? Math.hypot(x, y, z) : Math.hypot(x, z);
    const out = shape.round ? Math.hypot(x / a, y / b, z / c) : Math.hypot(x / a, z / c);
    const around = (out > 1e-6 ? reach - reach / out : -Math.min(a, c)) * poses[i]!.size;
    if (shape.round) return around;
    const past = (Math.abs(y) - b) * poses[i]!.size;
    return around > 0 && past > 0 ? Math.hypot(around, past) : Math.max(around, past);
  };
  const blend = () => 0.02 * person.getWorldScale(scale).x;

  const measure = (p: THREE.Vector3) => {
    if (!shapes.length) return Infinity;
    const all = shapes.map((_, i) => distance(i, p));
    const least = Math.min(...all);
    const k = blend();
    return least - k * Math.log(all.reduce((sum, d) => sum + Math.exp((least - d) / k), 0)) * 0.5;
  };
  const away = (p: THREE.Vector3, side: 1 | -1) => {
    const out = new THREE.Vector3();
    const all = shapes.map((_, i) => distance(i, p));
    const least = Math.min(...all);
    const k = blend();
    shapes.forEach((shape, i) => {
      const weight = Math.exp((least - all[i]!) / k);
      if (weight < 1e-4) return;
      const [x, y, z] = coords(i, p);
      const [a, b, c] = shape.half as [number, number, number];
      const deep = 1 - THREE.MathUtils.smoothstep(Math.hypot(x / a, shape.round ? y / b : 0, z / c), 0.4, 0.9);
      const front = shape.round
        ? 0
        : (1 - THREE.MathUtils.smoothstep((side * x) / a, 0.5, 1)) * (1 - THREE.MathUtils.smoothstep(-z / c, 0.5, 0.9));
      const way = shape.axes[0]!
        .clone()
        .multiplyScalar(
          ((x + side * 0.5 * a * deep) / (a * a)) *
            (shape.round ? 1 : 1 - 0.7 * THREE.MathUtils.smoothstep(z / c, -0.5, 0.3)),
        )
        .addScaledVector(shape.axes[1]!, shape.round ? y / (b * b) : 0)
        .addScaledVector(shape.axes[2]!, (z + 0.6 * c * front) / (c * c))
        .transformDirection(shape.bone.matrixWorld);
      out.addScaledVector(way, weight);
    });
    return out.normalize();
  };

  const solid: BodySolid = (p) => {
    refresh();
    return measure(p);
  };
  solid.away = (p, side) => {
    refresh();
    return away(p, side);
  };
  solid.snapshot = () => {
    refresh();
    const held: Obstacle = (p) => measure(p);
    held.away = away;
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
  const scale = new THREE.Vector3();
  const to = new THREE.Matrix4();
  const metres = (p: THREE.Vector3) => {
    object.updateWorldMatrix(true, false);
    object.getWorldScale(scale);
    return p.clone().applyMatrix4(to.copy(object.matrixWorld).invert()).sub(mid).multiply(scale);
  };
  const reach = () => [half.x * Math.abs(scale.x), half.y * Math.abs(scale.y), half.z * Math.abs(scale.z)];

  const solid: Obstacle = (p) => {
    const local = metres(p).toArray();
    const past = reach().map((h, i) => Math.abs(local[i]!) - h);
    const outside = Math.hypot(...past.map((d) => Math.max(d, 0)));
    return outside + Math.min(Math.max(...past), 0);
  };
  solid.shift = (p, from, radius) => {
    const target = metres(p).toArray();
    const eye = metres(from).toArray();
    const size = reach();
    const grown = size.map((h) => h + radius);
    const way = eye.map((e, i) => Math.sign(e) * Math.max(Math.abs(e) - size[i]!, 0) ** 2);
    let length = Math.hypot(...way);
    if (length === 0) {
      const face = grown.map((h, i) => h - Math.abs(target[i]!));
      const near = face.indexOf(Math.min(...face));
      way[near] = Math.sign(target[near]!) || 1;
      length = 1;
    }
    for (let i = 0; i < 3; i++) {
      way[i] = way[i]! / length;
      if (Math.abs(way[i]!) > 0.5) eye[i] = Math.sign(way[i]!) * Math.max(Math.abs(eye[i]!), grown[i]! + 1e-3);
    }
    const blocked = (slid: number) => {
      let enter = 0;
      let leave = 1;
      for (let i = 0; i < 3; i++) {
        const span = target[i]! + way[i]! * slid - eye[i]!;
        if (Math.abs(span) < 1e-9) {
          if (Math.abs(eye[i]!) >= grown[i]!) return false;
          continue;
        }
        const [a, b] = [(-grown[i]! - eye[i]!) / span, (grown[i]! - eye[i]!) / span];
        enter = Math.max(enter, Math.min(a, b));
        leave = Math.min(leave, Math.max(a, b));
      }
      return enter < leave;
    };
    if (!blocked(0)) return new THREE.Vector3();
    let low = 0;
    let high = Math.hypot(...target.map((t, i) => t - eye[i]!)) + 2 * Math.hypot(...grown);
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      if (blocked(middle)) low = middle;
      else high = middle;
    }
    return new THREE.Vector3(way[0], way[1], way[2])
      .multiplyScalar(high)
      .applyQuaternion(object.getWorldQuaternion(new THREE.Quaternion()));
  };
  return solid;
}

export function wallSolid(point: THREE.Vector3, normal: THREE.Vector3): Obstacle {
  const n = normal.clone().normalize();
  const offset = point.dot(n);
  const solid: Obstacle = (p) => p.dot(n) - offset;
  solid.shift = (p, _from, radius) => n.clone().multiplyScalar(Math.max(radius - solid(p), 0));
  return solid;
}

export function obstacle(thing: Obstacle | THREE.Object3D, prefix = "mixamorig"): Obstacle {
  if (typeof thing === "function") return thing;
  const person = thing.getObjectByName(`${prefix}Hips`) ?? thing.getObjectByName("Hips");
  if (!person) return boxSolid(thing);
  const solid = bodySolid(thing, prefix);
  const snapshot = solid.snapshot!;
  delete solid.away;
  solid.snapshot = () => {
    const held = snapshot();
    delete held.away;
    return held;
  };
  return solid;
}
