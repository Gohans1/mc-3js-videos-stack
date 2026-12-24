import { describe, expect, test } from "bun:test";

import * as THREE from "three/webgpu";

import {
  AnamorphicStreakEffect,
  BLOOM_PREFILTER_DEFAULT_CAP,
  bloomPrefilterCap,
  LensFlareEffect,
} from "../src/post-glow";
import { RainGlassEffect } from "../src/post-lens";
import {
  computeBlindProjectedHalfY,
  ContactShadowEffect,
  MAX_FOG_ROOMS,
  VolumetricFogPass,
} from "../src/post-optics";
import { emptyTexture, ScreenView, TargetPool, textureSlot } from "../src/screen-effect";

const BLINDS = {
  windowOrigin: [-3.3, 2.4, -0.9],
  windowNormal: [1, 0, 0],
  windowSize: [4.4, 2.75],
  pitch: 0.08,
  slatDepth: 0.025,
  slatThickness: 0.0008,
  tiltRad: 0.55,
  slatCount: 20,
  roomBounds: { min: [-3.3, 0, -3.8], max: [4, 4.45, 2.8] },
} as const;

describe("volumetric fog", () => {
  test("rooms are clamped to eight, corners are sorted, and broken numbers fall back", () => {
    const fog = new VolumetricFogPass(new ScreenView(), { intensity: 0.7, density: 0.05 });
    const { settings } = fog;
    const room = (i: number) => {
      const [low, high] =
        i < 4
          ? [settings.roomsLowA, settings.roomsHighA]
          : [settings.roomsLowB, settings.roomsHighB];
      const at = (i % 4) * 4;
      return [low, high].map(({ value }) => value.elements.slice(at, at + 4));
    };
    expect(MAX_FOG_ROOMS).toBe(8);
    expect(settings.roomCount.value).toBe(0);

    fog.setRoomBounds({ min: [-2, 0, -2], max: [2, 3, 2] });
    expect(settings.boundsEnabled.value).toBe(1);
    expect(settings.boundsHigh.value.toArray()).toEqual([2, 3, 2]);
    fog.setRoomBounds(null);
    expect(settings.boundsEnabled.value).toBe(0);

    fog.setRooms(
      Array.from({ length: 12 }, (_, i) => ({
        min: [i + 2, 3, 4] as const,
        max: [i, 0, -4] as const,
        densityScale: i === 0 ? 0.8 : 1.5,
      })),
    );
    expect(settings.roomCount.value).toBe(8);
    expect(room(0)).toEqual([
      [0, 0, -4, 0.8],
      [2, 3, 4, 0],
    ]);
    expect(room(5)).toEqual([
      [5, 0, -4, 1.5],
      [7, 3, 4, 0],
    ]);

    fog.setRooms([{ min: [Number.NaN, 0, -1], max: [3, Number.NaN, 2], densityScale: Number.NaN }]);
    expect(settings.roomCount.value).toBe(1);
    expect(room(0)).toEqual([
      [0, 0, -1, 1],
      [3, 0, 2, 0],
    ]);

    fog.setRooms([]);
    expect(settings.roomCount.value).toBe(0);
    fog.dispose();
  });

  test("albedo, sun depth, blinds and spotlight reach the march, and slats follow the sun", () => {
    const fog = new VolumetricFogPass(new ScreenView(), {
      intensity: 0.6,
      density: 0.04,
      scatteringAlbedo: 0.72,
      spotlight: { position: [1, 4, 2], direction: [0, -1, 0], radius: 14, intensity: 2 },
    });
    const { settings } = fog;
    expect(fog.scatteringAlbedo).toBeCloseTo(0.72, 5);
    fog.scatteringAlbedo = 0.55;
    expect(fog.scatteringAlbedo).toBeCloseTo(0.55, 5);

    const depth = new THREE.DataTexture(new Uint8Array(4), 1, 1);
    let freed = 0;
    depth.addEventListener("dispose", () => freed++);
    fog.setShadowMap(depth, new THREE.Matrix4(), 0.002);
    fog.setVenetianBlinds(BLINDS);
    const before = settings.blindHalfHeight.value;
    fog.setSunDirection([0.1, 0.96, 0.25]);
    expect(settings.blindHalfHeight.value).not.toBeCloseTo(before, 4);
    expect(settings.hasSolarDepth.value).toBe(1);
    expect(settings.blindEnabled.value).toBe(1);
    expect(settings.spotEnabled.value).toBe(1);
    fog.dispose();
    expect(freed).toBe(0);
    depth.dispose();
  });

  test("a slat's shadow is the same behind every wall it can hang on", () => {
    const half = (tilt: number, sun: THREE.Vector3Tuple, wall: THREE.Vector3Tuple) =>
      computeBlindProjectedHalfY(0.025, 0.0008, tilt, sun, wall);
    const flat = half(0, [-1, 0.47, -0.27], [1, 0, 0]);
    expect(flat).toBeGreaterThan(0.005);
    expect(half(-0.55, [-1, 0.47, -0.27], [1, 0, 0])).toBeGreaterThan(flat);

    const east = half(0.4, [-0.866, 0.5, 0], [1, 0, 0]);
    expect(half(0.4, [0.866, 0.5, 0], [-1, 0, 0])).toBeCloseTo(east, 5);
    expect(half(0.4, [0, 0.5, -0.866], [0, 0, 1])).toBeCloseTo(east, 5);
    expect(half(0.4, [0, 0.5, 0.866], [0, 0, -1])).toBeCloseTo(east, 5);
    const turned = half(0.4, [-0.866, 0.5, 0.015], [0.99985, 0, -0.017]);
    expect(Math.abs(turned - east)).toBeLessThan(1e-3);
  });
});

