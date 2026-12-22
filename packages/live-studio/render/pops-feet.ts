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
const hasSoles = (o) => ancestors(o).some((p) => p.soleNow);
const isHidden = (o) => ancestors(o).some((p) => !p.visible);

const feetUnder = (tops) => {
  const found = {};
  for (const top of tops)
    top.traverse((o) => {
      const match = o.isBone && FOOT_BONE.exec(o.name);
      if (!match) return;
      const side = match[1].toLowerCase() === "left" ? "L" : "R";
      const toe = match[2].toLowerCase() === "toebase";
      if (!found[side] || (toe && !found[side].toe)) found[side] = { bone: o, toe };
    });
  return found.L && found.R ? [["L", found.L.bone], ["R", found.R.bone]] : null;
};

const rigsUnder = (node) => {
  const tops = new Set();
  node.traverse((o) => {
    if (o.isSkinnedMesh && o.skeleton?.bones.length) tops.add(topBone(o.skeleton.bones[0]));
  });
  return tops.size;
};

export const rigFinder = (labelled) => {
  const byMesh = new WeakMap();
  const byKey = new Map();
  const names = new Map();
  const labelledRigs = new Map();

  const nameOf = (from) => {
    let own = null;
    for (const p of ancestors(from)) {
      if (p.isScene) break;
      if (labelled.has(p)) {
        if (!labelledRigs.has(p)) labelledRigs.set(p, rigsUnder(p));
        if (labelledRigs.get(p) <= 1) return labelled.get(p);
      }
      if (!own && p.name && !p.isBone && !EXPORTER_NAME.test(p.name)) own = p.name;
    }
    return own ?? "rig";
  };

  const unique = (name) => {
    const n = (names.get(name) ?? 0) + 1;
    names.set(name, n);
    return n === 1 ? name : `${name}.${n}`;
  };

  return (mesh) => {
    if (byMesh.has(mesh)) return byMesh.get(mesh);
    const bones = mesh.skeleton?.bones ?? [];
    const tops = [...new Set(bones.map(topBone))];
    const detached = mesh.bindMode === THREE.DetachedBindMode;
    let rig = null;
    if (tops.length && !hasSoles(mesh) && (detached || !tops.some(hasSoles))) {
      const instance = detached ? mesh.parent : tops[0];
      const feet = feetUnder(tops);
      const key = `${instance.uuid}|${tops[0].uuid}`;
      rig = byKey.get(key);
      if (!rig) {
        const common = ancestors(mesh).find((p) => ancestors(tops[0]).includes(p));
        const root = detached ? mesh.parent : common && !common.isScene ? common : tops[0];
        const at = (bone, out) => {
          if (isHidden(bone)) bone.updateWorldMatrix(true, false);
          out.setFromMatrixPosition(bone.matrixWorld);
          return detached
            ? out.applyMatrix4(mesh.bindMatrixInverse).applyMatrix4(mesh.matrixWorld)
            : out;
        };
        rig = { key, name: unique(nameOf(root)), feet, exclude: tops[0], at };
        byKey.set(key, rig);
      }
    }
    byMesh.set(mesh, rig);
    return rig;
  };
};
