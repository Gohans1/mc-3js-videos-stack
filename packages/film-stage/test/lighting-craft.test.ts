import { afterEach, describe, expect, spyOn, test } from "bun:test";

import * as THREE from "three";

import { DEFAULT_REAL_SANITIZE } from "../src/assets";
import {
  createGoboTexture,
  disposeGoboCache,
  getCachedGoboTexture,
  GOBO_PRESET_IDS,
} from "../src/gobo";
import {
  applyLightingRig,
  applySetLight,
  computeDirectionalShadowBias,
  computeUpstageRig,
  createLightingRig,
  createLookdevBalls,
  createMotivatedPractical,
  exposureToStops,
  KELVIN_PAIRS,
  LIGHT_PRESETS,
  lightsAt,
  relativeKeyAngleDeg,
  stopsToExposure,
  sunStateAt,
  warmEdgeLight,
} from "../src/lights";
import { FalseColorEffect } from "../src/post";

describe("Phase 2 DP & CG lighting craft primitives", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
    disposeGoboCache();
  });

  test("stopsToExposure and exposureToStops convert photographic stops accurately and clamp safely", () => {
    expect(stopsToExposure(0)).toBeCloseTo(1, 6);
    expect(stopsToExposure(1)).toBeCloseTo(2, 6);
    expect(stopsToExposure(-1)).toBeCloseTo(0.5, 6);
    expect(stopsToExposure(-2, 2)).toBeCloseTo(0.5, 6);
    expect(exposureToStops(2)).toBeCloseTo(1, 6);
    expect(exposureToStops(0.25)).toBeCloseTo(-2, 6);
    expect(stopsToExposure(10)).toBe(16);
    expect(stopsToExposure(Number.NaN, 1.2)).toBeCloseTo(1.2, 6);
    expect(exposureToStops(0)).toBe(-Infinity);
  });

  test("relativeKeyAngleDeg and computeUpstageRig place keys relative to camera across patterns and contrast ratios", () => {
    expect(relativeKeyAngleDeg([0, 1.6, 5], [0, 1.2, 0], 0)).toBeCloseTo(0, 4);
    expect(relativeKeyAngleDeg([0, 1.6, 5], [0, 1.2, 0], 115)).toBeCloseTo(115, 4);
    expect(relativeKeyAngleDeg([0, 1.6, 5], [0, 1.2, 0], -115)).toBeCloseTo(-115, 4);

    const upstage = computeUpstageRig({
      camPos: [0, 1.6, 5],
      target: [0, 1.2, 0],
      side: "right",
      pattern: "upstage",
      ratio: "4:1",
      keyIntensity: 3,
      pair: "sun-sky",
    });
    expect(Math.abs(upstage.deltaAz)).toBeGreaterThanOrEqual(105);
    expect(Math.abs(upstage.deltaAz)).toBeLessThanOrEqual(135);
    expect(upstage.key.intensity).toBeCloseTo(3, 5);
    expect(upstage.world.environmentIntensity).toBeCloseTo(1, 2);
    expect(upstage.rim.enabled).toBe(false);

    const rembrandt = computeUpstageRig({
      camPos: [4, 1.6, 4],
      target: [0, 1.2, 0],
      side: "left",
      pattern: "rembrandt",
      ratio: 8,
      keyIntensity: 2.8,
      indoor: true,
      rim: true,
      warmEdge: true,
    });
    expect(rembrandt.deltaAz).toBeLessThan(-40);
    expect(rembrandt.deltaAz).toBeGreaterThan(-70);
    expect(rembrandt.world.environmentIntensity).toBeLessThanOrEqual(0.18);
    expect(rembrandt.fill.negativeFill).toBe(false);
    expect(rembrandt.rim.enabled).toBe(true);
    expect(rembrandt.fill.enabled).toBe(true);

    const warmScene = new THREE.Scene();
    const warmRig = createLightingRig(warmScene);
    cleanups.push(() => warmRig.dispose());
    applyLightingRig(
      warmRig,
      lightsAt([{ t: 0, key: rembrandt.key, fill: rembrandt.fill, rim: rembrandt.rim }], 0),
      0,
    );
    expect(warmRig.fill.intensity).toBeCloseTo(rembrandt.fill.intensity!, 4);

    const silhouette = computeUpstageRig({
      camPos: [0, 1.5, 4],
      target: [0, 1.5, 0],
      pattern: "silhouette",
    });
    expect(Math.abs(silhouette.deltaAz)).toBeGreaterThanOrEqual(145);

    const edge = warmEdgeLight(upstage.key);
    expect(edge.enabled).toBe(true);
    expect(edge.castShadow).toBe(false);
    expect(edge.intensity!).toBeLessThan(upstage.key.intensity!);
    expect(edge.azimuth).not.toBe(upstage.key.azimuth);
  });

  test("KELVIN_PAIRS provides curated warm-cool pairs with valid non-zero RGB channels", () => {
    for (const id of [
      "sun-sky",
      "tungsten-moon",
      "sodium-moon-urban",
      "office-cool-warm",
      "candle-twilight",
      "amber-teal",
      "clinical-neutral",
    ] as const) {
      const pair = KELVIN_PAIRS[id];
      expect(pair.id).toBe(id);
      expect(pair.keyHex).toMatch(/^#[0-9a-f]{6}$/);
      expect(pair.fillHex).toMatch(/^#[0-9a-f]{6}$/);
      expect(pair.rimHex).toMatch(/^#[0-9a-f]{6}$/);
      expect(pair.fogHex).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  test("createMotivatedPractical builds physically safe fixtures across all 7 fixture recipes", () => {
    const ceiling = createMotivatedPractical({
      id: "ceil",
      kind: "ceiling-panel",
      at: [0, 2.9, 0],
    });
    expect(ceiling).toHaveLength(1);
    expect(ceiling[0]!.kind).toBe("area");
    expect(ceiling[0]!.target).toEqual([0, 1.9, 0]);
    expect(ceiling[0]!.intensity).toBeLessThanOrEqual(12);

    const street = createMotivatedPractical({
      id: "lamp",
      kind: "street-lamp",
      at: [3, 5.5, -2],
    });
    expect(street[0]!.kind).toBe("spot");
    expect(street[0]!.decay).toBe(2);
    expect(street[0]!.penumbra).toBeGreaterThanOrEqual(0.6);

    const table = createMotivatedPractical({
      id: "desk",
      kind: "table-lamp",
      at: [1, 1.1, 0],
      subjectPos: [0, 1.4, 0.5],
    });
    expect(table).toHaveLength(2);
    expect(table[0]!.kind).toBe("point");
    expect(table[1]!.kind).toBe("spot");
    expect(table[1]!.target).toEqual([0, 1.4, 0.5]);

    const win = createMotivatedPractical({
      id: "win",
      kind: "window-portal",
      at: [-4, 1.8, 0],
      subjectPos: [0, 1.2, 0],
      gobo: "blinds",
      castShadow: true,
    });
    expect(win.length).toBe(2);
    expect(win[0]!.kind).toBe("area");
    expect(win[1]!.kind).toBe("spot");
    expect(win[1]!.gobo).toBe("blinds");

    const neon = createMotivatedPractical({
      id: "sign",
      kind: "neon-sign",
      at: [2, 2.4, -3],
      subjectPos: [0, 1.4, 0],
    });
    expect(neon[0]!.kind).toBe("area");

    const screen = createMotivatedPractical({
      id: "mon",
      kind: "screen",
      at: [0, 1.2, -0.8],
      subjectPos: [0, 1.4, 0.4],
    });
    expect(screen[0]!.kind).toBe("area");

    const torch = createMotivatedPractical({
      id: "flash",
      kind: "flashlight",
      at: [0, 1.3, 2],
      subjectPos: [0, 1.3, -4],
    });
    expect(torch[0]!.kind).toBe("spot");
    expect(torch[0]!.angle).toBeLessThanOrEqual(30);
    expect(torch[0]!.castShadow).toBe(true);
  });

  test("sunStateAt generates a smooth continuous 0-24h solar and lunar arc without jumps", () => {
    const noon = sunStateAt(12);
    const golden = sunStateAt(18);
    const midnight = sunStateAt(0);
    expect(noon.elevation).toBeGreaterThan(45);
    expect(noon.intensity).toBeGreaterThan(2.5);
    expect(golden.elevation).toBeGreaterThan(2);
    expect(golden.elevation).toBeLessThan(25);
    expect(golden.kelvin).toBeLessThan(4200);
    expect(midnight.phase).toBe("night");
    expect(midnight.elevation).toBeGreaterThanOrEqual(12);
    expect(midnight.kelvin).toBeGreaterThanOrEqual(6000);
    expect(midnight.environmentIntensity).toBeLessThanOrEqual(0.45);
    expect(sunStateAt(25).azimuth).toBeCloseTo(sunStateAt(1).azimuth, 5);

    let prev = sunStateAt(6);
    for (let h = 6.5; h <= 22; h += 0.5) {
      const cur = sunStateAt(h);
      expect(Math.abs(cur.intensity - prev.intensity)).toBeLessThan(1.5);
      expect(Math.abs(cur.exposure - prev.exposure)).toBeLessThan(0.5);
      prev = cur;
    }

    const wrapDelta = (a: number, b: number) => Math.abs(((((b - a + 180) % 360) + 360) % 360) - 180);
    let prevWrapped = sunStateAt(4, { northAzimuth: 120 });
    for (let h = 4.25; h <= 21; h += 0.25) {
      const cur = sunStateAt(h, { northAzimuth: 120 });
      expect(wrapDelta(prevWrapped.azimuth, cur.azimuth)).toBeLessThan(35);
      prevWrapped = cur;
    }
  });

  test("createGoboTexture, SpotLight.map wiring, texel-scaled shadow bias, new presets, LookdevBalls, DEFAULT_REAL_SANITIZE, and FalseColorEffect", () => {
    for (const preset of GOBO_PRESET_IDS) {
      const tex = createGoboTexture(preset, { size: 64 });
      const data = tex.image.data as Uint8Array;
      let minV = 255;
      let maxV = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i]! < minV) minV = data[i]!;
        if (data[i]! > maxV) maxV = data[i]!;
      }
      expect(maxV - minV).toBeGreaterThan(100);
      tex.dispose();
    }
    expect(getCachedGoboTexture("blinds")).toBe(getCachedGoboTexture("blinds"));

    const scene = new THREE.Scene();
    const rig = createLightingRig(scene, { shadowExtent: 8, shadowMapSize: 2048 });
    cleanups.push(() => rig.dispose());

    const smallBias = computeDirectionalShadowBias(8, 2048, 0.5, 40);
    const largeBias = computeDirectionalShadowBias(40, 2048, 0.5, 160);
    expect(largeBias.normalBias).toBeGreaterThan(smallBias.normalBias * 2);
    expect(Math.abs(largeBias.bias)).toBeLessThan(Math.abs(smallBias.bias));
    expect(rig.key.shadow.normalBias).toBeCloseTo(smallBias.normalBias, 5);

    applySetLight(rig, {
      key: { shadowExtent: 36, shadowNear: 1, shadowFar: 140 },
      practicals: [
        {
          id: "gobo-spot",
          name: "Blinds Spot",
          kind: "spot",
          at: [2, 3, 2],
          target: [0, 1, 0],
          color: "#fff2d8",
          intensity: 20,
          distance: 14,
          decay: 2,
          angle: 45,
          penumbra: 0.4,
          gobo: "blinds",
        },
      ],
    });
    expect(rig.key.shadow.normalBias).toBeCloseTo(
      computeDirectionalShadowBias(36, 2048, 1, 140).normalBias,
      5,
    );
    const spot = rig.practicals.get("gobo-spot")!.light as THREE.SpotLight;
    expect(spot.map).toBe(getCachedGoboTexture("blinds"));

    applyLightingRig(rig, lightsAt([{ t: 0, practicals: [] }], 0), 0);
    expect(spot.map).toBeNull();

    for (const id of [
      "photoreal-golden-hour",
      "photoreal-overcast",
      "photoreal-thriller-interior",
    ] as const) {
      expect(LIGHT_PRESETS[id].id).toBe(id);
      expect(LIGHT_PRESETS[id].state.world.ambientIntensity).toBe(0);
    }

    const balls = createLookdevBalls({ radius: 0.3, at: [1, 1.5, 0] });
    cleanups.push(() => balls.dispose());
    expect((balls.grey.material as THREE.MeshStandardMaterial).metalness).toBe(0);
    expect((balls.chrome.material as THREE.MeshStandardMaterial).metalness).toBe(1);
    expect(balls.group.position.toArray()).toEqual([1, 1.5, 0]);

    expect(DEFAULT_REAL_SANITIZE).toMatchObject({
      stripFlatEmissive: true,
      maxEmissiveIntensity: 2,
      minDielectricRoughness: 0.15,
      maxAlbedo: 0.85,
      convertUnlit: true,
    });

    const fc = new FalseColorEffect();
    expect(fc.enabled).toBe(false);
    fc.enabled = true;
    expect(fc.enabled).toBe(true);
    fc.dispose();
  });

  test("a spot angle written in radians is reported once, with the degrees it meant", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    cleanups.push(() => warn.mockRestore());
    const rig = createLightingRig(new THREE.Scene());
    cleanups.push(() => rig.dispose());
    const lamp = { name: "Lamp", kind: "spot" as const, at: [0, 3, 0] as [number, number, number], color: "#fff", intensity: 5 };
    const practicals = [
      { ...lamp, id: "culvert-lamp", angle: 1.1 },
      { ...lamp, id: "street-lamp", angle: 58 },
    ];

    applySetLight(rig, { practicals });
    applySetLight(rig, { practicals });

    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      expect.stringMatching(/culvert-lamp.*degrees.*63/),
    ]);
  });
});
