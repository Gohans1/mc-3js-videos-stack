import type * as THREE from "three";

const REPORT_EVERY_MS = 20_000;

export function reportBakeProgress(renderer: THREE.WebGLRenderer) {
  const render = renderer.render;
  let reportedAt = performance.now();
  const step = () => {
    reportedAt = performance.now();
    void fetch("/alive", { method: "POST" }).catch(() => {});
  };
  renderer.render = (...args) => {
    if (performance.now() - reportedAt > REPORT_EVERY_MS) step();
    render.apply(renderer, args);
  };
  return {
    step,
    end() {
      renderer.render = render;
      step();
    },
  };
}