test("a lamp that was just moved gives fog and contact shadows its new direction", () => {
  const sun = new THREE.DirectionalLight();
  sun.position.set(0, 10, 0);
  sun.updateMatrixWorld();
  sun.position.set(10, 0, 0);
  const contact = new ContactShadowEffect(textureSlot(), { intensity: 0.5 });
  expect(contact.active).toBe(false);
  contact.setSunDirection(sun);
  expect(contact.active).toBe(true);
  expect(contact.sunDirection!.x).toBeCloseTo(1, 4);
  const fog = new VolumetricFogPass(new ScreenView(), { intensity: 0.4, density: 0.02 });
  fog.setSunDirection(sun);
  expect(fog.settings.sunDirection.value.x).toBeCloseTo(1, 4);
  fog.dispose();
});

test("rain on glass keeps its extras off by default and clamps them", () => {
  const plain = new RainGlassEffect();
  expect([plain.bevelDispersion, plain.rimSplash, plain.snellDroplets]).toEqual([0, 0, 0]);
  expect(plain.sprayExposureSec).toBeCloseTo(0.011, 5);
  plain.snellDroplets = 5;
  expect(plain.snellDroplets).toBe(2);
  plain.snellDroplets = -1;
  expect(plain.snellDroplets).toBe(0);
  const rich = new RainGlassEffect({ bevelDispersion: 0.85, rimSplash: 0.9, snellDroplets: 0.7 });
  expect([rich.bevelDispersion, rich.rimSplash, rich.snellDroplets]).toEqual([0.85, 0.9, 0.7]);
});

test("the bloom prefilter caps very bright light and drops dark light", () => {
  expect(BLOOM_PREFILTER_DEFAULT_CAP).toBe(0.55);
  for (const channel of bloomPrefilterCap([10, 10, 10], 1.3, 0.6, 0.55))
    expect(channel).toBeCloseTo(0.55, 5);
  expect(bloomPrefilterCap([0.2, 0.2, 0.2], 1.3, 0.6, 0.55)[0]).toBeCloseTo(0, 5);
});

test("glow effects rest at zero strength and wake at once", () => {
  for (const effect of [new LensFlareEffect(), new AnamorphicStreakEffect()]) {
    effect.intensity = 0;
    expect(effect.active).toBe(false);
    effect.intensity = 0.4;
    expect(effect.active).toBe(true);
    effect.dispose();
  }
});

test("the target pool reuses what fits, frees what a frame did not use, and refuses strangers", () => {
  const pool = new TargetPool();
  const freed: THREE.RenderTarget[] = [];
  const take = (...args: Parameters<TargetPool["take"]>) => {
    const target = pool.take(...args);
    if (!target.hasEventListener("dispose", onFree)) target.addEventListener("dispose", onFree);
    return target;
  };
  const onFree = ({ target }: { target: unknown }) => void freed.push(target as THREE.RenderTarget);

  const full = take(640, 360);
  const half = take(320, 180);
  expect([full.depthBuffer, full.texture.type]).toEqual([false, THREE.HalfFloatType]);
  expect(take(640, 360)).not.toBe(full);
  expect(pool.size).toBe(3);
  pool.give(half);
  expect(take(320, 180, { type: THREE.FloatType })).not.toBe(half);
  expect(take(320.7, 180.2)).toBe(half);
  pool.give(half);
  pool.give(full);
  pool.endFrame();
  expect(freed).toEqual([]);

  expect(take(640, 360)).toBe(full);
  pool.give(full);
  pool.endFrame();
  expect(freed).toEqual([half]);
  expect(() => pool.give(half)).toThrow(/did not come from the pool/);

  pool.dispose();
  expect(pool.size).toBe(0);
  expect(freed).toHaveLength(4);
  pool.dispose();
  expect(freed).toHaveLength(4);
  expect(emptyTexture().image.width).toBe(1);
});
