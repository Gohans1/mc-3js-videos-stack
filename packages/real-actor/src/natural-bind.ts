import * as THREE from "three";

export function bindPose(person: THREE.Object3D) {
  const inverses = new Map<THREE.Object3D, THREE.Matrix4>();
  person.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh)
      o.skeleton.bones.forEach((b, i) => inverses.set(b, o.skeleton.boneInverses[i]!));
  });
  const matrix = new THREE.Matrix4();
  const spare = new THREE.Vector3();
  return {
    local(bone: THREE.Object3D) {
      const position = bone.position.clone();
      const quaternion = bone.quaternion.clone();
      const own = inverses.get(bone);
      const parent = bone.parent && inverses.get(bone.parent);
      if (own && parent)
        matrix.copy(own).invert().premultiply(parent).decompose(position, quaternion, spare);
      return { position, quaternion };
    },
    turn(bone: THREE.Object3D) {
      const out = new THREE.Quaternion();
      const own = inverses.get(bone);
      if (own) matrix.copy(own).invert().decompose(spare, out, new THREE.Vector3());
      else
        bone
          .getWorldQuaternion(out)
          .premultiply(person.getWorldQuaternion(new THREE.Quaternion()).invert());
      return out;
    },
  };
}
