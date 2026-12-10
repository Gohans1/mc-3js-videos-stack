import { afterEach, describe, expect, test } from "bun:test";

import * as THREE from "three";

import { applyLightingRig, applySetLight, createLightingRig, lightsAt } from "../src/lights";

describe("lighting rig lazy background capture", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  test("restores a post-init HDRI texture when scrubbing back to background: null", () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    const rig = createLightingRig(scene);
    cleanups.push(() => rig.dispose());

    const hdriTex = new THREE.Texture();
    scene.background = hdriTex;

    applyLightingRig(rig, lightsAt([{ t: 0, world: { background: "#112233" } }], 0), 0);
    expect(scene.background).toBeInstanceOf(THREE.Color);
    expect((scene.background as THREE.Color).getHexString()).toBe("112233");

    applyLightingRig(rig, lightsAt([{ t: 0, world: { background: null } }], 0), 0);
    expect(scene.background).toBe(hdriTex);
  });

  test("restores a post-init HDRI texture on dispose even after multiple background overrides", () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    const rig = createLightingRig(scene);
    cleanups.push(() => rig.dispose());

    const hdriTex = new THREE.Texture();
    scene.background = hdriTex;

    applyLightingRig(rig, lightsAt([{ t: 0, world: { background: "#112233" } }], 0), 0);
    applyLightingRig(rig, lightsAt([{ t: 0, world: { background: "#445566" } }], 0), 0);
    expect((scene.background as THREE.Color).getHexString()).toBe("445566");

    rig.dispose();
    expect(scene.background).toBe(hdriTex);
  });

  test("tracks a new external background applied between overrides via applySetLight", () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);
    const rig = createLightingRig(scene);
    cleanups.push(() => rig.dispose());

    const firstSky = new THREE.Texture();
    scene.background = firstSky;
    applySetLight(rig, { background: "#112233" });
    applySetLight(rig, { background: null });
    expect(scene.background).toBe(firstSky);

    const secondSky = new THREE.Texture();
    scene.background = secondSky;
    applySetLight(rig, { background: "#223344" });
    applySetLight(rig, { background: null });
    expect(scene.background).toBe(secondSky);
  });
});
