// @ts-nocheck
import * as THREE from "three";

const FOOT_BONE = /^(?:mixamorig\d*:?)?(Left|Right)(ToeBase|Foot)(?:_\d+)?$/i;
const EXPORTER_NAME =
  /^(?:armature|scene|root|rootnode|auxscene|object3d|group|sketchfab_(?:model|scene))(?:[._-]?\d+)?$|\.(?:fbx|glb|gltf)$/i;

const ancestors = (o) => {
  const chain = [];
  for (let p = o; p; p = p.parent) chain.push(p);
  return chain;
};
const topBone = (bone) => ancestors(bone).findLast((p) => p.isBone) ?? bone;
const isHidden = (o) => ancestors(o).some((p) => !p.visible);
const isDetached = (mesh) => mesh.bindMode === THREE.DetachedBindMode;

const feetUnder = (tops) => {
  const found = { Left: {}, Right: {} };
  for (const top of tops)
    top.traverse((o) => {
      const match = o.isBone && FOOT_BONE.exec(o.name);
      if (!match) return;
      const side = match[1].toLowerCase() === "left" ? "Left" : "Right";
      found[side][match[2].toLowerCase()] ??= o;
    });
  const feet = Object.entries(found).flatMap(([side, { foot, toebase }]) =>
    foot || toebase ? [[side[0], toebase ?? foot, foot ?? toebase]] : [],
  );
  return feet.length === 2 ? feet : null;
};

const soleUnder = (meshes, joint, foot) => {
  let drop = 0;
  const probe = new THREE.Vector3();
  const point = new THREE.Vector3();
  for (const mesh of meshes) {
    const { bones, boneInverses } = mesh.skeleton;
    const at = bones.indexOf(joint);
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (at < 0 || !position || !skinIndex || !skinWeight) continue;
    const moved = new Set();
    foot.traverse((o) => moved.add(bones.indexOf(o)));
    const bindOf = (i) => new THREE.Vector3().setFromMatrixPosition(boneInverses[i].clone().invert());
    let thigh = joint;
    for (let step = 0; step < 3 && bones.includes(thigh.parent); step++) thigh = thigh.parent;
    const rest = bindOf(at);
    const leg = bindOf(bones.indexOf(thigh)).sub(rest).toArray();
    const lengths = leg.map(Math.abs);
    const axis = thigh === joint ? 1 : lengths.indexOf(Math.max(...lengths));
    const up = thigh === joint ? 1 : Math.sign(leg[axis]) || 1;
    let low = Infinity;
    for (let v = 0; v < position.count; v++) {
      let weight = 0;
      if (moved.has(skinIndex.getX(v))) weight += skinWeight.getX(v);
      if (moved.has(skinIndex.getY(v))) weight += skinWeight.getY(v);
      if (moved.has(skinIndex.getZ(v))) weight += skinWeight.getZ(v);
      if (moved.has(skinIndex.getW(v))) weight += skinWeight.getW(v);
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
      .applyMatrix4(boneInverses[at]);
  }
  return probe;
};

const skinReach = (meshes) => {
  const reach = new Map();
  const bind = new THREE.Vector3();
  const local = new THREE.Vector3();
  for (const mesh of meshes) {
    const { bones, boneInverses } = mesh.skeleton;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!position || !skinIndex || !skinWeight) continue;
    const index = new Map(bones.map((bone, i) => [bone, i]));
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
      for (let bone = bones[joint]; bone?.isBone; bone = bone.parent) {
        const at = index.get(bone);
        if (at === undefined) continue;
        const length = local.copy(bind).applyMatrix4(boneInverses[at]).length();
        if (length > (reach.get(bone) ?? 0)) reach.set(bone, length);
      }
    }
  }
  return reach;
};

const carriedReach = (joint) => {
  const toJoint = joint.matrixWorld.clone().invert();
  const sphere = new THREE.Sphere();
  let reach = 0;
  joint.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh || !o.visible || !o.geometry?.attributes.position) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    sphere.copy(o.geometry.boundingSphere).applyMatrix4(o.matrixWorld).applyMatrix4(toJoint);
    reach = Math.max(reach, sphere.center.length() + sphere.radius);
  });
  return reach;
};

