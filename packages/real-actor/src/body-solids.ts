import * as THREE from "three";

export type Obstacle = ((p: THREE.Vector3) => number) & {
  away?: (p: THREE.Vector3, side: 1 | -1) => THREE.Vector3;
};

const PARTS = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"] as const;

interface Skinned {
  bone: THREE.Object3D;
  inverse: THREE.Matrix4;
}

function skinnedMeshes(person: THREE.Object3D) {
  const out: THREE.SkinnedMesh[] = [];
  person.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) out.push(o);
  });
  return out;
}

export function bindFrame(person: THREE.Object3D, prefix = "mixamorig") {
  const bound = new Map<THREE.Object3D, THREE.Matrix4>();
  for (const mesh of skinnedMeshes(person))
    mesh.skeleton.bones.forEach((b, i) => {
      if (!bound.has(b)) bound.set(b, mesh.skeleton.boneInverses[i]!.clone().invert());
    });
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
  return { find, position, turn, matrix, left, up, forward: new THREE.Vector3().crossVectors(left, up) };
}

function carried(
  person: THREE.Object3D,
  part: (bone: THREE.Object3D) => string | undefined,
) {
  const out = new Map<string, { at: Skinned; points: THREE.Vector3[] }>();
  for (const mesh of skinnedMeshes(person)) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!position || !skinIndex || !skinWeight) continue;
    const { bones, boneInverses } = mesh.skeleton;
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
        const j = owner.findIndex((n, b) => n === name && bones[b]!.name.endsWith(name));
        const index = j < 0 ? skinIndex.getComponent(i, best) : j;
        group = { at: { bone: bones[index]!, inverse: boneInverses[index]! }, points: [] };
        out.set(name, group);
      }
      group.points.push(
        new THREE.Vector3()
          .fromBufferAttribute(position, i)
          .applyMatrix4(mesh.bindMatrix)
          .applyMatrix4(group.at.inverse),
      );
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
  const group = bone && carried(person, (b) => (b === bone ? name : undefined)).get(name);
  if (!bone || !tip || !group) return 0.04 * person.getWorldScale(new THREE.Vector3()).x;
  const axis = tip.position.clone().normalize();
  const out = group.points.map((p) => p.clone().projectOnPlane(axis).length());
  return spread(out, 0.5, 0.8)[1] * bone.getWorldScale(new THREE.Vector3()).x;
}

