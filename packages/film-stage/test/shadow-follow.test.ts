import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  applyLightingRig,
  applySetLight,
  createLightingRig,
  DEFAULT_LIGHTS,
  type LightingRig,
} from "../src/lights";
import { followSunShadow, holdShotLenses, LENS_CAP, shotLensTimes } from "../src/shadows";

const MAP = 4096;
const SUN = { azimuth: 40, elevation: 35 };

function shot(at: THREE.Vector3Tuple, look: THREE.Vector3Tuple) {
  const camera = new THREE.PerspectiveCamera(45, 9 / 16, 0.05, 500);
  camera.position.set(...at);
  camera.lookAt(...look);
  camera.updateMatrixWorld();
  return { camera, look };
}

function inShadowMap(rig: LightingRig, point: THREE.Vector3) {
  rig.key.shadow.updateMatrices(rig.key);
  return point.clone().project(rig.key.shadow.camera);
}

const covers = (rig: LightingRig, point: THREE.Vector3) => {
  const p = inShadowMap(rig, point);
  return Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1 && Math.abs(p.z) <= 1;
};

describe("followSunShadow", () => {
  test("holds what a far-off lens sees and what stands between it and the sun", () => {
    const rig = createLightingRig(new THREE.Scene(), { shadowMapSize: MAP });
    applySetLight(rig, { key: SUN });
    const { camera, look } = shot([0, 3, 60], [0, 0, 40]);
    followSunShadow(rig, camera, look);
    const toSun = rig.key.position.clone().sub(rig.key.target.position).normalize();
    for (const seen of [new THREE.Vector3(0, 0, 40), new THREE.Vector3(5, 0, 12)]) {
      expect(covers(rig, seen)).toBe(true);
      expect(covers(rig, seen.clone().addScaledVector(toSun, 100))).toBe(true);
    }
    rig.dispose();
  });

  test("moves the window by whole texels so shadow edges do not crawl with the lens", () => {
    const rig = createLightingRig(new THREE.Scene(), { shadowMapSize: MAP });
    const fixed = new THREE.Vector3(1.234, 0, 41.517);
    const texelOfFixedPoint = (dx: number) => {
      applySetLight(rig, { key: SUN });
      const { camera, look } = shot([dx, 3 + dx / 9, 60 - dx], [dx, 0, 40 - dx]);
      followSunShadow(rig, camera, look);
      const p = inShadowMap(rig, fixed);
      return { x: (p.x * MAP) / 2, y: (p.y * MAP) / 2, width: rig.key.shadow.camera.right };
    };
    const before = texelOfFixedPoint(0);
    const after = texelOfFixedPoint(0.373);
    expect(after.width).toBe(before.width);
    expect(after.x).not.toBeCloseTo(before.x, 0);
    for (const moved of [after.x - before.x, after.y - before.y]) {
      expect(Math.abs(moved - Math.round(moved))).toBeLessThan(0.01);
    }
    rig.dispose();
  });

  test("keeps one window size through a shot, the widest the lens needs in it", () => {
    const rig = createLightingRig(new THREE.Scene(), { shadowMapSize: MAP });
    const path = [8, 20, 40].map((z) => ({
      p: new THREE.Vector3(0, 1.6, z),
      l: new THREE.Vector3(0, 1.2, 0),
      fov: 45,
    }));
    const size = (z: number, lens?: typeof path) => {
      applySetLight(rig, { key: SUN });
      const { camera, look } = shot([0, 1.6, z], [0, 1.2, 0]);
      followSunShadow(rig, camera, look, lens);
      return rig.key.shadow.camera.right;
    };
    const widest = size(40);
    for (const z of [8, 12.29, 12.32, 29.27, 40, 80]) expect(size(z, path)).toBe(widest);
    expect(size(80)).toBeGreaterThan(widest);
    expect(size(12.29)).toBeLessThan(size(12.32));
    rig.dispose();
  });

  test("sizes a shifted lens's path as wide as the lens it draws with", () => {
    const rig = createLightingRig(new THREE.Scene(), { shadowMapSize: MAP });
    const { camera, look } = shot([0, 3, 20], [0, 0, 0]);
    camera.setViewOffset(900, 1600, 450, 0, 900, 1600);
    const size = (path?: Parameters<typeof followSunShadow>[3]) => {
      applySetLight(rig, { key: SUN });
      followSunShadow(rig, camera, look, path);
      return rig.key.shadow.camera.right;
    };
    const lens = { p: camera.position, l: new THREE.Vector3(...look), fov: camera.fov };
    expect(size([{ ...lens, shift: [1, 0] }])).toBe(size());
    expect(size([lens])).toBeLessThan(size());
    rig.dispose();
  });

  test("leaves a window the film chose, and follows again once a light key drops it", () => {
    const { camera, look } = shot([0, 3, 60], [0, 0, 40]);
    const followed = (rig: LightingRig) => {
      followSunShadow(rig, camera, look);
      return rig.key.shadow.camera.right;
    };
    const chosenForRig = createLightingRig(new THREE.Scene(), { shadowExtent: 8 });
    applySetLight(chosenForRig, { key: SUN });
    expect(followed(chosenForRig)).toBe(8);

    const rig = createLightingRig(new THREE.Scene());
    applySetLight(rig, { key: { ...SUN, shadowExtent: 36 } });
    expect(followed(rig)).toBe(36);
    applyLightingRig(rig, {
      ...DEFAULT_LIGHTS,
      key: { ...DEFAULT_LIGHTS.key, shadowExtent: 21 },
    });
    expect(followed(rig)).toBe(21);
    applyLightingRig(rig, DEFAULT_LIGHTS);
    expect(followed(rig)).toBeGreaterThan(21);

    applyLightingRig(chosenForRig, DEFAULT_LIGHTS);
    const byHand = createLightingRig(new THREE.Scene());
    applySetLight(byHand, { key: SUN });
    byHand.key.shadow.camera.right = 40;
    expect(followed(byHand)).toBe(40);
    for (const r of [chosenForRig, rig, byHand]) r.dispose();
  });
});

