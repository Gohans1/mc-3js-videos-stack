import { afterEach, describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  applyLightingRig,
  applySetLight,
  createLightingRig,
  DEFAULT_LIGHTS,
  LIGHT_PRESETS,
  type LightKey,
  lightsAt,
  type LightsDoc,
} from "../src/lights";

describe("Photoreal lighting: area practicals, per-key exposure, environmentIntensity, and presets", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  test("interpolates area practical width, height, target, fade-in/out, and per-key exposure across keys and cuts", () => {
    expect(DEFAULT_LIGHTS.exposure).toBe(1);
    const doc: LightsDoc = {
      keys: [
        {
          t: 0,
          exposure: 0.6,
          practicals: [
            {
              id: "panel-a",
              name: "Ceiling Panel",
              kind: "area",
              at: [0, 3, 0],
              target: [0, 0, 0],
              color: "#fff0d8",
              intensity: 2,
              width: 2,
              height: 1,
            },
          ],
        },
        {
          t: 2,
          ease: "linear",
          exposure: 1.4,
          practicals: [
            {
              id: "panel-a",
              name: "Ceiling Panel",
              kind: "area",
              at: [2, 3, 0],
              target: [2, 0, 0],
              color: "#fff0d8",
              intensity: 6,
              width: 4,
              height: 3,
            },
            {
              id: "panel-b",
              name: "Window Bounce",
              kind: "area",
              at: [-2, 2, 0],
              color: "#d8ecff",
              intensity: 4,
              width: 1.5,
              height: 2.5,
            },
          ],
        },
        {
          t: 4,
          cut: true,
          exposure: 2.2,
          practicals: [],
        },
      ],
    };

    const mid = lightsAt(doc, 1);
    expect(mid.exposure).toBeCloseTo(1, 5);
    const panelA = mid.practicals.find((p) => p.id === "panel-a");
    const panelB = mid.practicals.find((p) => p.id === "panel-b");
    expect(panelA?.kind).toBe("area");
    expect(panelA?.width).toBeCloseTo(3, 5);
    expect(panelA?.height).toBeCloseTo(2, 5);
    expect(panelA?.intensity).toBeCloseTo(4, 5);
    expect(panelA?.at).toEqual([1, 3, 0]);
    expect(panelA?.target).toEqual([1, 0, 0]);
    expect(panelA?.distance).toBe(0);
    expect(panelA?.decay).toBe(2);
    expect(panelB?.kind).toBe("area");
    expect(panelB?.intensity).toBeCloseTo(2, 5);
    expect(panelB?.width).toBeCloseTo(1.5, 5);
    expect(panelB?.height).toBeCloseTo(2.5, 5);

    expect(lightsAt(doc, 3.999).exposure).toBeCloseTo(1.4, 5);
    expect(lightsAt(doc, 4).exposure).toBeCloseTo(2.2, 5);

    const overshoot: LightKey[] = [
      { t: 0, exposure: 0.2 },
      { t: 2, ease: [0.6, -1.5, 0.4, 2.5], exposure: 16 },
    ];
    for (const s of [0.25, 1, 1.75]) {
      const ev = lightsAt(overshoot, s).exposure;
      expect(ev >= 0 && ev <= 16).toBe(true);
    }
  });

  test("interpolates world.environmentIntensity, keeps AmbientLight at zero, and exposes calibrated photoreal presets", () => {
    const doc: LightsDoc = {
      keys: [
        { t: 0, world: { ambientIntensity: 0.5, environmentIntensity: 0.1 } },
        { t: 2, ease: "linear", world: { ambientIntensity: 0.5, environmentIntensity: 0.9 } },
      ],
    };
    const mid = lightsAt(doc, 1);
    expect(mid.world.environmentIntensity).toBeCloseTo(0.5, 5);

    const scene = new THREE.Scene();
    const rig = createLightingRig(scene);
    cleanups.push(() => rig.dispose());
    applyLightingRig(rig, mid, 1);
    expect(scene.environmentIntensity).toBeCloseTo(0.5, 5);
    expect(rig.ambient.intensity).toBe(0);

    for (const id of [
      "photoreal-sunlit",
      "photoreal-office",
      "photoreal-corridor",
      "photoreal-night-street",
    ] as const) {
      const preset = LIGHT_PRESETS[id];
      expect(preset.id).toBe(id);
      expect(preset.state.exposure).toBe(1);
      expect(preset.state.fill.enabled).toBe(false);
      expect(preset.state.rim.enabled).toBe(false);
      expect(preset.state.world.ambientIntensity).toBe(0);
      expect(typeof preset.state.world.environmentIntensity).toBe("number");
    }
    expect(LIGHT_PRESETS["photoreal-office"].state.world.environmentIntensity).toBeLessThanOrEqual(
      0.2,
    );
    expect(
      LIGHT_PRESETS["photoreal-corridor"].state.world.environmentIntensity,
    ).toBeLessThanOrEqual(0.15);
    expect(
      LIGHT_PRESETS["photoreal-sunlit"].state.world.environmentIntensity,
    ).toBeGreaterThanOrEqual(0.85);
  });

  test("pools area practicals as RectAreaLight without shadow errors, aims downward by default, and disposes cleanly", () => {
    const scene = new THREE.Scene();
    const rig = createLightingRig(scene);
    cleanups.push(() => rig.dispose());
    let removed = 0;
    const origRemove = scene.remove.bind(scene);
    scene.remove = ((...args: THREE.Object3D[]) => (
      removed++,
      origRemove(...args)
    )) as typeof scene.remove;

    const sample = lightsAt(
      [
        {
          t: 0,
          exposure: 0.75,
          practicals: [
            {
              id: "ceil-1",
              name: "Office Panel",
              kind: "area",
              at: [1, 2.9, -2],
              color: "#fff5e6",
              intensity: 4.5,
              width: 2.4,
              height: 1.2,
              castShadow: true,
            },
            {
              id: "win-1",
              name: "Window Fill",
              kind: "area",
              at: [-4, 1.8, 0],
              target: [0, 1.2, 0],
              color: "#dceeff",
              intensity: 3.2,
              width: 1.8,
              height: 2.2,
              flicker: { rate: 6, amount: 0.2, seed: 4 },
            },
          ],
        },
      ],
      0,
    );

    const fakeRenderer = { toneMappingExposure: 1 } as THREE.WebGLRenderer;
    applyLightingRig(rig, sample, 0.5, { renderer: fakeRenderer });
    expect(fakeRenderer.toneMappingExposure).toBeCloseTo(0.75, 5);

    const areaCount = () => scene.children.filter((c) => c instanceof THREE.RectAreaLight).length;
    const visibleAreaCount = () =>
      scene.children.filter((c) => c instanceof THREE.RectAreaLight && c.visible).length;
    expect(areaCount()).toBe(4);
    expect(visibleAreaCount()).toBe(2);
    const ceil = rig.practicals.get("ceil-1")?.light as THREE.RectAreaLight;
    const win = rig.practicals.get("win-1")?.light as THREE.RectAreaLight;
    expect(ceil).toBeInstanceOf(THREE.RectAreaLight);
    expect(win).toBeInstanceOf(THREE.RectAreaLight);
    expect([ceil.name, win.name]).toEqual(["ceil-1", "win-1"]);
    expect([ceil.width, ceil.height, ceil.intensity]).toEqual([2.4, 1.2, 4.5]);
    expect(new THREE.Vector3(0, 0, -1).applyQuaternion(ceil.quaternion).y).toBeCloseTo(-1, 5);
    const winAim = new THREE.Vector3(0, 0, -1).applyQuaternion(win.quaternion);
    expect(winAim.x).toBeGreaterThan(0.95);
    expect(win.intensity).toBeGreaterThan(0);

    applyLightingRig(rig, lightsAt([{ t: 0, practicals: [] }], 0), 0);
    expect([rig.practicals.size, removed, ceil.intensity, win.intensity]).toEqual([0, 0, 0, 0]);
    expect([ceil.name, win.name]).toEqual(["", ""]);
    expect(areaCount()).toBe(4);
    expect(visibleAreaCount()).toBe(0);

    applySetLight(
      rig,
      {
        exposure: 1.35,
        practicals: [
          {
            id: "ceil-reused",
            name: "Reused Panel",
            kind: "area",
            at: [0, -2, 0],
            target: [0, -2, 0],
            color: "#ffffff",
            intensity: 5,
            distance: 0,
            decay: 2,
            width: 3,
            height: 1.5,
          },
        ],
      },
      [0, 1, 0],
      undefined,
      { renderer: fakeRenderer },
    );
    expect(fakeRenderer.toneMappingExposure).toBeCloseTo(1.35, 5);
    const reused = rig.practicals.get("ceil-reused")?.light as THREE.RectAreaLight;
    expect(reused.name).toBe("ceil-reused");
    expect(reused.visible).toBe(true);
    expect(visibleAreaCount()).toBe(1);
    expect(reused === ceil || reused === win || scene.children.includes(reused)).toBe(true);
    expect(areaCount()).toBe(4);
    expect([reused.width, reused.height]).toEqual([3, 1.5]);
    expect(new THREE.Vector3(0, 0, -1).applyQuaternion(reused.quaternion).y).toBeCloseTo(-1, 5);

    rig.dispose();
    expect(areaCount()).toBe(0);
  });

  test("restores scene.environmentIntensity on seek-back to undefined and dispose without mutating untouched scenes", () => {
    const scene = new THREE.Scene();
    scene.environmentIntensity = 0.85;
    const rig = createLightingRig(scene);
    cleanups.push(() => rig.dispose());

    const doc: LightsDoc = {
      keys: [
        { t: 0, world: { ambientIntensity: 0 } },
        { t: 2, cut: true, world: { ambientIntensity: 0, environmentIntensity: 0.14 } },
      ],
    };

    applyLightingRig(rig, lightsAt(doc, 0), 0);
    expect(scene.environmentIntensity).toBeCloseTo(0.85, 5);

    applyLightingRig(rig, lightsAt(doc, 2), 2);
    expect(scene.environmentIntensity).toBeCloseTo(0.14, 5);

    applyLightingRig(rig, lightsAt(doc, 0), 0);
    expect(scene.environmentIntensity).toBeCloseTo(0.85, 5);

    applyLightingRig(rig, lightsAt(doc, 2), 2);
    expect(scene.environmentIntensity).toBeCloseTo(0.14, 5);
    rig.dispose();
    expect(scene.environmentIntensity).toBeCloseTo(0.85, 5);

    const expScene = new THREE.Scene();
    const expRig = createLightingRig(expScene);
    cleanups.push(() => expRig.dispose());
    const fakeRenderer = { toneMappingExposure: 1.2 } as THREE.WebGLRenderer;
    applySetLight(expRig, { key: { intensity: 2 } }, [0, 1, 0], undefined, {
      renderer: fakeRenderer,
    });
    expect(fakeRenderer.toneMappingExposure).toBeCloseTo(1.2, 5);
    applySetLight(expRig, { exposure: 0.6 }, [0, 1, 0], undefined, { renderer: fakeRenderer });
    expect(fakeRenderer.toneMappingExposure).toBeCloseTo(0.6, 5);
    applySetLight(expRig, { key: { intensity: 2 } }, [0, 1, 0], undefined, {
      renderer: fakeRenderer,
    });
    expect(fakeRenderer.toneMappingExposure).toBeCloseTo(1.2, 5);
    applySetLight(expRig, { exposure: 0.7 }, [0, 1, 0], undefined, { renderer: fakeRenderer });
    expRig.dispose();
    expect(fakeRenderer.toneMappingExposure).toBeCloseTo(1.2, 5);
  });
});
