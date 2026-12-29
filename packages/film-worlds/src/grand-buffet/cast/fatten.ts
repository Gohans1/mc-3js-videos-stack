import * as THREE from "three";

type Curve = readonly (readonly [number, number])[];
const curve = (keys: Curve, x: number) => {
  if (x <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const [x1, y1] = keys[i]!;
    const [x0, y0] = keys[i - 1]!;
    if (x <= x1) return y0 + (y1 - y0) * THREE.MathUtils.smoothstep(x, x0, x1);
  }
  return keys.at(-1)![1];
};
const bump = (x: number, at: number, width: number) => Math.exp(-(((x - at) / width) ** 2));

const SIDE: Curve = [[-0.4, 0.2], [-0.05, 0.4], [0.25, 0.54], [0.6, 0.36], [0.85, 0.14], [1.05, 0.04]];
const FRONT: Curve = [[-0.4, 0.15], [-0.18, 0.45], [0.06, 1.2], [0.32, 1.3], [0.62, 0.72], [0.85, 0.24], [1.05, 0.06]];
const BACK: Curve = [[-0.4, 0.3], [0, 0.4], [0.4, 0.34], [0.8, 0.2], [1.05, 0.1]];
const UPPER_ARM: Curve = [[0, 0.24], [0.45, 0.5], [1, 0.34]];
const FOREARM: Curve = [[0, 0.34], [0.3, 0.38], [1, 0.1]];
const THIGH: Curve = [[0, -0.14], [0.35, -0.1], [0.62, 0.1], [1, 0.2]];
const CALF: Curve = [[0, 0.22], [0.35, 0.28], [1, 0.1]];

