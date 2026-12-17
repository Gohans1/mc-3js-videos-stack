import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { createStainedGlassLight } from "../src/gobo";
import { configureShadowLight, createSplitShadowRig } from "../src/shadows";

type ShadowWithPass = THREE.LightShadow & {
  mapPass?: THREE.WebGLRenderTarget | null;
};

function countDisposes(target: THREE.EventDispatcher): () => number {
  let count = 0;
  target.addEventListener("dispose", () => void count++);
  return () => count;
}

function attachShadowTargets(shadow: THREE.LightShadow, size: number) {
  const withPass = shadow as ShadowWithPass;
  const map = new THREE.WebGLRenderTarget(size, size);
  const mapDepth = new THREE.DepthTexture(size, size);
  map.depthTexture = mapDepth;
  const mapPass = new THREE.WebGLRenderTarget(size, size);
  const passDepth = new THREE.DepthTexture(size, size);
  mapPass.depthTexture = passDepth;
  shadow.map = map;
  withPass.mapPass = mapPass;
  return {
    shadow: withPass,
    map,
    mapDepth,
    mapPass,
    passDepth,
    counts: () =>
      [map, mapDepth, mapPass, passDepth].map((t) => {
        return counters.get(t)!();
      }),
  };
}

const counters = new WeakMap<THREE.EventDispatcher, () => number>();

function trackShadowTargets(shadow: THREE.LightShadow, size: number) {
  const attached = attachShadowTargets(shadow, size);
  for (const res of [attached.map, attached.mapDepth, attached.mapPass, attached.passDepth]) {
    counters.set(res, countDisposes(res));
  }
  return attached;
}

describe("Wave-18 film-stage shadow render-target disposal fixes", () => {
  test("createSplitShadowRig.dispose single-disposes map, mapPass, and depthTextures and nulls both targets idempotently", () => {
    const scene = new THREE.Scene();
    const rig = createSplitShadowRig({
      scene,
      dynamicMapSize: 512,
      staticMapSize: 1024,
    });

    expect(rig.dynamicLight.parent).toBe(scene);
    expect(rig.staticLight.parent).toBe(scene);

    const dyn = trackShadowTargets(rig.dynamicLight.shadow, 512);
    const stat = trackShadowTargets(rig.staticLight.shadow, 1024);

    rig.dispose();

    expect(dyn.counts()).toEqual([1, 1, 1, 1]);
    expect(stat.counts()).toEqual([1, 1, 1, 1]);
    expect([dyn.shadow.map, dyn.shadow.mapPass]).toEqual([null, null]);
    expect([stat.shadow.map, stat.shadow.mapPass]).toEqual([null, null]);
    expect([dyn.map.depthTexture, dyn.mapPass.depthTexture]).toEqual([null, null]);
    expect([stat.map.depthTexture, stat.mapPass.depthTexture]).toEqual([null, null]);
    expect([
      rig.dynamicLight.parent,
      rig.dynamicLight.target.parent,
      rig.staticLight.parent,
      rig.staticLight.target.parent,
    ]).toEqual([null, null, null, null]);

    rig.dispose();
    rig.dynamicLight.dispose();
    rig.staticLight.dispose();

    expect(dyn.counts()).toEqual([1, 1, 1, 1]);
    expect(stat.counts()).toEqual([1, 1, 1, 1]);
  });

  test("configureShadowLight preserves matching shadow targets and disposes mismatched map or mapPass cleanly", () => {
    const light = new THREE.DirectionalLight(0xffffff, 2);
    configureShadowLight(light, { mapSize: 512 });

    const initial = trackShadowTargets(light.shadow, 512);
    configureShadowLight(light, { mapSize: 512 });
    expect(initial.counts()).toEqual([0, 0, 0, 0]);
    expect(light.shadow.map).toBe(initial.map);
    expect(initial.shadow.mapPass).toBe(initial.mapPass);

    const wrongPass = new THREE.WebGLRenderTarget(256, 256);
    const wrongPassDepth = new THREE.DepthTexture(256, 256);
    wrongPass.depthTexture = wrongPassDepth;
    const wrongPassCounts = [wrongPass, wrongPassDepth].map(countDisposes);
    initial.shadow.mapPass = wrongPass;

    configureShadowLight(light, { mapSize: 512 });
    expect(wrongPassCounts.map((fn) => fn())).toEqual([1, 1]);
    expect(wrongPass.depthTexture).toBeNull();
    expect(initial.shadow.mapPass).toBeNull();
    expect(light.shadow.map).toBe(initial.map);
    expect(initial.counts()).toEqual([0, 0, 0, 0]);

    initial.shadow.mapPass = initial.mapPass;
    configureShadowLight(light, { mapSize: 1024 });
    expect(initial.counts()).toEqual([1, 1, 1, 1]);
    expect([light.shadow.map, initial.shadow.mapPass]).toEqual([null, null]);
    expect([initial.map.depthTexture, initial.mapPass.depthTexture]).toEqual([null, null]);

    light.dispose();
    expect(initial.counts()).toEqual([1, 1, 1, 1]);
  });

  test("createStainedGlassLight.dispose single-disposes spot and bounce shadow targets and nulls map/mapPass", () => {
    const scene = new THREE.Scene();
    const stained = createStainedGlassLight({ size: 32, shadowMapSize: 256 });
    scene.add(stained.group);

    const spotShadow = trackShadowTargets(stained.light.shadow, 256);
    const bounceShadow = trackShadowTargets(stained.bounceLight.shadow, 128);
    const ownedCounts = [stained.pane.geometry, stained.material, stained.texture].map(
      countDisposes,
    );

    stained.dispose();

    expect(spotShadow.counts()).toEqual([1, 1, 1, 1]);
    expect(bounceShadow.counts()).toEqual([1, 1, 1, 1]);
    expect(ownedCounts.map((fn) => fn())).toEqual([1, 1, 1]);
    expect([spotShadow.shadow.map, spotShadow.shadow.mapPass]).toEqual([null, null]);
    expect([bounceShadow.shadow.map, bounceShadow.shadow.mapPass]).toEqual([null, null]);
    expect([spotShadow.map.depthTexture, spotShadow.mapPass.depthTexture]).toEqual([null, null]);
    expect(stained.group.parent).toBeNull();

    stained.dispose();
    stained.light.dispose();
    stained.bounceLight.dispose();

    expect(spotShadow.counts()).toEqual([1, 1, 1, 1]);
    expect(bounceShadow.counts()).toEqual([1, 1, 1, 1]);
    expect(ownedCounts.map((fn) => fn())).toEqual([1, 1, 1]);
  });
});
