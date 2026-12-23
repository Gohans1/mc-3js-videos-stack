import * as THREE from "three";

export const CORE = 0;

const PREFIX = "mixamorig";
const ADULT_LEG = 0.86;
const ADULT_HIPS = 0.95;
const DIRECTIONS = 48;

interface Flesh {
  to: string;
  beyond?: number;
  side: number;
  front: number;
  part: number;
  soft: number;
  firm: number;
  trunk?: boolean;
}

const flesh = (to: string, radius: number, part = CORE, more: Partial<Flesh> = {}): Flesh => ({
  to,
  side: radius,
  front: radius,
  part,
  soft: 0.005,
  firm: 0,
  ...more,
});
const trunk = (to: string): Flesh =>
  flesh(to, 0, CORE, { side: 0.2, front: 0.15, soft: 0.01, firm: 0.75, trunk: true });

const FLESH: Record<string, Flesh> = {
  Hips: trunk("Spine"),
  Spine: trunk("Spine1"),
  Spine1: trunk("Spine2"),
  Spine2: trunk("Neck"),
  Neck: flesh("Head", 0.09),
  Head: flesh("", 0.13, CORE, { beyond: 0.15 }),
  ...Object.fromEntries(
    (["Left", "Right"] as const).flatMap((side, i) => {
      const arm = 1 + i;
      const leg = 3 + i;
      return [
        [`${side}Shoulder`, flesh(`${side}Arm`, 0.09)],
        [`${side}Arm`, flesh(`${side}ForeArm`, 0.065, arm)],
        [`${side}ForeArm`, flesh(`${side}Hand`, 0.05, arm)],
        [`${side}Hand`, flesh(`${side}HandMiddle3`, 0.045, arm, { soft: 0 })],
        [`${side}UpLeg`, flesh(`${side}Leg`, 0.1, leg)],
        [`${side}Leg`, flesh(`${side}Foot`, 0.075, leg)],
        [`${side}Foot`, flesh(`${side}ToeBase`, 0.11, leg)],
        [`${side}ToeBase`, flesh("", 0.05, leg, { beyond: 0.07 })],
      ];
    }),
  ),
};

export interface SkinProxy {
  count: number;
  bones: THREE.Object3D[];
  local: Float32Array;
  index: Uint16Array;
  weight: Float32Array;
  part: Uint8Array;
  soft: Float32Array;
  trunk: Uint8Array;
  size: number;
}

const legLength = (at: (name: string) => THREE.Vector3 | undefined) => {
  const [hip, knee, ankle] = ["LeftUpLeg", "LeftLeg", "LeftFoot"].map(at);
  return hip && knee && ankle ? hip.distanceTo(knee) + knee.distanceTo(ankle) : 0;
};

const drawnLeg = (person: THREE.Object3D) =>
  legLength((name) => {
    const node = person.getObjectByName(`${PREFIX}${name}`);
    return node && new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
  });

export const standingHips = (person: THREE.Object3D) => (drawnLeg(person) * ADULT_HIPS) / ADULT_LEG;

const directions = Array.from({ length: DIRECTIONS }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / DIRECTIONS;
  const r = Math.sqrt(1 - y * y);
  const a = i * 2.399963;
  return new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a));
});

type Buffer = THREE.BufferGeometry["attributes"][string];
type Shape = Omit<SkinProxy, "bones"> & { joints: [mesh: number, joint: number][] };

const serial = new WeakMap<Buffer, number>();
const shapes = new WeakMap<Buffer, Map<string, Shape | null>>();
const built = new WeakMap<THREE.Object3D, { key: string; proxy: SkinProxy | null }>();
let nextSerial = 0;

const stamp = (buffer: Buffer) => {
  let id = serial.get(buffer);
  if (id === undefined) serial.set(buffer, (id = nextSerial++));
  return `${id}.${"version" in buffer ? buffer.version : buffer.data.version}`;
};

export function skinProxy(person: THREE.Object3D): SkinProxy | null {
  const meshes: THREE.SkinnedMesh[] = [];
  person.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.visible && o.geometry.attributes.position) meshes.push(o);
  });
  const anchor = meshes[0]?.geometry.attributes.position;
  if (!anchor) return null;
  const key = meshes.map((m) => stamp(m.geometry.attributes.position!)).join();
  const found = built.get(person);
  if (found?.key === key) return found.proxy;
  let cut = shapes.get(anchor);
  if (!cut) shapes.set(anchor, (cut = new Map()));
  let shape = cut.get(key);
  if (shape === undefined) cut.set(key, (shape = build(person, meshes)));
  const proxy = shape && {
    ...shape,
    bones: shape.joints.map(([mesh, joint]) => meshes[mesh]!.skeleton.bones[joint]!),
  };
  built.set(person, { key, proxy });
  return proxy;
}

function fleshBone(bone: THREE.Object3D): string | null {
  for (let node: THREE.Object3D | null = bone; node; node = node.parent) {
    const name = node.name.startsWith(PREFIX) ? node.name.slice(PREFIX.length) : "";
    if (FLESH[name]) return name;
  }
  return null;
}

