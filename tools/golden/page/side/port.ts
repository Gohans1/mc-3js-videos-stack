import * as THREE from "three/webgpu";

export type StageRenderer = THREE.WebGPURenderer;

export async function createStageRenderer(canvas: HTMLCanvasElement, width: number, height: number): Promise<StageRenderer> {
  const renderer = new THREE.WebGPURenderer({ canvas, alpha: false, antialias: true, powerPreference: "high-performance" });
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend) throw new Error("the port side must draw with WebGPU, but three.js fell back to WebGL 2");
  renderer.setSize(width, height, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  return renderer;
}

/** Resolves when the GPU has finished everything sent so far. */
export async function finished(renderer: StageRenderer): Promise<void> {
  await (renderer.backend as unknown as { device: GPUDevice }).device.queue.onSubmittedWorkDone();
}
