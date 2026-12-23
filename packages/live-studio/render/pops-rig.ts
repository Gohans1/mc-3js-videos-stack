import * as THREE from "three";

const FOOT_BONE = /^(?:mixamorig\d*:?)?(Left|Right)(ToeBase|Foot)(?:_\d+)?$/i;
const PAW_BONES = [
  /^Rig(?<side>[LR])(?<end>[FB])LegAnkle(?:_\d+)?$/,
  /^(?<limb>hand|manus|foot|pes)(?<side>[LR])(?:_\d+)?$/i,
];
const EXPORTER_NAME =
  /^(?:armature|scene|root|rootnode|auxscene|object3d|group|sketchfab_(?:model|scene))(?:[._-]?\d+)?$|\.(?:fbx|glb|gltf)$/i;

export type SoleAt = (out: THREE.Vector3) => THREE.Vector3;

export interface Rig {
  key: string;
  name: string;
  feet: [string, SoleAt][] | null;
  paws: [string, SoleAt][] | null;
  walker: THREE.Object3D | null;
  root: THREE.Object3D;
  body: THREE.Object3D[];
  skins: THREE.SkinnedMesh[];
  exclude: THREE.Object3D;
  reaches?: Map<THREE.Object3D, number>;
}

type Foot = [side: string, joint: THREE.Bone, foot: THREE.Bone];

export const isBone = (o: THREE.Object3D): o is THREE.Bone => "isBone" in o;
export const isSkinned = (o: THREE.Object3D): o is THREE.SkinnedMesh => "isSkinnedMesh" in o;
const isMesh = (o: THREE.Object3D): o is THREE.Mesh => "isMesh" in o;

const ancestors = (o: THREE.Object3D) => {
  const chain: THREE.Object3D[] = [];
  for (let p: THREE.Object3D | null = o; p; p = p.parent) chain.push(p);
  return chain;
};
const topBone = (bone: THREE.Bone) => ancestors(bone).findLast(isBone) ?? bone;
const isHidden = (o: THREE.Object3D) => ancestors(o).some((p) => !p.visible);
const isDetached = (mesh: THREE.SkinnedMesh) => mesh.bindMode === THREE.DetachedBindMode;

const bonesUnder = (tops: THREE.Bone[]) => {
  const found: THREE.Bone[] = [];
  for (const top of tops)
    top.traverse((o) => {
      if (isBone(o)) found.push(o);
    });
  return found;
};

const feetUnder = (tops: THREE.Bone[]): Foot[] | null => {
  const found: Record<"L" | "R", { foot?: THREE.Bone; toebase?: THREE.Bone }> = { L: {}, R: {} };
  for (const bone of bonesUnder(tops)) {
    const match = FOOT_BONE.exec(bone.name);
    if (!match) continue;
    const side = match[1]!.toLowerCase() === "left" ? "L" : "R";
    found[side][match[2]!.toLowerCase() as "foot" | "toebase"] ??= bone;
  }
  const feet = (["L", "R"] as const).flatMap((side): Foot[] => {
    const { foot, toebase } = found[side];
    const joint = toebase ?? foot;
    return joint ? [[side, joint, foot ?? joint]] : [];
  });
  return feet.length === 2 ? feet : null;
};

const pawsUnder = (tops: THREE.Bone[]): Foot[] | null => {
  const found = new Map<string, Foot>();
  for (const bone of bonesUnder(tops)) {
    const groups = PAW_BONES.map((pattern) => pattern.exec(bone.name)?.groups).find(Boolean);
    if (!groups) continue;
    const end = groups.end ?? (/^(hand|manus)$/i.test(groups.limb!) ? "F" : "B");
    const side = `${groups.side!.toUpperCase()}${end.toUpperCase()}`;
    const toes = bone.children.filter(isBone);
    if (!found.has(side)) found.set(side, [side, toes.length === 1 ? toes[0]! : bone, bone]);
  }
  return found.size === 4 ? [...found.values()] : null;
};

