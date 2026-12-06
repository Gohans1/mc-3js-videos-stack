import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as THREE from "three";

import {
  applyLightingRig,
  applySetLight,
  createAreaLight,
  createEnvironment,
  createGodraysPass,
  createLightingRig,
  DEFAULT_LIGHTS,
  kelvinToHex,
  LIGHT_PRESETS,
  type LightKey,
  lightsAt,
  type LightsDoc,
  loadHDREnvironment,
  practicalIntensityAt,
  resolveLightKeys,
} from "../src/lights";

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

describe("kelvinToHex & architectural metadata boundary", () => {
  test("kelvinToHex maps warm tungsten below 3200K, neutral daylight, and cool sky above 6500K with clamping", () => {
    const [cr, cg, cb] = hexToRgb(kelvinToHex(1900));
    expect(cr).toBeGreaterThan(cg);
    expect(cg).toBeGreaterThan(cb);
    const [dr, dg, db] = hexToRgb(kelvinToHex(6500));
    expect(Math.max(Math.abs(dr - dg), Math.abs(dg - db))).toBeLessThan(20);
    const [br, , bb] = hexToRgb(kelvinToHex(10000));
    expect(bb).toBeGreaterThan(br);
    expect(kelvinToHex(100)).toBe(kelvinToHex(1000));
    expect(kelvinToHex(100000)).toBe(kelvinToHex(40000));
  });

  test("lights-meta and camera-meta import zero Three.js or postprocessing modules", () => {
    const transpiler = new Bun.Transpiler({ loader: "ts" });
    for (const rel of ["../src/lights-meta.ts", "../src/camera-meta.ts"]) {
      const code = readFileSync(join(import.meta.dir, rel), "utf8");
      const specs = transpiler.scanImports(code).map((imp) => imp.path);
      for (const forbidden of ["three", "three-good-godrays", "postprocessing"]) {
        expect(specs.some((p) => p === forbidden || p.startsWith(`${forbidden}/`))).toBe(false);
      }
    }
  });
});

