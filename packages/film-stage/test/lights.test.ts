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

const hexToRgb = (hex: string): [number, number, number] => {
  const c = hex.replace("#", "");
  return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
};
type V3 = [number, number, number];
const pDef = { kind: "point" as const, color: "#ffaa44", distance: 8, decay: 2 };
const sDef = { kind: "spot" as const, color: "#ffffff", distance: 12, decay: 2 };
const pt = (id: string, at: V3, intensity = 3, ex = {}) => ({ ...pDef, id, at, intensity, ...ex });
const sp = (id: string, at: V3, target: V3, intensity = 6, ex = {}) => ({
  ...sDef,
  id,
  at,
  target,
  intensity,
  ...ex,
});

describe("kelvinToHex & architectural metadata boundary", () => {
  test("kelvinToHex maps warm tungsten below 3200K, neutral daylight, and cool sky above 6500K with clamping", () => {
    const [cr, cg, cb] = hexToRgb(kelvinToHex(1900));
    expect(cr > cg && cg > cb).toBe(true);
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
      const specs = transpiler
        .scanImports(readFileSync(join(import.meta.dir, rel), "utf8"))
        .map((i) => i.path);
      for (const f of ["three", "three-good-godrays", "postprocessing"]) {
        expect(specs.some((p) => p === f || p.startsWith(`${f}/`))).toBe(false);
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
          practicals: [pt("torch", [1, 2, 1], 4, { color: "#ff9933" })],
        },
        {
          t: 2,
          ease: "linear",
          key: { color: "#0000ff", intensity: 3, azimuth: 10, elevation: 60, shadowRadius: 6 },
          fog: { mode: "linear", color: "#ffffff", near: 20, far: 50, density: 0 },
          practicals: [
            pt("torch", [1, 4, 1], 8, { color: "#ff9933" }),
            sp("desk", [3, 3, 2], [3, 1, 2], 4, { color: "#fff1d0", distance: 10, decay: 1.5 }),
          ],
        },
      ],
    };
    const mid = lightsAt(doc, 1);
    expect(mid.target).toEqual([3.5, 1.5, 3.5]);
    expect(mid.key.intensity).toBeCloseTo(2, 5);
    expect(mid.key.azimuth).toBeCloseTo(0, 4);
    const [mr, mg, mb] = hexToRgb(mid.key.color);
    expect([mr > 170, mg, mb === mr]).toEqual([true, 0, true]);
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
        ...pt("candle", [0, 1, 0], 3, { distance: 6 }),
        name: "Candle",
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
    const overshoot: LightKey[] = [
      {
        t: 0,
        key: { intensity: 0, elevation: -85, shadowRadius: 0 },
        fog: { mode: "exp2", density: 0 },
        godrays: { enabled: true, density: 0, maxDensity: 0, weight: 0 },
      },
      {
        t: 2,
        ease: [0.6, -1.2, 0.4, 2.2],
        key: { intensity: 4, elevation: 88, shadowRadius: 20 },
        fog: { mode: "exp2", density: 1.5 },
        godrays: { enabled: true, density: 0.5, maxDensity: 1, weight: 3 },
      },
    ];
    for (const s of [0.25, 1.0, 1.75]) {
      const v = lightsAt(overshoot, s);
      expect(v.key.intensity >= 0 && v.key.elevation >= -90 && v.key.elevation <= 90).toBe(true);
      expect(v.fog.density >= 0 && v.fog.density <= 2 && v.godrays.maxDensity <= 1).toBe(true);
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
    const got = [1, 2, Number.NaN, Infinity].map(
      (t) => +lightsAt(unsorted, t).key.intensity.toFixed(4),
    );
    expect(got).toEqual([0.5, 8, 0, 8]);
    const fallback = resolveLightKeys([{ t: 0, preset: "toString", key: { intensity: 1.5 } }]);
    expect(fallback[0].state.key.color).toBe(DEFAULT_LIGHTS.key.color);
  });
});

