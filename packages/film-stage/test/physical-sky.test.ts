import { describe, expect, spyOn, test } from "bun:test";

import * as THREE from "three";

import { createPhysicalSkyEnvironment, mixOklabHex, sunStateAt } from "../src/lights";

const hexToRgb = (hex: string): [number, number, number] => {
  const c = hex.replace("#", "");
  return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
};

describe("createPhysicalSkyEnvironment & mixOklabHex", () => {
  test("createPhysicalSkyEnvironment bakes physical sky + optional clouds via PMREM and frees temporary GPU resources", () => {
    const fakeEnv = new THREE.Texture();
    let capturedScene: THREE.Scene | null = null;
    let pmremDisposed = 0;
    let targetDisposed = 0;

    const fromSceneSpy = spyOn(THREE.PMREMGenerator.prototype, "fromScene").mockImplementation(
      (s) => {
        capturedScene = s;
        return {
          texture: fakeEnv,
          dispose: () => targetDisposed++,
        } as unknown as THREE.WebGLRenderTarget;
      },
    );
    const disposeSpy = spyOn(THREE.PMREMGenerator.prototype, "dispose").mockImplementation(() => {
      pmremDisposed++;
    });

    try {
      const env = createPhysicalSkyEnvironment(
        {} as THREE.WebGLRenderer,
        { preset: "golden-hour", size: 128 },
        { preset: "golden-cumulus", time: 3.5 },
      );
      expect(env.texture).toBe(fakeEnv);
      expect(pmremDisposed).toBe(1);
      expect(targetDisposed).toBe(0);
      expect(capturedScene!.children.length).toBe(0);

      env.dispose();
      env.dispose();
      expect(targetDisposed).toBe(1);
    } finally {
      fromSceneSpy.mockRestore();
      disposeSpy.mockRestore();
    }
  });

  test("mixOklabHex matches exact endpoints and avoids muddy grey midpoints on complementary and sky colors", () => {
    expect(mixOklabHex("#e8a878", "#1f2e45", 0)).toBe("#e8a878");
    expect(mixOklabHex("#e8a878", "#1f2e45", 1)).toBe("#1f2e45");
    expect(mixOklabHex("#e8a878", "#1f2e45", -0.5)).toBe("#e8a878");
    expect(mixOklabHex("#e8a878", "#1f2e45", 2)).toBe("#1f2e45");
    expect(mixOklabHex("#f00", "#00f", 0)).toBe("#ff0000");

    const midComp = hexToRgb(mixOklabHex("#0000ff", "#ffff00", 0.5));
    const chromaSpan = Math.max(...midComp) - Math.min(...midComp);
    expect(chromaSpan).toBeGreaterThan(25);

    const dawn = sunStateAt(6.2);
    const dusk = sunStateAt(19.5);
    expect(dawn.skyColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(dusk.fogColor).toMatch(/^#[0-9a-f]{6}$/);
    expect(dawn.skyColor).not.toBe(dusk.skyColor);
  });
});
