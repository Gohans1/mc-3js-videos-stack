import * as THREE from "three";

const QUIET_MS = 120;
const LONGEST_MS = 12_000;

let loading = 0;
let changedAt = 0;
const { itemStart, itemEnd } = THREE.DefaultLoadingManager;
THREE.DefaultLoadingManager.itemStart = (url) => {
  loading++;
  changedAt = performance.now();
  itemStart(url);
};
THREE.DefaultLoadingManager.itemEnd = (url) => {
  loading--;
  changedAt = performance.now();
  itemEnd(url);
};

export async function settled(): Promise<void> {
  const from = performance.now();
  changedAt = Math.max(changedAt, from);
  while (performance.now() - from < LONGEST_MS) {
    await new Promise(requestAnimationFrame);
    if (loading <= 0 && performance.now() - changedAt > QUIET_MS) return;
  }
}
