import type * as THREE from "three/webgpu";

export function withSharedShadows<T>(scene: THREE.Object3D, draw: () => T): T {
  const shared: THREE.LightShadow[] = [];
  scene.traverseVisible((object) => {
    const { castShadow, shadow } = object as THREE.DirectionalLight;
    if (castShadow && shadow?.autoUpdate) shared.push(shadow);
  });
  for (const shadow of shared) {
    shadow.autoUpdate = false;
    shadow.needsUpdate = true;
  }
  try {
    return draw();
  } finally {
    for (const shadow of shared) shadow.autoUpdate = true;
  }
}
