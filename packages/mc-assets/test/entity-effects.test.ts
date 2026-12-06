import { expect, test } from "bun:test";

import * as THREE from "three";

import { createExperienceOrb, createLightning } from "../src/entity-effects";
import type { ModelRendererApi } from "../src/model";
import { lightmap, type SkyState } from "../src/sky";

test("the 7-point orb reads the third atlas tile and repeats its colour on seek", async () => {
  const renderer: ModelRendererApi = {
    async parseBlockstate() {
      return [];
    },
    async parseItemDefinition() {
      return [];
    },
    async resolveModelData() {
      throw new Error("The orb uses a texture");
    },
    async loadModel() {
      throw new Error("The orb uses a texture");
    },
    async readTexture(path) {
      return { image: { path } };
    },
  };
  const orb = await createExperienceOrb([], 7, { renderer });
  try {
    expect(orb.sprite.material.map?.offset.toArray()).toEqual([0.5, 0.75]);
    expect(orb.sprite.material.opacity).toBeCloseTo(128 / 255);
    orb.update(0);
    const first = orb.sprite.material.color.clone();
    orb.update(0.15);
    expect(orb.sprite.material.color.equals(first)).toBe(false);
    orb.update(0);
    expect(orb.sprite.material.color.equals(first)).toBe(true);
    const sky = {
      ambientLight: [0, 0, 0],
      skyLightFactor: 0,
      skyLightColor: [0, 0, 0],
      blockLightTint: [1, 0.5, 0.25],
    } as SkyState;
    const light = new THREE.Color().setRGB(...lightmap(sky, 0, 7), THREE.SRGBColorSpace);
    orb.update(0, { sky, skyLevel: 0, blockLevel: 0 });
    expect(orb.sprite.material.color.equals(first.clone().multiply(light))).toBe(true);
  } finally {
    orb.dispose();
  }
});

test("a lightning strike exposes the same two pulse windows on playback and rewind", () => {
  const bolt = createLightning([0, 10, 0], [1, 0, 0], { at: 1, flashes: [0, 0.2] });
  try {
    for (const [t, flash] of [
      [1.2, true],
      [1.1, false],
      [1, true],
      [0.95, false],
      [1.2, true],
    ] as const) {
      expect(bolt.update(t)).toBe(flash);
      expect(bolt.mesh.visible).toBe(flash);
    }
  } finally {
    bolt.dispose();
  }
});

test("each lightning flash has four layered trunk and branch shells, and seek restores the seed", () => {
  const bolt = createLightning([0, 128, 0], [0, 0, 0], { flashes: [0, 0.2], seed: 123 });
  try {
    bolt.update(0);
    const first = bolt.mesh.geometry.getAttribute("position");
    expect(first.count).toBe(4 * (8 + 3 + 3) * 4 * 6);
    expect(bolt.mesh.material.transparent).toBe(true);
    expect(bolt.mesh.material.blending).toBe(THREE.AdditiveBlending);
    bolt.update(0.2);
    const next = bolt.mesh.geometry.getAttribute("position");
    expect(next.array).not.toEqual(first.array);
    bolt.update(0);
    expect(bolt.mesh.geometry.getAttribute("position").array).toEqual(first.array);
  } finally {
    bolt.dispose();
  }
});

test("a pulse authored at 0.3 seconds covers exactly three frames at 30 fps", () => {
  const bolt = createLightning([0, 10, 0], [0, 0, 0], { at: 0.1, flashes: [0, 0.2] });
  try {
    expect([8, 9, 10, 11, 12].map((frame) => bolt.update(frame / 30))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
  } finally {
    bolt.dispose();
  }
});

test("lightning uses the sky distances to fade additive RGB and alpha", () => {
  const mcFog = { value: new THREE.Vector4(0, 5, 20, 32) };
  const bolt = createLightning([0, 128, 0], [0, 0, 0], { sky: { fogUniforms: { mcFog } } });
  try {
    expect(bolt.mesh.material.fog).toBe(true);
    const shader = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: THREE.ShaderLib.basic.vertexShader,
      fragmentShader: THREE.ShaderLib.basic.fragmentShader,
    } as THREE.WebGLProgramParametersWithUniforms;
    bolt.mesh.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.uniforms.mcFog).toBe(mcFog);
    expect(shader.fragmentShader).toContain("gl_FragColor *= 1.0 - mcFogValue");
  } finally {
    bolt.dispose();
  }
});