export function fatten(person: THREE.Object3D, amount = 1, face = amount) {
  person.updateMatrixWorld(true);
  const toPerson = person.matrixWorld.clone().invert();
  const at = (name: string) => {
    const bone = person.getObjectByName(`mixamorig${name}`);
    if (!bone) throw new Error(`${person.name} has no bone ${name}`);
    return bone.getWorldPosition(new THREE.Vector3()).applyMatrix4(toPerson);
  };
  const hips = at("Hips");
  const neck = at("Neck");
  const head = at("Head");
  const skull = new THREE.Box3();
  const meshes: THREE.SkinnedMesh[] = [];
  person.traverse((o) => o instanceof THREE.SkinnedMesh && meshes.push(o));

  type Field = (p: THREE.Vector3, out: THREE.Vector3) => void;
  const axis = new THREE.Vector3();
  const foot = new THREE.Vector3();
  const limb = (a: THREE.Vector3, b: THREE.Vector3, grow: Curve): Field => (p, out) => {
    axis.subVectors(b, a);
    const u = THREE.MathUtils.clamp(foot.subVectors(p, a).dot(axis) / axis.lengthSq(), 0, 1);
    foot.copy(a).addScaledVector(axis, u);
    out.subVectors(p, foot).multiplyScalar(curve(grow, u) * amount);
  };
  const thigh = (s: 1 | -1, a: THREE.Vector3, b: THREE.Vector3, grow: Curve): Field => {
    const round = limb(a, b, grow);
    return (p, out) => {
      round(p, out);
      const inner = (p.x + out.x) * s;
      if (inner < 0.004) out.x = p.x * s < 0.004 ? 0 : 0.004 * s - p.x;
    };
  };
  const torso: Field = (p, out) => {
    const h = (p.y - hips.y) / (neck.y - hips.y);
    const z = p.z - hips.z;
    const ahead = THREE.MathUtils.smoothstep(z, -0.02, 0.1);
    const belly = bump(h, 0.05, 0.28) * ahead;
    out.set(
      p.x * curve(SIDE, h) * amount,
      -0.05 * belly * amount,
      z * THREE.MathUtils.lerp(curve(BACK, h), curve(FRONT, h) * (0.8 + 0.3 * bump(p.x, 0, 0.12)), ahead) * amount,
    );
  };
  const headField: Field = (p, out) => {
    const chin = skull.max.y - 0.232;
    const up = p.y - chin;
    const side = Math.sign(p.x) || 1;
    const front = THREE.MathUtils.smoothstep(p.z - head.z, -0.06, 0.05);
    const cheek = bump(up, 0.062, 0.04) * bump(Math.abs(p.x), 0.062, 0.032) * front;
    const jowl = bump(up, 0.004, 0.034) * bump(Math.abs(p.x), 0.055, 0.04);
    const wide = bump(up, 0.035, 0.075);
    const roll = throat(p);
    out.set(
      side * (0.013 * cheek + 0.01 * jowl) * face + p.x * 0.075 * wide * face,
      (-0.009 * jowl - 0.012 * roll) * face,
      (0.008 * cheek + 0.006 * jowl + 0.034 * roll) * face,
    );
  };
  const throat = (p: THREE.Vector3) => {
    const up = p.y - (skull.max.y - 0.232);
    return bump(up, -0.03, 0.046) * bump(p.x, 0, 0.075) * THREE.MathUtils.smoothstep(p.z - head.z, -0.04, 0.03);
  };
  const tube = limb(neck.clone().setY(neck.y - 0.05), head, [[0, 0.3], [0.6, 0.46], [1, 0.42]]);
  const neckRound: Field = (p, out) => {
    tube(p, out);
    const roll = throat(p) * face;
    out.z += 0.038 * roll;
    out.y -= 0.012 * roll;
  };

  const fields = new Map<string, Field>();
  for (const b of ["Hips", "Spine", "Spine1", "Spine2"]) fields.set(b, torso);
  fields.set("Neck", neckRound);
  for (const b of ["Head", "HeadTop_End"]) fields.set(b, headField);
  for (const [side, s] of [["Left", 1], ["Right", -1]] as const) {
    const [arm, fore, hand] = [at(`${side}Arm`), at(`${side}ForeArm`), at(`${side}Hand`)];
    const [up, knee, ankle] = [at(`${side}UpLeg`), at(`${side}Leg`), at(`${side}Foot`)];
    fields.set(`${side}Shoulder`, torso);
    fields.set(`${side}Arm`, limb(arm, fore, UPPER_ARM));
    fields.set(`${side}ForeArm`, limb(fore, hand, FOREARM));
    fields.set(`${side}UpLeg`, thigh(s, up, knee, THIGH));
    fields.set(`${side}Leg`, thigh(s, knee, ankle, CALF));
  }
  const fieldOf = (bone: THREE.Object3D): Field => {
    for (let o: THREE.Object3D | null = bone; o && o !== person; o = o.parent) {
      const name = o.name.replace("mixamorig", "");
      if (fields.has(name)) return fields.get(name)!;
      if (/Hand|Foot/.test(name)) return (_, out) => out.set(0, 0, 0);
    }
    return (_, out) => out.set(0, 0, 0);
  };

  const p = new THREE.Vector3();
  const part = new THREE.Vector3();
  const skin = new THREE.Matrix4();
  const one = new THREE.Matrix4();
  const back = new THREE.Matrix4();
  const perVertex = (mesh: THREE.SkinnedMesh, visit: (i: number, weights: [number, number][]) => void) => {
    mesh.skeleton.update();
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    const bones = mesh.skeleton.bones.map((b, i) =>
      new THREE.Matrix4().multiplyMatrices(b.matrixWorld, mesh.skeleton.boneInverses[i]!),
    );
    const outer = new THREE.Matrix4().multiplyMatrices(toPerson, mesh.matrixWorld).multiply(mesh.bindMatrixInverse);
    for (let i = 0; i < position!.count; i++) {
      const weights: [number, number][] = [];
      skin.elements.fill(0);
      for (let k = 0; k < 4; k++) {
        const w = skinWeight!.getComponent(i, k);
        if (w <= 0) continue;
        const j = skinIndex!.getComponent(i, k);
        weights.push([j, w]);
        for (let e = 0; e < 16; e++) skin.elements[e]! += bones[j]!.elements[e]! * w;
      }
      one.multiplyMatrices(outer, skin).multiply(mesh.bindMatrix);
      visit(i, weights);
    }
  };
  for (const mesh of meshes)
    perVertex(mesh, (i, weights) => {
      const lead = mesh.skeleton.bones[weights.reduce((a, b) => (b[1] > a[1] ? b : a))[0]]!;
      if (lead.name.endsWith("Head")) skull.expandByPoint(p.fromBufferAttribute(mesh.geometry.attributes.position!, i).applyMatrix4(one));
    });

  const moved = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const jacobian = new THREE.Matrix3();
  const EPS = 0.002;
  for (const mesh of meshes) {
    mesh.geometry = mesh.geometry.clone();
    const { position, normal } = mesh.geometry.attributes;
    const bent = mesh.skeleton.bones.map(fieldOf);
    const pos = new Float32Array(position!.count * 3);
    const nor = new Float32Array(position!.count * 3);
    const n = new THREE.Vector3();
    const turn = new THREE.Matrix3();
    perVertex(mesh, (i, weights) => {
      const rest = new THREE.Vector3().fromBufferAttribute(position!, i).applyMatrix4(one);
      moved.forEach((m, probe) => {
        p.copy(rest);
        if (probe) p.setComponent(probe - 1, p.getComponent(probe - 1) + EPS);
        m.copy(p);
        for (const [j, w] of weights) {
          bent[j]!(p, part);
          m.addScaledVector(part, w);
        }
      });
      const [o, dx, dy, dz] = moved as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
      jacobian.set(
        dx.x - o.x, dy.x - o.x, dz.x - o.x,
        dx.y - o.y, dy.y - o.y, dz.y - o.y,
        dx.z - o.z, dy.z - o.z, dz.z - o.z,
      );
      turn.setFromMatrix4(one);
      n.fromBufferAttribute(normal!, i).applyMatrix3(turn).normalize();
      if (Math.abs(jacobian.determinant()) > 1e-12) n.applyMatrix3(jacobian.invert().transpose()).normalize();
      back.copy(one).invert();
      o.applyMatrix4(back).toArray(pos, i * 3);
      n.applyMatrix3(turn.setFromMatrix4(back)).normalize().toArray(nor, i * 3);
    });
    mesh.geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    mesh.geometry.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
  }
  return person;
}
