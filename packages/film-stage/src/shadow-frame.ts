import type * as THREE from "three";

interface FreshShadowRecord {
  scene: THREE.Scene;
  frame: number | null;
  layersMask: number;
}

const freshShadows = new WeakMap<THREE.WebGLRenderer, FreshShadowRecord>();

function readRenderFrame(renderer: THREE.WebGLRenderer): number | null {
  const frame = renderer?.info?.render?.frame;
  return typeof frame === "number" ? frame : null;
}

export function withSharedShadows<T>(renderer: THREE.WebGLRenderer, fn: () => T): T {
  const shadowMap = renderer?.shadowMap;
  const prevAutoUpdate = shadowMap?.autoUpdate;
  if (shadowMap && prevAutoUpdate) {
    shadowMap.autoUpdate = false;
    shadowMap.needsUpdate = true;
  }
  try {
    return fn();
  } finally {
    if (shadowMap && prevAutoUpdate !== undefined) {
      shadowMap.autoUpdate = prevAutoUpdate;
    }
  }
}

export function markShadowPassFresh(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  layersMask: number,
): void {
  if (!renderer || typeof renderer !== "object") return;
  const record: FreshShadowRecord = {
    scene,
    frame: readRenderFrame(renderer),
    layersMask,
  };
  freshShadows.set(renderer, record);
  queueMicrotask(() => {
    if (freshShadows.get(renderer) === record) {
      freshShadows.delete(renderer);
    }
  });
}

export function peekFreshShadowPass(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  layersMask: number,
): boolean {
  const shadowMap = renderer?.shadowMap;
  if (!shadowMap || !shadowMap.enabled || !shadowMap.autoUpdate || shadowMap.needsUpdate) {
    return false;
  }
  const record = freshShadows.get(renderer);
  if (!record) return false;
  if (record.scene !== scene || record.layersMask !== layersMask) return false;
  const liveFrame = readRenderFrame(renderer);
  if (record.frame !== null && liveFrame !== null && record.frame !== liveFrame) return false;
  return true;
}

export function consumeFreshShadowPass(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  layersMask: number,
): boolean {
  const matched = peekFreshShadowPass(renderer, scene, layersMask);
  if (renderer && typeof renderer === "object") {
    freshShadows.delete(renderer);
  }
  return matched;
}
