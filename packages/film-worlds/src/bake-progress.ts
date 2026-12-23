import type * as THREE from "three";

const REPORT_EVERY_MS = 20_000;

export function reportBakeProgress(scene: THREE.Scene) {
  const previous = scene.onBeforeRender;
  let reportedAt = performance.now();
  const step = () => {
    reportedAt = performance.now();
    void fetch("/alive", { method: "POST" }).catch(() => {});
  };
  scene.onBeforeRender = (...args) => {
    if (performance.now() - reportedAt > REPORT_EVERY_MS) step();
    previous.apply(scene, args);
  };
  return {
    step,
    end() {
      scene.onBeforeRender = previous;
      step();
    },
  };
}
