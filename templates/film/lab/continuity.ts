import * as THREE from "three";

import { floor, type LabSize, makeStage } from "./stage";

export async function continuity(size: LabSize) {
  const stage = makeStage(size, "#a5c9ec");
  const { scene, camera, renderer } = stage;
  floor(scene, "#547d59");
  const frame = new THREE.MeshStandardMaterial({ color: "#526170", roughness: 0.42 });
  const inner = new THREE.MeshStandardMaterial({ color: "#375c65", roughness: 0.63 });
  const mechanism = new THREE.MeshStandardMaterial({ color: "#f2b24a", metalness: 0.45 });
  const pillar = new THREE.MeshBasicMaterial({ color: "#25394d" });
  function box(
    size: [number, number, number],
    at: [number, number, number],
    material: THREE.Material,
  ) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
    mesh.position.set(...at);
    scene.add(mesh);
    return mesh;
  }
  const housing = box([1.3, 1.25, 0.24], [0, 0.77, 0.46], frame);
  box([1.3, 0.16, 1.15], [0, 0.08, 0], frame);
  box([1.3, 0.16, 1.15], [0, 1.45, 0], frame);
  box([1.3, 1.25, 0.14], [0, 0.77, -0.51], inner);
  box([0.24, 0.94, 0.32], [0, 0.77, 0], mechanism).rotation.z = -0.65;
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.092, 0.66, 12), frame);
  axle.rotation.x = Math.PI / 2;
  axle.position.set(0, 0.77, -0.15);
  scene.add(axle);
  box([0.52, 2.8, 0.08], [0, 1.15, 2.79], pillar);
  const cut = 0.5;

  function draw(t: number, showHousing = t < cut) {
    camera.position.set(2.2 * (t - cut), 1.32, 3.18 - 0.16 * t);
    camera.lookAt(0, 0.85, 0);
    housing.visible = showHousing;
    stage.picture();
  }

  try {
    const layer = renderer.domElement;
    for (const t of [cut - 1 / 60, cut, cut + 1 / 60]) {
      draw(t, true);
      const before = layer.toDataURL();
      draw(t, false);
      if (before !== layer.toDataURL()) throw new Error("The cut is visible at the aperture edge");
    }
    for (const [name, t] of [
      ["housing", 0.1],
      ["covered", cut],
      ["cutaway", 0.9],
    ] as const) {
      draw(t);
      await stage.still(`continuity-${name}.png`);
    }
  } finally {
    stage.dispose();
  }
}