export type BodySolid = Obstacle & {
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
  const shapes = [...carried(person, part)].flatMap(([name, { at, points }]) => {
    if (points.length < 8) return [];
    const toLocal = new THREE.Matrix3().setFromMatrix4(at.inverse);
    const axes = [frame.left, frame.up, frame.forward].map((a) => a.clone().applyMatrix3(toLocal).normalize());
    const boxed = axes.map((axis) => spread(points.map((p) => p.dot(axis))));
    const mid = boxed.map(([a, b]) => (a + b) / 2);
    const half = boxed.map(([a, b]) => Math.max((b - a) / 2, 1e-6));
    if (name === "Head") {
      const deep = Math.min(half[2]!, 1.3 * half[0]!);
      mid[2]! += half[2]! - deep;
      half[2] = deep;
    }
    return [{ bone: at.bone, axes, mid, half, round: name === "Head" }];
  });

  const local = new THREE.Vector3();
  const inverse = new THREE.Matrix4();
  const scale = new THREE.Vector3();
  const coords = (shape: (typeof shapes)[number], p: THREE.Vector3) => {
    shape.bone.updateWorldMatrix(true, false);
    local.copy(p).applyMatrix4(inverse.copy(shape.bone.matrixWorld).invert());
    return shape.axes.map((axis, i) => local.dot(axis) - shape.mid[i]!) as [number, number, number];
  };
  const distance = (shape: (typeof shapes)[number], p: THREE.Vector3) => {
    const [x, y, z] = coords(shape, p);
    const [a, b, c] = shape.half as [number, number, number];
    const size = shape.bone.getWorldScale(scale).x;
    const reach = shape.round ? Math.hypot(x, y, z) : Math.hypot(x, z);
    const out = shape.round ? Math.hypot(x / a, y / b, z / c) : Math.hypot(x / a, z / c);
    const around = (out > 1e-6 ? reach - reach / out : -Math.min(a, c)) * size;
    if (shape.round) return around;
    const past = (Math.abs(y) - b) * size;
    return around > 0 && past > 0 ? Math.hypot(around, past) : Math.max(around, past);
  };
  const blend = () => 0.02 * person.getWorldScale(scale).x;

  const solid: BodySolid = (p) => {
    if (!shapes.length) return Infinity;
    const all = shapes.map((shape) => distance(shape, p));
    const least = Math.min(...all);
    const k = blend();
    return least - k * Math.log(all.reduce((sum, d) => sum + Math.exp((least - d) / k), 0)) * 0.5;
  };
  solid.away = (p, side) => {
    const out = new THREE.Vector3();
    const all = shapes.map((shape) => distance(shape, p));
    const least = Math.min(...all);
    const k = blend();
    shapes.forEach((shape, i) => {
      const weight = Math.exp((least - all[i]!) / k);
      if (weight < 1e-4) return;
      const [x, y, z] = coords(shape, p);
      const [a, b, c] = shape.half as [number, number, number];
      const deep = 1 - THREE.MathUtils.smoothstep(Math.hypot(x / a, shape.round ? y / b : 0, z / c), 0.4, 0.9);
      const front = shape.round
        ? 0
        : (1 - THREE.MathUtils.smoothstep((side * x) / a, 0.5, 1)) * (1 - THREE.MathUtils.smoothstep(-z / c, 0.5, 0.9));
      const way = shape.axes[0]!
        .clone()
        .multiplyScalar((x + side * 0.5 * a * deep) / (a * a))
        .addScaledVector(shape.axes[1]!, shape.round ? y / (b * b) : 0)
        .addScaledVector(shape.axes[2]!, (z + 0.6 * c * front) / (c * c))
        .transformDirection(shape.bone.matrixWorld);
      out.addScaledVector(way, weight);
    });
    return out.normalize();
  };
  const skull = shapes.find((shape) => shape.round);
  if (skull)
    solid.head = () => {
      skull.bone.updateWorldMatrix(true, false);
      const size = skull.bone.getWorldScale(new THREE.Vector3()).x;
      const middle = skull.axes.reduce(
        (sum, axis, i) => sum.addScaledVector(axis, skull.mid[i]!),
        new THREE.Vector3(),
      );
      const [left, up, forward] = skull.axes.map((axis) =>
        axis.clone().transformDirection(skull.bone.matrixWorld),
      ) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      return {
        middle: middle.applyMatrix4(skull.bone.matrixWorld),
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
  const local = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const to = new THREE.Matrix4();
  return (p) => {
    object.updateWorldMatrix(true, false);
    object.getWorldScale(scale);
    local.copy(p).applyMatrix4(to.copy(object.matrixWorld).invert()).sub(mid).multiply(scale);
    const past = [
      Math.abs(local.x) - half.x * Math.abs(scale.x),
      Math.abs(local.y) - half.y * Math.abs(scale.y),
      Math.abs(local.z) - half.z * Math.abs(scale.z),
    ];
    const outside = Math.hypot(...past.map((d) => Math.max(d, 0)));
    return outside + Math.min(Math.max(...past), 0);
  };
}

export function wallSolid(point: THREE.Vector3, normal: THREE.Vector3): Obstacle {
  const n = normal.clone().normalize();
  const offset = point.dot(n);
  return (p) => p.dot(n) - offset;
}

export function obstacle(thing: Obstacle | THREE.Object3D, prefix = "mixamorig"): Obstacle {
  if (typeof thing === "function") return thing;
  const person = thing.getObjectByName(`${prefix}Hips`) ?? thing.getObjectByName("Hips");
  if (!person) return boxSolid(thing);
  const solid = bodySolid(thing, prefix);
  delete solid.away;
  return solid;
}