describe("lightsAt interpolation, cuts, practicals, and determinism", () => {
  test("interpolates intensity, shortest-path azimuth wrapping, linear RGB, cuts, and practical ids", () => {
    expect(lightsAt(undefined, 2.5)).toEqual(DEFAULT_LIGHTS);
    expect(lightsAt([], 2.5)).toEqual(DEFAULT_LIGHTS);

    const doc: LightsDoc = {
      target: [3.5, 1.5, 3.5],
      keys: [
        {
          t: 0,
          key: { color: "#ff0000", intensity: 1, azimuth: 350, elevation: 20, shadowRadius: 2 },
          fog: { mode: "linear", color: "#000000", near: 10, far: 30, density: 0 },
          practicals: [
            {
              id: "torch",
              kind: "point",
              at: [1, 2, 1],
              color: "#ff9933",
              intensity: 4,
              distance: 8,
              decay: 2,
            },
          ],
        },
        {
          t: 2,
          ease: "linear",
          key: { color: "#0000ff", intensity: 3, azimuth: 10, elevation: 60, shadowRadius: 6 },
          fog: { mode: "linear", color: "#ffffff", near: 20, far: 50, density: 0 },
          practicals: [
            {
              id: "torch",
              kind: "point",
              at: [1, 4, 1],
              color: "#ff9933",
              intensity: 8,
              distance: 8,
              decay: 2,
            },
            {
              id: "desk",
              kind: "spot",
              at: [3, 3, 2],
              target: [3, 1, 2],
              color: "#fff1d0",
              intensity: 4,
              distance: 10,
              decay: 1.5,
            },
          ],
        },
      ],
    };

    const mid = lightsAt(doc, 1);
    expect(mid.target).toEqual([3.5, 1.5, 3.5]);
    expect(mid.key.intensity).toBeCloseTo(2, 5);
    expect(mid.key.azimuth).toBeCloseTo(0, 4);
    const [mr, mg, mb] = hexToRgb(mid.key.color);
    expect(mr).toBeGreaterThan(170);
    expect(mg).toBe(0);
    expect(mb).toBe(mr);
    expect(mid.practicals.find((p) => p.id === "torch")?.at).toEqual([1, 3, 1]);
    expect(mid.practicals.find((p) => p.id === "desk")?.intensity).toBeCloseTo(2, 5);

    const cutKeys: LightKey[] = [
      { t: 0, preset: "golden-hour", key: { intensity: 2 } },
      { t: 4, ease: "linear", key: { intensity: 4 } },
      { t: 6, cut: true, preset: "noir-night", key: { intensity: 1.5 } },
    ];
    expect(lightsAt(cutKeys, 5.999).fill.negativeFill).toBe(false);
    const atCut = lightsAt(cutKeys, 6);
    expect(atCut.key.intensity).toBeCloseTo(1.5, 5);
    expect(atCut.fill.negativeFill).toBe(true);
    expect(atCut.key.color).toBe(LIGHT_PRESETS["noir-night"].state.key.color);
  });

  test("practical flicker is deterministic f(t) without Math.random, and guards non-finite t", () => {
    const origRandom = Math.random;
    const randomSpy = mock(() => 0.5);
    Math.random = randomSpy;
    try {
      const lamp = {
        id: "candle",
        name: "Candle",
        kind: "point" as const,
        at: [0, 1, 0] as [number, number, number],
        color: "#ffaa44",
        intensity: 3,
        distance: 6,
        decay: 2,
        flicker: { rate: 10, amount: 0.4, seed: 12 },
      };
      const a = practicalIntensityAt(lamp, 1.25);
      expect(a).toBe(practicalIntensityAt(lamp, 1.25));
      expect(a).not.toBe(practicalIntensityAt(lamp, 3.8));
      expect(practicalIntensityAt(lamp, Number.NaN)).toBe(practicalIntensityAt(lamp, 0));
      expect(practicalIntensityAt({ ...lamp, intensity: Number.NaN }, 1)).toBe(0);
      expect(randomSpy).not.toHaveBeenCalled();
    } finally {
      Math.random = origRandom;
    }
  });

  test("clamps overshoot eases, resolves coincident/non-finite keys, and avoids stale cache mutation", () => {
    const gr = (d: number, m: number, r: number, w: number) => ({
      enabled: true,
      density: d,
      maxDensity: m,
      edgeStrength: r,
      edgeRadius: r,
      raymarchSteps: r * 8 + 4,
      blur: true,
      weight: w,
    });
    const overshoot: LightKey[] = [
      {
        t: 0,
        key: { intensity: 0, elevation: -85, shadowRadius: 0 },
        fog: { mode: "exp2", near: 0, far: 1, density: 0, color: "#000000" },
        godrays: gr(0, 0, 0, 0),
      },
      {
        t: 2,
        ease: [0.6, -1.2, 0.4, 2.2],
        key: { intensity: 4, elevation: 88, shadowRadius: 20 },
        fog: { mode: "exp2", near: 5, far: 20, density: 1.5, color: "#ffffff" },
        godrays: gr(0.5, 1, 14, 3),
      },
    ];
    for (const s of [0.25, 1.0, 1.75]) {
      const val = lightsAt(overshoot, s);
      expect(val.key.intensity).toBeGreaterThanOrEqual(0);
      expect(val.key.elevation).toBeGreaterThanOrEqual(-90);
      expect(val.key.elevation).toBeLessThanOrEqual(90);
      expect(val.fog.density).toBeGreaterThanOrEqual(0);
      expect(val.fog.density).toBeLessThanOrEqual(2);
      expect(val.godrays.maxDensity).toBeLessThanOrEqual(1);
    }

    const doc: LightsDoc = { target: [0, 1, 0], keys: [{ t: 0, key: { intensity: 2 } }] };
    const resolved = resolveLightKeys(doc);
    doc.keys[0].key!.intensity = 9;
    doc.target![1] = 8;
    expect(lightsAt(doc, 0).key.intensity).toBe(9);
    expect(lightsAt(doc, 0).target).toEqual([0, 8, 0]);
    resolved[0].state.key.intensity = 999;
    expect(lightsAt(doc, 0).key.intensity).toBe(9);

    const unsorted: LightKey[] = [
      { t: 2, cut: true, key: { intensity: 8 } },
      { t: 2, key: { intensity: 1 } },
      { t: 0, key: { intensity: 0 } },
    ];
    expect(lightsAt(unsorted, 1).key.intensity).toBeCloseTo(0.5, 4);
    expect([
      lightsAt(unsorted, 2).key.intensity,
      lightsAt(unsorted, Number.NaN).key.intensity,
      lightsAt(unsorted, Infinity).key.intensity,
    ]).toEqual([8, 0, 8]);
    expect(
      resolveLightKeys([{ t: 0, preset: "toString", key: { intensity: 1.5 } }])[0].state.key.color,
    ).toBe(DEFAULT_LIGHTS.key.color);
  });
});

