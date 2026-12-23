import * as THREE from "three";

export const partsInView = (
  cameraNow: () => THREE.Camera,
  inView: (point: THREE.Vector3) => boolean,
) => {
  const known = new WeakMap<THREE.Object3D, THREE.Object3D[]>();
  const frustum = new THREE.Frustum();
  const toClip = new THREE.Matrix4();
  const at = new THREE.Vector3();

  const partsOf = (body: THREE.Object3D) => {
    let parts = known.get(body);
    if (parts) return parts;
    parts = [];
    body.traverse((o) => {
      if (o !== body && (o as THREE.Bone).isBone) parts!.push(o);
      else if ((o as THREE.Mesh).isMesh && !(o as THREE.SkinnedMesh).isSkinnedMesh) parts!.push(o);
    });
    if (parts.length) known.set(body, parts);
    return parts;
  };

  const partShows = (part: THREE.Object3D) =>
    (part as THREE.Bone).isBone
      ? inView(at.setFromMatrixPosition(part.matrixWorld))
      : part.visible && frustum.intersectsObject(part);

  return Object.assign(
    (body: THREE.Object3D) =>
      inView(at.setFromMatrixPosition(body.matrixWorld)) || partsOf(body).some(partShows),
    {
      nextFrame() {
        const camera = cameraNow();
        frustum.setFromProjectionMatrix(
          toClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
          camera.coordinateSystem,
          camera.reversedDepth,
        );
      },
    },
  );
};
