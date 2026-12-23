import * as THREE from "three";

export function fitDistance(
  box: THREE.Box3,
  direction: THREE.Vector3,
  verticalFovDeg: number,
  aspect: number,
  fill = 0.86,
): number {
  const center = box.getCenter(new THREE.Vector3());
  const forward = direction.clone().normalize();
  const worldUp = Math.abs(forward.y) > 0.999 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(worldUp, forward).normalize();
  const up = new THREE.Vector3().crossVectors(forward, right);
  const tanV = Math.tan(THREE.MathUtils.degToRad(verticalFovDeg) / 2) * fill;
  const tanH = tanV * aspect;
  const corner = new THREE.Vector3();
  let distance = 0;
  for (let i = 0; i < 8; i++) {
    corner
      .set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
      .sub(center);
    const toward = corner.dot(forward);
    distance = Math.max(
      distance,
      toward + Math.abs(corner.dot(right)) / tanH,
      toward + Math.abs(corner.dot(up)) / tanV,
    );
  }
  return distance;
}
