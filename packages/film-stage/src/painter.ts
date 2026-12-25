import type * as THREE from "three/webgpu";

export interface Painter {
  drawScene(scene: THREE.Object3D, camera: THREE.Camera, target: THREE.RenderTarget | null): void;
}
