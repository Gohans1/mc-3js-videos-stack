import * as THREE from "three";

import { easeOf } from "./camera";

export interface FadeKey {
  t: number;
  black: number;
  ease?: string | readonly number[];
}

export type FadePass = ((alpha: number) => void) & {
  dispose(): void;
};

export const blackAt = (keys: readonly FadeKey[] | null | undefined, t: number): number => {
  if (!keys?.length) return 0;
  if (t <= keys[0]!.t) return keys[0]!.black;
  for (let i = 1; i < keys.length; i++)
    if (t < keys[i]!.t) {
      const a = keys[i - 1]!,
        b = keys[i]!;
      return a.black + (b.black - a.black) * easeOf(b.ease)((t - a.t) / (b.t - a.t));
    }
  return keys[keys.length - 1]!.black;
};

export function makeFade(renderer: THREE.WebGLRenderer): FadePass {
  const scene = new THREE.Scene(),
    camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1);
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
  const quad = new THREE.Mesh(geo, mat);
  quad.frustumCulled = false;
  scene.add(quad);
  let disposed = false;
  return Object.assign(
    (alpha: number) => {
      if (disposed || !(alpha > 0)) return;
      mat.opacity = Math.min(alpha, 1);
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      try {
        renderer.render(scene, camera);
      } finally {
        renderer.autoClear = auto;
      }
    },
    {
      dispose() {
        if (disposed) return;
        disposed = true;
        geo.dispose();
        mat.dispose();
      },
    },
  );
}