function build(person: THREE.Object3D, meshes: THREE.SkinnedMesh[]): Shape | null {
  person.updateMatrixWorld(true);
  const drawn = drawnLeg(person);
  const size = drawn > 0 ? drawn / person.scale.y / ADULT_LEG : 1;
  const bindOf = ({ skeleton }: THREE.SkinnedMesh) => {
    const joints = new Map(
      skeleton.bones.flatMap((bone, i) =>
        bone.name.startsWith(PREFIX)
          ? [[bone.name.slice(PREFIX.length), new THREE.Vector3().setFromMatrixPosition(skeleton.boneInverses[i]!.clone().invert())] as const]
          : [],
      ),
    );
    const bound = legLength((name) => joints.get(name));
    return { joints, bind: drawn > 0 && bound > 0 ? (bound * person.scale.y * size) / drawn : size };
  };

  const used: Shape["joints"] = [];
  const boneAt = new Map<THREE.Object3D, number>();
  const kept = new Map<string, { best: number; point: Point }[]>();
  type Point = { at: THREE.Vector3; mesh: THREE.SkinnedMesh; vertex: number; flesh: Flesh };

  const v = new THREE.Vector3();
  const along = new THREE.Vector3();
  const near = new THREE.Vector3();
  const off = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (const mesh of meshes) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!position || !skinIndex || !skinWeight) continue;
    const names = mesh.skeleton.bones.map(fleshBone);
    const { joints, bind } = bindOf(mesh);
    for (let i = 0; i < position.count; i++) {
      let lead = 0;
      for (let k = 1; k < 4; k++)
        if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, lead)) lead = k;
      const name = names[skinIndex.getComponent(i, lead)];
      if (!name) continue;
      const own = FLESH[name]!;
      const from = joints.get(name);
      v.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix);
      if (from) {
        const to = joints.get(own.to);
        if (to) along.subVectors(to, from);
        else along.copy(up).multiplyScalar((own.beyond ?? 0) * bind);
        if (name.endsWith("ToeBase")) along.set(0, 0, (own.beyond ?? 0) * bind);
        const u = THREE.MathUtils.clamp(
          near.subVectors(v, from).dot(along) / Math.max(along.lengthSq(), 1e-9),
          0,
          1,
        );
        near.copy(from).addScaledVector(along, u);
        off.subVectors(v, near);
        const stands = Math.hypot(off.x / (own.side * bind), off.y / (own.side * bind), off.z / (own.front * bind));
        if (stands > 1) v.copy(near).addScaledVector(off, own.firm + (1 - own.firm) / stands);
      }
      let slots = kept.get(name);
      if (!slots) kept.set(name, (slots = []));
      let point: Point | undefined;
      for (let d = 0; d < DIRECTIONS; d++) {
        const reach = v.dot(directions[d]!);
        if (slots[d] && slots[d]!.best >= reach) continue;
        point ??= { at: v.clone(), mesh, vertex: i, flesh: own };
        slots[d] = { best: reach, point };
      }
    }
  }

  const points = [...new Set([...kept.values()].flatMap((slots) => slots.map((s) => s.point)))];
  if (!points.length) return null;
  const count = points.length;
  const proxy: Shape = {
    count,
    joints: used,
    local: new Float32Array(count * 12),
    index: new Uint16Array(count * 4),
    weight: new Float32Array(count * 4),
    part: new Uint8Array(count),
    soft: new Float32Array(count),
    trunk: new Uint8Array(count),
    size,
  };
  points.forEach(({ at, mesh, vertex, flesh: own }, n) => {
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    proxy.part[n] = own.part;
    proxy.soft[n] = own.soft * size;
    proxy.trunk[n] = Number(own.trunk ?? false);
    let total = 0;
    for (let k = 0; k < 4; k++) total += skinWeight!.getComponent(vertex, k);
    for (let k = 0; k < 4; k++) {
      const w = skinWeight!.getComponent(vertex, k) / (total || 1);
      if (!w) continue;
      const j = skinIndex!.getComponent(vertex, k);
      const bone = mesh.skeleton.bones[j]!;
      let slot = boneAt.get(bone);
      if (slot === undefined) boneAt.set(bone, (slot = used.push([meshes.indexOf(mesh), j]) - 1));
      v.copy(at)
        .applyMatrix4(mesh.skeleton.boneInverses[j]!)
        .toArray(proxy.local, n * 12 + k * 3);
      proxy.index[n * 4 + k] = slot;
      proxy.weight[n * 4 + k] = w;
    }
  });
  return proxy;
}

export function posedSkin(proxy: SkinProxy, toSpace: THREE.Matrix4, out: Float32Array) {
  const { bones, local, index, weight, count } = proxy;
  for (let n = 0; n < count; n++) {
    let x = 0;
    let y = 0;
    let z = 0;
    for (let k = 0; k < 4; k++) {
      const w = weight[n * 4 + k]!;
      if (!w) continue;
      const m = bones[index[n * 4 + k]!]!.matrixWorld.elements;
      const i = n * 12 + k * 3;
      const a = local[i]!;
      const b = local[i + 1]!;
      const c = local[i + 2]!;
      x += w * (m[0]! * a + m[4]! * b + m[8]! * c + m[12]!);
      y += w * (m[1]! * a + m[5]! * b + m[9]! * c + m[13]!);
      z += w * (m[2]! * a + m[6]! * b + m[10]! * c + m[14]!);
    }
    const e = toSpace.elements;
    out[n * 3] = e[0]! * x + e[4]! * y + e[8]! * z + e[12]!;
    out[n * 3 + 1] = e[1]! * x + e[5]! * y + e[9]! * z + e[13]!;
    out[n * 3 + 2] = e[2]! * x + e[6]! * y + e[10]! * z + e[14]!;
  }
  return out;
}