const soleUnder = (meshes: THREE.SkinnedMesh[], joint: THREE.Bone, foot: THREE.Bone) => {
  let drop = 0;
  const probe = new THREE.Vector3();
  const point = new THREE.Vector3();
  for (const mesh of meshes) {
    const { bones, boneInverses } = mesh.skeleton;
    const at = bones.indexOf(joint);
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (at < 0 || !position || !skinIndex || !skinWeight) continue;
    const moved = new Set<number>();
    foot.traverse((o) => moved.add(bones.indexOf(o as THREE.Bone)));
    const bindOf = (i: number) =>
      new THREE.Vector3().setFromMatrixPosition(boneInverses[i]!.clone().invert());
    let thigh = joint;
    for (let step = 0; step < 3 && bones.includes(thigh.parent as THREE.Bone); step++)
      thigh = thigh.parent as THREE.Bone;
    const rest = bindOf(at);
    const leg = bindOf(bones.indexOf(thigh)).sub(rest).toArray();
    const lengths = leg.map(Math.abs);
    const axis = thigh === joint ? 1 : lengths.indexOf(Math.max(...lengths));
    const up = thigh === joint ? 1 : Math.sign(leg[axis]!) || 1;
    let low = Infinity;
    for (let v = 0; v < position.count; v++) {
      let weight = 0;
      for (let c = 0; c < 4; c++)
        if (moved.has(skinIndex.getComponent(v, c))) weight += skinWeight.getComponent(v, c);
      if (weight < 0.5) continue;
      point.fromBufferAttribute(position, v).applyMatrix4(mesh.bindMatrix);
      low = Math.min(low, point.getComponent(axis) * up);
    }
    const below = rest.getComponent(axis) * up - low;
    if (!Number.isFinite(below) || below <= drop) continue;
    drop = below;
    probe
      .copy(rest)
      .setComponent(axis, low * up)
      .applyMatrix4(boneInverses[at]!);
  }
  return probe;
};

const skinReach = (meshes: THREE.SkinnedMesh[]) => {
  const reach = new Map<THREE.Object3D, number>();
  const bind = new THREE.Vector3();
  const local = new THREE.Vector3();
  for (const mesh of meshes) {
    const { bones, boneInverses } = mesh.skeleton;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!position || !skinIndex || !skinWeight) continue;
    const index = new Map(bones.map((bone, i) => [bone as THREE.Object3D, i]));
    for (let v = 0; v < position.count; v++) {
      let joint = 0;
      let most = 0;
      for (let c = 0; c < 4; c++) {
        const weight = skinWeight.getComponent(v, c);
        if (weight > most) {
          most = weight;
          joint = skinIndex.getComponent(v, c);
        }
      }
      if (!most) continue;
      bind.fromBufferAttribute(position, v).applyMatrix4(mesh.bindMatrix);
      for (let bone: THREE.Object3D | null = bones[joint] ?? null; bone && isBone(bone); bone = bone.parent) {
        const at = index.get(bone);
        if (at === undefined) continue;
        const length = local.copy(bind).applyMatrix4(boneInverses[at]!).length();
        if (length > (reach.get(bone) ?? 0)) reach.set(bone, length);
      }
    }
  }
  return reach;
};

const carriedReach = (joint: THREE.Object3D) => {
  const toJoint = joint.matrixWorld.clone().invert();
  const sphere = new THREE.Sphere();
  let reach = 0;
  joint.traverse((o) => {
    if (!isMesh(o) || isSkinned(o) || !o.visible || !o.geometry?.attributes.position) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    sphere.copy(o.geometry.boundingSphere!).applyMatrix4(o.matrixWorld).applyMatrix4(toJoint);
    reach = Math.max(reach, sphere.center.length() + sphere.radius);
  });
  return reach;
};