describe("Three.js rig, setLight, area light, and godrays invariants", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  test("createLightingRig and applyLightingRig drive Three.js lights, shadowExtent, fog preservation, and clean dispose", () => {
    const scene = new THREE.Scene();
    const initialBg = new THREE.Color("#123456");
    const initialFog = new THREE.Fog("#654321", 2, 12);
    scene.background = initialBg;
    scene.fog = initialFog;

    const rig = createLightingRig(scene, { target: [2, 1, 2], distance: 12, shadowExtent: 10 });
    cleanups.push(() => rig.dispose());

    const sample = lightsAt(
      [
        {
          t: 0,
          key: { color: "#ff8844", intensity: 2.5, azimuth: 90, elevation: 0, shadowExtent: 5 },
          fill: { intensity: 1.0, negativeFill: true },
          fog: { mode: "exp2", color: "#223344", near: 5, far: 25, density: 0.03 },
          world: { background: "#111822" },
          practicals: [
            {
              id: "p1",
              kind: "point",
              at: [1, 2, 3],
              color: "#ffcc66",
              intensity: 5,
              distance: 9,
              decay: 2,
            },
            {
              id: "s1",
              kind: "spot",
              at: [2, 5, 2],
              target: [2, 0, 2],
              color: "#ffffff",
              intensity: 7,
              distance: 15,
              decay: 1,
            },
          ],
        },
      ],
      0,
    );
    applyLightingRig(rig, sample, 0);

    expect(rig.key.position.toArray().map((n) => Math.round(n))).toEqual([14, 1, 2]);
    expect(rig.key.shadow.camera.right).toBe(5);
    expect(rig.fill.intensity).toBeLessThan(0.5);
    expect(scene.fog).toBeInstanceOf(THREE.FogExp2);
    expect(rig.practicals.get("p1")?.light).toBeInstanceOf(THREE.PointLight);
    expect(rig.practicals.get("s1")?.light).toBeInstanceOf(THREE.SpotLight);

    applyLightingRig(
      rig,
      lightsAt(
        [
          {
            t: 0,
            fog: { mode: "linear", color: "#abcdef", near: 4, far: 18, density: 0 },
            practicals: [sample.practicals[0]],
          },
        ],
        0,
      ),
      0,
    );
    expect(scene.fog).toBeInstanceOf(THREE.Fog);
    expect(rig.practicals.has("s1")).toBe(false);

    rig.dispose();
    expect(scene.children).not.toContain(rig.key);
    expect(scene.background).toBe(initialBg);
    expect(scene.fog).toBe(initialFog);
    expect(initialFog.near).toBe(2);
    expect(rig.practicals.size).toBe(0);
  });

  test("applySetLight updates focus-following key, zero-alloc fog/bg, far distance, and NaN guards", () => {
    const scene = new THREE.Scene();
    const rig = createLightingRig(scene, { shadowExtent: 12 });
    cleanups.push(() => rig.dispose());

    const rays = applySetLight(
      rig,
      {
        key: { color: "#ffe4c2", intensity: 3, from: [-4, 8, -3], shadowExtent: 6 },
        hemi: { sky: "#cfe4f2", ground: "#5a4a3a", intensity: 0.7 },
        rim: { color: "#ffd194", intensity: 1.4, mode: "camera-back", distance: 20, height: 5 },
        fog: { mode: "linear", color: "#aabbcc", near: 20, far: 100 },
        background: "#122334",
        godrays: { enabled: true, density: 0.02 },
      },
      [10, 1, 5],
      [10, 2, 15],
    );
    expect(rig.key.position.toArray()).toEqual([6, 9, 2]);
    expect(rig.rim.position.z).toBeCloseTo(-15, 4);
    expect(rays.enabled).toBe(true);
    const ownedFog = scene.fog;
    const ownedBg = scene.background;

    applySetLight(
      rig,
      {
        key: { intensity: 0 },
        fog: { mode: "linear", color: "#334455", near: 10, far: 60 },
        background: "#445566",
      },
      [0, 0, 0],
    );
    expect(scene.fog).toBe(ownedFog);
    expect(scene.background).toBe(ownedBg);
    expect(rig.key.visible).toBe(false);

    applySetLight(
      rig,
      {
        key: { intensity: Number.NaN, from: [Number.NaN, 5, 0] },
        fog: { mode: "linear", color: "#112233", near: Number.NaN, far: Number.NaN },
        practicals: [
          {
            id: "nan-spot",
            kind: "spot",
            color: "#fff",
            intensity: Number.NaN,
            at: [Number.NaN, 2, 0],
            target: [0, Number.NaN, 0],
          },
        ],
      },
      [1, 2, 3],
    );
    const nanSpot = rig.practicals.get("nan-spot")?.light as THREE.SpotLight;
    expect(Number.isFinite(rig.key.intensity)).toBe(true);
    expect(Number.isFinite((scene.fog as THREE.Fog).near)).toBe(true);
    expect(Number.isFinite(nanSpot.position.x)).toBe(true);
    expect(Number.isFinite(nanSpot.target.position.y)).toBe(true);
  });

  test("createEnvironment rejects invalid or conflicting preset options", () => {
    expect(() =>
      createEnvironment({} as THREE.WebGLRenderer, { preset: "invalid" as "studio" }),
    ).toThrow(/studio \| outdoor \| night/);
    expect(() =>
      createEnvironment({} as THREE.WebGLRenderer, { preset: "toString" as "studio" }),
    ).toThrow(/studio \| outdoor \| night/);
    expect(() =>
      createEnvironment({} as THREE.WebGLRenderer, { preset: "room", bg: "#112233" }),
    ).toThrow(/room/);
  });

  test("createAreaLight initializes LTC uniforms and orients toward lookAt", () => {
    const a = createAreaLight({
      color: "#fff4e2",
      intensity: 3.5,
      width: 4,
      height: 2,
      at: [0, 4, 0],
      lookAt: [0, 0, 0],
    });
    const uniformsLib = THREE.UniformsLib as Record<string, unknown>;
    expect(uniformsLib.LTC_FLOAT_1).toBeInstanceOf(THREE.DataTexture);
    expect(uniformsLib.LTC_FLOAT_2).toBeInstanceOf(THREE.DataTexture);
    expect(a).toBeInstanceOf(THREE.RectAreaLight);
    expect(new THREE.Vector3(0, 0, -1).applyQuaternion(a.quaternion).y).toBeCloseTo(-1, 5);
  });

  test("createGodraysPass rejects spot/ortho/unshadowed lights and refreshes lightCameraNear/Far", () => {
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    expect(
      createGodraysPass(new THREE.SpotLight() as unknown as THREE.DirectionalLight, cam).supported,
    ).toBe(false);
    const ortho = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    const scene = new THREE.Scene();
    const rig = createLightingRig(scene, { shadowExtent: 10 });
    cleanups.push(() => rig.dispose());
    expect(createGodraysPass(rig.key, ortho).supported).toBe(false);

    const godrays = createGodraysPass(rig.key, cam);
    expect(godrays.supported).toBe(true);
    applySetLight(
      rig,
      {
        key: { from: [-10, 15, -10], shadowExtent: 8 },
        godrays: { enabled: true, density: 0.02, weight: 1 },
      },
      [0, 0, 0],
      undefined,
      { godrays },
    );
    const uniforms = (
      godrays.pass as unknown as {
        illumPass: {
          material: {
            uniforms: { lightCameraNear: { value: number }; lightCameraFar: { value: number } };
          };
        };
      }
    ).illumPass.material.uniforms;
    const farBefore = uniforms.lightCameraFar.value;
    expect(farBefore).toBeCloseTo(rig.key.shadow.camera.far, 4);

    applySetLight(
      rig,
      {
        key: { from: [-40, 80, -30], shadowExtent: 25, shadowNear: 1.5 },
        godrays: { enabled: true, density: 0.02, weight: 1 },
      },
      [0, 0, 0],
      undefined,
      { godrays },
    );
    expect(uniforms.lightCameraNear.value).toBeCloseTo(1.5, 4);
    expect(uniforms.lightCameraFar.value).toBeGreaterThan(farBefore);

    rig.key.castShadow = false;
    godrays.update({ enabled: true, weight: 1 }, "#ffffff");
    expect(godrays.pass?.enabled).toBe(false);
    godrays.dispose();
    expect(godrays.pass).toBeNull();
  });

  test("loadHDREnvironment loads via HDRLoader, runs fromEquirectangular, disposes raw/PMREM immediately, and disposes idempotently", async () => {
    let rawDisposed = 0;
    let pmremDisposed = 0;
    let targetDisposed = 0;
    let loadedUrl = "";
    let eqInput: unknown;
    const fakeRawTex = Object.assign(new THREE.DataTexture(), { dispose: () => rawDisposed++ });
    const fakeEnvTex = new THREE.Texture();
    const { HDRLoader } = await import("three/addons/loaders/HDRLoader.js");
    const loadSpy = spyOn(HDRLoader.prototype, "loadAsync").mockImplementation(async (url) => {
      loadedUrl = url;
      return fakeRawTex;
    });
    const eqSpy = spyOn(THREE.PMREMGenerator.prototype, "fromEquirectangular").mockImplementation(
      (tex) => {
        eqInput = tex;
        return {
          texture: fakeEnvTex,
          dispose: () => targetDisposed++,
        } as unknown as THREE.WebGLRenderTarget;
      },
    );
    const pmremSpy = spyOn(THREE.PMREMGenerator.prototype, "dispose").mockImplementation(
      () => pmremDisposed++,
    );
    try {
      const env = await loadHDREnvironment({} as THREE.WebGLRenderer, "env/studio.hdr");
      expect([loadedUrl, eqInput === fakeRawTex, env.texture === fakeEnvTex]).toEqual([
        "env/studio.hdr",
        true,
        true,
      ]);
      expect([rawDisposed, pmremDisposed, targetDisposed]).toEqual([1, 1, 0]);
      env.dispose();
      env.dispose();
      expect(targetDisposed).toBe(1);
    } finally {
      loadSpy.mockRestore();
      eqSpy.mockRestore();
      pmremSpy.mockRestore();
    }
  });
});
