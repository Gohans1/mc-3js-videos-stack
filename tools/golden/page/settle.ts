import * as THREE from "three";

const QUIET_MS = 100;
const LONGEST_MS = 60_000;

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

/** Resolves once no three.js loader has been busy for a moment: factories start texture loads they never return. */
export async function settled(): Promise<void> {
  const from = performance.now();
  changedAt = Math.max(changedAt, from);
  while (loading > 0 || performance.now() - changedAt < QUIET_MS) {
    if (performance.now() - from > LONGEST_MS) throw new Error(`${loading} files are still loading after ${LONGEST_MS / 1000} s`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