describe("holdShotLenses", () => {
  test("samples a shot again only when what the shot was sampled from changes", () => {
    const lenses = holdShotLenses();
    const keys: unknown[] = [];
    const entry = { t: 0 };
    let sampled = 0;
    const read = (shot: number, inputs: unknown[] = [keys, entry]) => {
      lenses(shot, inputs, () => {
        sampled++;
        return [];
      });
      return sampled;
    };
    expect(read(0)).toBe(1);
    expect(read(1)).toBe(2);
    expect(read(0)).toBe(2);
    expect(read(0, [[...keys], entry])).toBe(3);
    expect(read(0, [keys, { t: 0 }])).toBe(4);
  });

  test("keeps the last poses while the lens path is being dragged, and samples on release", () => {
    const lenses = holdShotLenses();
    let sampled = 0;
    const read = (keys: unknown[], dragging: boolean) =>
      lenses(
        0,
        [keys],
        () => [{ p: [++sampled, 0, 0], l: [0, 0, 0], fov: 40 }],
        dragging,
      )[0]!.p;
    expect(read([], false)).toEqual([1, 0, 0]);
    expect(read([], true)).toEqual([1, 0, 0]);
    expect(read([], true)).toEqual([1, 0, 0]);
    expect(read([], false)).toEqual([2, 0, 0]);
  });
});

describe("shotLensTimes", () => {
  test("takes every key of a short list, and caps a baked one without losing the shot's ends", () => {
    const few = [0.5, 1.01, 1.02, 2.5];
    const times = shotLensTimes(1, 2, few);
    for (const t of [1, 1.01, 1.02, 2]) expect(times).toContain(t);
    expect(times).not.toContain(2.5);
    const baked = Array.from({ length: 2000 }, (_, i) => i / 50);
    const capped = shotLensTimes(5, 30, baked);
    expect(capped.length).toBe(LENS_CAP);
    expect([capped[0], capped.at(-1)]).toEqual([5, 30]);
    for (const count of [30, 50, LENS_CAP - 1, LENS_CAP, LENS_CAP + 1]) {
      const keys = Array.from({ length: count }, (_, i) => 1 + (i + 0.5) / count);
      const taken = shotLensTimes(1, 2, keys);
      expect(taken.length).toBeLessThanOrEqual(LENS_CAP);
      expect([Math.min(...taken), Math.max(...taken)]).toEqual([1, 2]);
      if (count <= LENS_CAP - 2) for (const key of keys) expect(taken).toContain(key);
    }
  });
});