describe("Three.js rig, pooling, persistent fog, setLight, area light, and godrays invariants", () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()?.();
  });

  test("applyLightingRig keeps persistent fog instances, retired practicals in scene with zero shadow updates, and disposes all", () => {
    const scene = new THREE.Scene();
    const initialBg = new THREE.Color("#123456");
    const initialFog = new THREE.Fog("#654321", 2, 12);
    scene.background = initialBg;
    scene.fog = initialFog;

    const rig = createLightingRig(scene, { target: [2, 1, 2], distance: 12, shadowExtent: 10 });
    cleanups.push(() => rig.dispose());

    const key0 = { color: "#ff8844", intensity: 2.5, azimuth: 90, elevation: 0, shadowExtent: 5 };
    const fog0 = { mode: "exp2" as const, color: "#223344", near: 5, far: 25, density: 0.03 };
    const p1 = pt("p1", [1, 2, 3], 5, { distance: 9 });
    const s1 = sp("s1", [2, 5, 2], [2, 0, 2], 7, { distance: 15, decay: 1 });
    const sample = lightsAt(
      [
        {
          t: 0,
          key: key0,
          fill: { intensity: 1, negativeFill: true },
          fog: fog0,
          world: { background: "#111822" },
          practicals: [p1, s1],
        },
      ],
      0,
    );
    applyLightingRig(rig, sample, 0);
    const pLight = rig.practicals.get("p1")?.light as THREE.PointLight;
    const sLight = rig.practicals.get("s1")?.light as THREE.SpotLight;
    expect(rig.key.position.toArray().map((n) => Math.round(n))).toEqual([14, 1, 2]);
    expect([rig.key.shadow.camera.right, rig.fill.intensity < 0.5]).toEqual([5, true]);
    expect(pLight instanceof THREE.PointLight && sLight instanceof THREE.SpotLight).toBe(true);
    const expFog = scene.fog as THREE.FogExp2;
    expect(expFog).toBeInstanceOf(THREE.FogExp2);

    const p0 = [sample.practicals[0]];
    const fogKey = (mode: "linear" | "exp2" | "none", density = 0, pr = p0) =>
      lightsAt(
        [{ t: 0, fog: { mode, color: "#abcdef", near: 4, far: 18, density }, practicals: pr }],
        0,
      );
    applyLightingRig(rig, fogKey("none", 0.05), 0);
    expect(scene.fog === expFog && expFog.density === 0).toBe(true);
    expect(!rig.practicals.has("s1") && scene.children.includes(sLight)).toBe(true);
    expect([sLight.visible, sLight.intensity]).toEqual([true, 0]);
    expect([sLight.shadow.autoUpdate, sLight.shadow.needsUpdate]).toEqual([false, false]);

    applyLightingRig(rig, fogKey("linear"), 0);
    const linFog = scene.fog as THREE.Fog;
    expect(linFog).toBeInstanceOf(THREE.Fog);
    applyLightingRig(rig, fogKey("none", 0, []), 0);
    expect([scene.fog === linFog, linFog.near, linFog.far]).toEqual([true, 1e9, 1e10]);

    rig.dispose();
    const gone = [rig.key, pLight, sLight, sLight.target].every((o) => !scene.children.includes(o));
    expect(gone).toBe(true);
    expect(scene.background === initialBg && scene.fog === initialFog).toBe(true);
    expect([initialFog.near, rig.practicals.size]).toEqual([2, 0]);
  });

  test("applySetLight keeps visible directional/shadow flags, updates focus/NaN guards, and toggles castShadow", () => {
    const scene = new THREE.Scene();
    const rig = createLightingRig(scene, { shadowExtent: 12 });
    cleanups.push(() => rig.dispose());

    const r = {
      key: { color: "#ffe4c2", intensity: 3, from: [-4, 8, -3] as V3, shadowExtent: 6 },
      hemi: { sky: "#cfe4f2", ground: "#5a4a3a", intensity: 0.7 },
      rim: {
        color: "#ffd194",
        intensity: 1.4,
        mode: "camera-back" as const,
        distance: 20,
        height: 5,
      },
      fog: { mode: "linear" as const, color: "#aabbcc", near: 20, far: 100 },
      background: "#122334",
      godrays: { enabled: true, density: 0.02 },
    };
    const rays = applySetLight(rig, r, [10, 1, 5], [10, 2, 15]);
    expect(rig.key.position.toArray()).toEqual([6, 9, 2]);
    expect(rig.rim.position.z).toBeCloseTo(-15, 4);
    expect(rays.enabled).toBe(true);
    const ownedFog = scene.fog,
      ownedBg = scene.background;

    const linFog = (color: string, near: number, far: number) => ({
      mode: "linear" as const,
      color,
      near,
      far,
    });
    applySetLight(
      rig,
      { key: { intensity: 0 }, fog: linFog("#334455", 10, 60), background: "#445566" },
      [0, 0, 0],
    );
    expect(scene.fog === ownedFog && scene.background === ownedBg).toBe(true);
    expect([rig.key.visible, rig.key.intensity, rig.key.castShadow]).toEqual([true, 0, true]);
    const ks = rig.key.shadow;
    expect([ks.intensity, ks.autoUpdate, ks.needsUpdate]).toEqual([0, false, false]);

    const bulb = { ...sp("bulb", [0, 3, 0], [0, 0, 0], 4), castShadow: false };
    const bulbShadow = () => rig.practicals.get("bulb")?.light.castShadow;
    applySetLight(rig, { practicals: [bulb, pt("lamp", [1, 1, 1], 4)] });
    expect([bulbShadow(), rig.practicals.get("lamp")?.light.castShadow]).toEqual([false, false]);
    applySetLight(rig, { practicals: [{ ...bulb, castShadow: true }] });
    expect(bulbShadow()).toBe(true);
    applySetLight(rig, { practicals: [bulb] });
    expect(bulbShadow()).toBe(false);

    const nan = Number.NaN;
    applySetLight(
      rig,
      {
        key: { intensity: nan, from: [nan, 5, 0] },
        fog: linFog("#112233", nan, nan),
        practicals: [sp("nan-spot", [nan, 2, 0], [0, nan, 0], nan)],
      },
      [1, 2, 3],
    );
    const ns = rig.practicals.get("nan-spot")?.light as THREE.SpotLight;
    const allOk = [
      rig.key.intensity,
      (scene.fog as THREE.Fog).near,
      ns.position.x,
      ns.target.position.y,
    ].every(Number.isFinite);
    expect(allOk).toBe(true);
  });

  test("pools practical lights in buckets of 4 without scene removal, shadow reallocation, or zero-intensity shadow cost", () => {
    const scene = new THREE.Scene();
    const rig = createLightingRig(scene);
    cleanups.push(() => rig.dispose());
    let removed = 0;
    const origRemove = scene.remove.bind(scene);
    scene.remove = ((...args: THREE.Object3D[]) => (
      removed++,
      origRemove(...args)
    )) as typeof scene.remove;

    const countBy = (fn: (c: THREE.Object3D) => boolean) => scene.children.filter(fn).length;
    applySetLight(rig, {
      practicals: [
        sp("s1", [1, 4, 2], [1, 0, 2], 6, { castShadow: true }),
        pt("p1", [-2, 2, 0], 3),
      ],
    });
    expect(countBy((c) => c instanceof THREE.PointLight)).toBe(4);
    expect(countBy((c) => c instanceof THREE.SpotLight && c.castShadow)).toBe(1);
    const spot1 = rig.practicals.get("s1")!.light as THREE.SpotLight;
    let mapDisposed = 0;
    spot1.shadow.map = { dispose: () => mapDisposed++ } as unknown as THREE.WebGLRenderTarget;

    applySetLight(rig, { practicals: [] });
    expect([rig.practicals.size, removed, mapDisposed, spot1.intensity, spot1.visible]).toEqual([
      0,
      0,
      1,
      0,
      false,
    ]);
    expect(spot1.shadow.map).toBeNull();
    expect(
      spot1.shadow.intensity === 0 && !spot1.shadow.autoUpdate && !spot1.shadow.needsUpdate,
    ).toBe(true);

    const p5 = [0, 1, 2, 3, 4].map((i) => pt(`p-${i}`, [i, 2, 0], 3));
    applySetLight(rig, {
      practicals: [sp("s2", [5, 5, 5], [5, 0, 5], 9, { castShadow: true }), ...p5],
    });
    const spot2 = rig.practicals.get("s2")!.light as THREE.SpotLight;
    expect(
      spot2 === spot1 &&
        spot2.visible &&
        spot2.intensity === 9 &&
        spot2.shadow.autoUpdate &&
        spot2.shadow.needsUpdate,
    ).toBe(true);
    expect(countBy((c) => c instanceof THREE.PointLight)).toBe(8);

    applySetLight(rig, {
      key: { enabled: true, intensity: 0, castShadow: true },
      practicals: [pt("zp", [1, 2, 1], 0, { castShadow: true })],
    });
    const zp = rig.practicals.get("zp")!.light as THREE.PointLight;
    expect(rig.key.castShadow && rig.key.shadow.intensity === 0 && !rig.key.shadow.autoUpdate).toBe(
      true,
    );
    expect(zp.castShadow && zp.shadow.intensity === 0 && !zp.shadow.autoUpdate).toBe(true);

    rig.dispose();
    expect(mapDisposed).toBe(1);
    expect(countBy((c) => c instanceof THREE.PointLight || c instanceof THREE.SpotLight)).toBe(0);
  });

  test("key castShadow stays true while toggling shadow.intensity, godrays, environment validation, area light, and HDR disposal", async () => {
    const checkEnv = (preset: string, pat: RegExp) =>
      expect(() =>
        createEnvironment({} as THREE.WebGLRenderer, { preset: preset as "studio", bg: "#112233" }),
      ).toThrow(pat);
    checkEnv("invalid", /studio \| outdoor \| night/);
    checkEnv("toString", /studio \| outdoor \| night/);
    checkEnv("room", /room/);
    const a = createAreaLight({
      color: "#fff4e2",
      intensity: 3.5,
      width: 4,
      height: 2,
      at: [0, 4, 0],
      lookAt: [0, 0, 0],
    });
    const uLib = THREE.UniformsLib as Record<string, unknown>;
    expect(
      uLib.LTC_FLOAT_1 instanceof THREE.DataTexture &&
        uLib.LTC_FLOAT_2 instanceof THREE.DataTexture,
    ).toBe(true);
    expect(a).toBeInstanceOf(THREE.RectAreaLight);
    expect(new THREE.Vector3(0, 0, -1).applyQuaternion(a.quaternion).y).toBeCloseTo(-1, 5);

    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    expect(
      createGodraysPass(new THREE.SpotLight() as unknown as THREE.DirectionalLight, cam).supported,
    ).toBe(false);
    const scene = new THREE.Scene();
    const rig = createLightingRig(scene, { shadowExtent: 10 });
    cleanups.push(() => rig.dispose());
    expect(
      createGodraysPass(rig.key, new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100)).supported,
    ).toBe(false);

    const godrays = createGodraysPass(rig.key, cam);
    expect(godrays.supported).toBe(true);
    const kState = { ...DEFAULT_LIGHTS.key, enabled: true, intensity: 2.5, castShadow: false };
    applyLightingRig(rig, { ...DEFAULT_LIGHTS, key: kState }, 0);
    godrays.update({ ...DEFAULT_LIGHTS.godrays, enabled: true, density: 0.02, weight: 1 });
    expect([
      rig.key.castShadow,
      rig.key.shadow.intensity,
      rig.key.shadow.autoUpdate,
      godrays.pass?.enabled,
    ]).toEqual([true, 0, false, false]);

    const setRay = (key: Record<string, unknown>) =>
      applySetLight(
        rig,
        { key, godrays: { enabled: true, density: 0.02, weight: 1 } },
        [0, 0, 0],
        undefined,
        { godrays },
      );
    setRay({ from: [-10, 15, -10], shadowExtent: 8, castShadow: true });
    type GodraysUniforms = {
      illumPass: { material: { uniforms: Record<string, { value: number }> } };
    };
    const uniforms = (godrays.pass as unknown as GodraysUniforms).illumPass.material.uniforms;
    const farBefore = uniforms.lightCameraFar.value;
    expect(godrays.pass?.enabled).toBe(true);
    expect(farBefore).toBeCloseTo(rig.key.shadow.camera.far, 4);

    setRay({ from: [-40, 80, -30], shadowExtent: 25, shadowNear: 1.5, castShadow: true });
    expect([godrays.pass?.enabled, rig.key.castShadow, rig.key.shadow.intensity]).toEqual([
      true,
      true,
      1,
    ]);
    expect(uniforms.lightCameraNear.value).toBeCloseTo(1.5, 4);
    expect(uniforms.lightCameraFar.value).toBeGreaterThan(farBefore);
    setRay({ from: [-40, 80, -30], castShadow: false });
    expect([godrays.pass?.enabled, rig.key.castShadow, rig.key.shadow.intensity]).toEqual([
      false,
      true,
      0,
    ]);
    godrays.dispose();
    expect(godrays.pass).toBeNull();

    let raw = 0,
      pmrem = 0,
      tgt = 0,
      loadedUrl = "";
    let eqInput: unknown;
    const fakeRaw = Object.assign(new THREE.DataTexture(), { dispose: () => raw++ });
    const fakeEnv = new THREE.Texture();
    const { HDRLoader } = await import("three/addons/loaders/HDRLoader.js");
    const spies = [
      spyOn(HDRLoader.prototype, "loadAsync").mockImplementation(
        async (u) => ((loadedUrl = u), fakeRaw),
      ),
      spyOn(THREE.PMREMGenerator.prototype, "fromEquirectangular").mockImplementation((tex) => {
        eqInput = tex;
        return { texture: fakeEnv, dispose: () => tgt++ } as unknown as THREE.WebGLRenderTarget;
      }),
      spyOn(THREE.PMREMGenerator.prototype, "dispose").mockImplementation(() => pmrem++),
    ];
    try {
      const env = await loadHDREnvironment({} as THREE.WebGLRenderer, "env/studio.hdr");
      expect([loadedUrl, eqInput === fakeRaw, env.texture === fakeEnv]).toEqual([
        "env/studio.hdr",
        true,
        true,
      ]);
      expect([raw, pmrem, tgt]).toEqual([1, 1, 0]);
      env.dispose();
      env.dispose();
      expect(tgt).toBe(1);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});
