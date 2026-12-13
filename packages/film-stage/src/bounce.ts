import * as THREE from "three";
import { LightProbeGridWebGL } from "three/addons/lighting/LightProbeGridWebGL.js";

import type { Vec3 } from "./lights-meta";

export interface BounceLightOptions {
  center: Vec3;
  size: Vec3;
  spacing?: number;
  bounces?: number;
  cubemapSize?: number;
  inset?: number | Vec3;
  hide?: readonly THREE.Object3D[];
  sky?: THREE.DataTexture;
  far?: number;
}

export interface BounceLight {
  grid: LightProbeGridWebGL;
  dispose(): void;
}

const MAX_PROBES = 4096;
const SKY_SUN_QUANTILE = 0.999;

export function capSkySun(sky: THREE.DataTexture, quantile = SKY_SUN_QUANTILE): () => void {
  const data = sky.image.data;
  if (!(data instanceof Uint16Array || data instanceof Float32Array)) {
    throw new Error("capSkySun needs a half-float or float RGBA equirect (HDRLoader output)");
  }
  const half = data instanceof Uint16Array;
  const read = (i: number) => (half ? THREE.DataUtils.fromHalfFloat(data[i]!) : data[i]!);
  const write = (i: number, v: number) => {
    data[i] = half ? THREE.DataUtils.toHalfFloat(v) : v;
  };
  const pixels = data.length / 4;
  const luminance = new Float32Array(pixels);
  for (let p = 0; p < pixels; p++) {
    luminance[p] = 0.2126 * read(4 * p) + 0.7152 * read(4 * p + 1) + 0.0722 * read(4 * p + 2);
  }
  const cap = luminance.slice().sort()[Math.min(pixels - 1, Math.floor(pixels * quantile))]!;
  const original = data.slice();
  for (let p = 0; p < pixels; p++) {
    const l = luminance[p]!;
    if (!(l > cap)) continue;
    const k = cap / l;
    for (let c = 0; c < 3; c++) write(4 * p + c, read(4 * p + c) * k);
  }
  sky.needsUpdate = true;
  return () => {
    data.set(original);
    sky.needsUpdate = true;
  };
}

export function bakeBounceLight(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  opts: BounceLightOptions,
): BounceLight {
  const spacing = Math.max(0.1, opts.spacing ?? 1.0);
  const insetVec: Vec3 =
    typeof opts.inset === "number"
      ? [opts.inset, opts.inset, opts.inset]
      : (opts.inset ?? [0, 0, 0]);
  const effectiveSize = opts.size.map((s, i) =>
    Math.max(0.2, s - 2 * Math.max(0, insetVec[i] ?? 0)),
  ) as Vec3;
  const counts = effectiveSize.map((s) => Math.max(2, Math.round(s / spacing))) as Vec3;
  const total = counts[0] * counts[1] * counts[2];
  if (total > MAX_PROBES) {
    throw new Error(
      `bakeBounceLight: ${counts.join("x")} = ${total} probes is over ${MAX_PROBES}; raise spacing or bake one room per grid`,
    );
  }
  const cubemapSize = Math.max(4, Math.round(opts.cubemapSize ?? 16));
  const grid = new LightProbeGridWebGL(...effectiveSize, ...counts);
  grid.name = "Bounce light";
  grid.position.set(...opts.center);
  scene.add(grid);
  const environment = scene.environment;
  const hidden = (opts.hide ?? []).filter((o) => o.visible);
  const restoreSky = opts.sky ? capSkySun(opts.sky) : () => {};
  try {
    scene.environment = null;
    for (const o of hidden) o.visible = false;
    grid.bake(renderer, scene, {
      cubemapSize,
      near: 0.05,
      far: opts.far ?? 60,
      bounces: opts.bounces ?? 2,
    });
  } finally {
    restoreSky();
    for (const o of hidden) o.visible = true;
    scene.environment = environment;
  }
  return {
    grid,
    dispose() {
      scene.remove(grid);
      grid.dispose();
    },
  };
}