export const rigFinder = (labelled) => {
  const byMesh = new WeakMap();
  const byKey = new Map();
  const byTop = new Map();
  const byRoot = new Map();
  const names = new Map();
  const counts = new Map();

  const rigsUnder = (node) => {
    if (!counts.has(node)) {
      const instances = new Set();
      node.traverse((o) => {
        if (o.isSkinnedMesh && o.skeleton?.bones.length)
          instances.add(isDetached(o) ? o.parent : topBone(o.skeleton.bones[0]));
      });
      counts.set(node, instances.size);
    }
    return counts.get(node);
  };

  const nameOf = (armature, root) => {
    const own = ancestors(armature).filter(
      (p) =>
        !p.isScene &&
        (labelled.has(p) || (p.name && !p.isBone && !EXPORTER_NAME.test(p.name))) &&
        rigsUnder(p) <= 1,
    );
    const pick =
      own.find((p) => labelled.has(p)) ??
      own.find((p) => p !== armature) ??
      (armature === root ? own[0] : undefined);
    return pick ? (labelled.get(pick) ?? pick.name) : "rig";
  };

  const unique = (name) => {
    const n = (names.get(name) ?? 0) + 1;
    names.set(name, n);
    return n === 1 ? name : `${name}.${n}`;
  };

  const build = (mesh, tops, key) => {
    const detached = isDetached(mesh);
    const chain = ancestors(detached ? mesh.parent : mesh).filter((p) => !p.isScene);
    const above = new Set(ancestors(tops[0]));
    const root = detached
      ? mesh.parent
      : (chain.filter((p) => above.has(p) && rigsUnder(p) <= 1).at(-1) ?? tops[0]);
    const skins = [];
    root.traverse((o) => {
      if (o.isSkinnedMesh && !o.geometry.isInstancedBufferGeometry) skins.push(o);
    });
    const place = (out) =>
      detached ? out.applyMatrix4(mesh.bindMatrixInverse).applyMatrix4(mesh.matrixWorld) : out;
    const feet = feetUnder(tops)?.map(([side, joint, foot]) => {
      const probe = soleUnder(skins, joint, foot);
      return [
        side,
        (out) => {
          if (isHidden(joint)) joint.updateWorldMatrix(true, false);
          return place(out.copy(probe).applyMatrix4(joint.matrixWorld));
        },
      ];
    });
    const actor = ancestors(mesh).find((p) => p.soleNow);
    return {
      key,
      name: unique(nameOf(detached ? mesh.parent : (tops[0].parent ?? tops[0]), root)),
      feet: feet ?? null,
      walker: detached ? mesh.parent : null,
      root,
      body: detached ? [mesh.parent] : [...skins, ...tops],
      skins,
      exclude: detached ? mesh.parent : (actor ?? tops[0]),
    };
  };

  const rigOf = (mesh) => {
    if (byMesh.has(mesh)) return byMesh.get(mesh);
    const tops = [...new Set((mesh.skeleton?.bones ?? []).map(topBone))];
    let rig = null;
    if (tops.length) {
      const key = `${(isDetached(mesh) ? mesh.parent : tops[0]).uuid}|${tops[0].uuid}`;
      rig = byKey.get(key);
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

  rigOf.of = (o) =>
    o.isBone ? byTop.get(topBone(o)) : byRoot.get(ancestors(o).find((p) => byRoot.has(p)));

  rigOf.creature = (joint) => byTop.get(topBone(joint))?.feet === null;

  rigOf.reach = (joint) => {
    const rig = byTop.get(topBone(joint));
    if (!rig) return undefined;
    rig.reaches ??= skinReach(rig.skins);
    if (!rig.reaches.size) return undefined;
    return Math.max(rig.reaches.get(joint) ?? 0, carriedReach(joint));
  };

  return rigOf;
};
