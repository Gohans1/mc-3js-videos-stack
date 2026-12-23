import * as THREE from "three";

export function holdCollarbones(person: THREE.Object3D, prefix = "mixamorig") {
  const find = (name: string) =>
    person.getObjectByName(`${prefix}${name}`) ?? person.getObjectByName(name);
  const neck = find("Neck");
  const kept = ["LeftShoulder", "RightShoulder"].flatMap((name) => {
    const bone = find(name);
    for (let o = bone?.parent; bone && o; o = o.parent)
      if (o === neck) return [{ bone, was: new THREE.Quaternion(), left: new THREE.Quaternion(Number.NaN) }];
    return [];
  });
  return (turn: () => void) => {
    const held = kept.map(({ bone, was, left }) => {
      if (bone.quaternion.equals(left)) bone.quaternion.copy(was);
      was.copy(bone.quaternion);
      return bone.getWorldQuaternion(new THREE.Quaternion());
    });
    turn();
    kept.forEach(({ bone, left }, i) => {
      const parent = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
      left.copy(bone.quaternion.copy(parent.multiply(held[i]!)).normalize());
      bone.updateMatrixWorld(true);
    });
  };
}
