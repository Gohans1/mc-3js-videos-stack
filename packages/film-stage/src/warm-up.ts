import type * as THREE from "three/webgpu";

export type WarmUpProgress = (ready: number, total: number, seconds: number) => void;

interface RenderObject {
  scene: THREE.Scene;
  object: THREE.Object3D & { isQuadMesh?: boolean };
}

interface Pipelines {
  updateForRender(object: RenderObject): void;
  getForRender(object: RenderObject, promises: Promise<unknown>[] | null): unknown;
}

const pipelinesOf = (renderer: THREE.WebGPURenderer) =>
  (renderer as unknown as { _pipelines: Pipelines })._pipelines;

export async function warmUp(
  renderer: THREE.WebGPURenderer,
  draw: () => void,
  onProgress?: WarmUpProgress,
): Promise<number> {
  const pipelines = pipelinesOf(renderer);
  const started = performance.now();
  const scenes = new Set<THREE.Scene>();
  let ready = 0;
  let total = 0;
  for (;;) {
    const pending: Promise<unknown>[] = [];
    pipelines.updateForRender = (object) => {
      const recordedOnce = !object.object.isQuadMesh && object.scene.children.length === 0;
      pipelines.getForRender(object, recordedOnce ? null : pending);
      if (object.scene.children.length > 0) scenes.add(object.scene);
    };
    try {
      draw();
    } finally {
      delete (pipelines as Partial<Pipelines>).updateForRender;
    }
    if (pending.length === 0) break;
    total += pending.length;
    await Promise.all(
      pending.map(async (pipeline) => {
        await pipeline;
        onProgress?.(++ready, total, (performance.now() - started) / 1000);
      }),
    );
  }
  for (const scene of scenes)
    scene.traverse((object) => {
      const { shadow } = object as Partial<THREE.DirectionalLight>;
      if (shadow) shadow.needsUpdate = true;
    });
  return total;
}