export const rigFinder = (labelled: Map<THREE.Object3D, string>) => {
  const byMesh = new WeakMap<THREE.SkinnedMesh, Rig | null>();
  const byKey = new Map<string, Rig>();
  const byTop = new Map<THREE.Object3D, Rig>();
  const byRoot = new Map<THREE.Object3D, Rig>();
  const names = new Map<string, number>();
  const counts = new Map<THREE.Object3D, number>();

  const rigsUnder = (node: THREE.Object3D) => {
    let count = counts.get(node);
    if (count === undefined) {
      const instances = new Set<THREE.Object3D | null>();
      node.traverse((o) => {
        if (isSkinned(o) && o.skeleton?.bones.length)
          instances.add(isDetached(o) ? o.parent : topBone(o.skeleton.bones[0]!));
      });
      counts.set(node, (count = instances.size));
    }
    return count;
  };

  const nameOf = (armature: THREE.Object3D, root: THREE.Object3D) => {
    const own = ancestors(armature).filter(
      (p) =>
        !("isScene" in p) &&
        (labelled.has(p) || (p.name && !isBone(p) && !EXPORTER_NAME.test(p.name))) &&
        rigsUnder(p) <= 1,
    );
    const pick =
      own.find((p) => labelled.has(p)) ??
      own.find((p) => p !== armature) ??
      (armature === root ? own[0] : undefined);
    return pick ? (labelled.get(pick) ?? pick.name) : "rig";
  };

  const unique = (name: string) => {
    const n = (names.get(name) ?? 0) + 1;
    names.set(name, n);
    return n === 1 ? name : `${name}.${n}`;
  };

  const build = (mesh: THREE.SkinnedMesh, tops: THREE.Bone[], key: string): Rig => {
    const detached = isDetached(mesh);
    const home = mesh.parent!;
    const chain = ancestors(detached ? home : mesh).filter((p) => !("isScene" in p));
    const above = new Set(ancestors(tops[0]!));
    const root = detached
      ? home
      : (chain.filter((p) => above.has(p) && rigsUnder(p) <= 1).at(-1) ?? tops[0]!);
    const skins: THREE.SkinnedMesh[] = [];
    root.traverse((o) => {
      if (isSkinned(o) && !("isInstancedBufferGeometry" in o.geometry)) skins.push(o);
    });
    const place = (out: THREE.Vector3) =>
      detached ? out.applyMatrix4(mesh.bindMatrixInverse).applyMatrix4(mesh.matrixWorld) : out;
    const soles = (found: Foot[] | null) =>
      found?.map(([side, joint, foot]): [string, SoleAt] => {
        const probe = soleUnder(skins, joint, foot);
        return [
          side,
          (out) => {
            if (isHidden(joint)) joint.updateWorldMatrix(true, false);
            return place(out.copy(probe).applyMatrix4(joint.matrixWorld));
          },
        ];
      }) ?? null;
    const feet = soles(feetUnder(tops));
    const actor = ancestors(mesh).find((p) => "soleNow" in p);
    return {
      key,
      name: unique(nameOf(detached ? home : (tops[0]!.parent ?? tops[0]!), root)),
      feet,
      paws: feet ? null : soles(pawsUnder(tops)),
      walker: detached ? home : null,
      root,
      body: detached ? [home] : [...skins, ...tops],
      skins,
      exclude: detached ? home : (actor ?? tops[0]!),
    };
  };

  const rigOf = (mesh: THREE.SkinnedMesh) => {
    const known = byMesh.get(mesh);
    if (known !== undefined) return known;
    const tops = [...new Set((mesh.skeleton?.bones ?? []).map(topBone))];
    let rig: Rig | null = null;
    const first = tops[0];
    if (first) {
      const key = `${(isDetached(mesh) ? mesh.parent! : first).uuid}|${first.uuid}`;
      rig = byKey.get(key) ?? null;
      if (!rig) {
        rig = build(mesh, tops, key);
        byKey.set(key, rig);
        byRoot.set(rig.root, rig);
        if (!rig.walker) for (const top of tops) byTop.set(top, rig);
      }
    }
    byMesh.set(mesh, rig);
    return rig;
  };

  return Object.assign(rigOf, {
    of: (o: THREE.Object3D) => {
      if (isBone(o)) return byTop.get(topBone(o));
      const root = ancestors(o).find((p) => byRoot.has(p));
      return root && byRoot.get(root);
    },
    creature: (joint: THREE.Bone) => byTop.get(topBone(joint))?.feet === null,
    reach: (joint: THREE.Bone) => {
      const rig = byTop.get(topBone(joint));
      if (!rig) return undefined;
      rig.reaches ??= skinReach(rig.skins);
      if (!rig.reaches.size) return undefined;
      return Math.max(rig.reaches.get(joint) ?? 0, carriedReach(joint));
    },
  });
};
