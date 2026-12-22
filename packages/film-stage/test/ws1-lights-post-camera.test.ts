import { describe, expect, spyOn, test } from "bun:test";

import * as THREE from "three";

import { cameraAt, EASES, onScreenRanges } from "../src/camera";
import { paceSample, spatialJoinSlopes } from "../src/camera-pace";
import { makeDof } from "../src/dof";
import { sunStateAt } from "../src/lighting-craft";
import {
  applyLightingRig,
  computeDirectionalShadowBias,
  createLightingRig,
  isShadowPractical,
  LIGHT_PRESETS,
  LIGHT_PRESET_IDS,
  lightsAt,
  resolveLightKeys,
} from "../src/lights";
import * as lookdev from "../src/lookdev";
import { createCarPaintMaterial, createMacroMaterial } from "../src/pbr-presets";
import {
  ContactShadowEffect,
  LensFlareEffect,
  PhysicalHalationEffect,
  VolumetricFogPass,
} from "../src/post-optics";
import { fbm, noise2, smoothMin } from "../src/random";
import { configureShadowLight, createCascadedSun, installStablePCF } from "../src/shadows";
import { transitionViewTimes, viewTime } from "../src/transitions";

describe("WS-1 FIX-15..19 lights, shadows, optics & lookdev fixes", () => {
  test("ContactShadowEffect has normal/grazing guards and updates stale sun light matrices", () => {
    const cs = new ContactShadowEffect({ intensity: 0.5 });
    expect(cs.fragmentShader).toContain("cross(dFdx(origin), dFdy(origin))");
    expect(cs.fragmentShader).toContain("facingAtten");
    expect(cs.fragmentShader).toContain("scaledBias");

    const rig = createLightingRig(new THREE.Scene());
    applyLightingRig(rig, lightsAt([{ t: 0, key: { enabled: true, azimuth: 90, elevation: 45 } }], 0), 0);
    const posBefore = new THREE.Vector3();
    rig.key.getWorldPosition(posBefore);
    expect(posBefore.x).toBeGreaterThan(5);

    const moved = new THREE.DirectionalLight();
    moved.position.set(0, 10, 0);
    moved.updateMatrixWorld();
    moved.position.set(10, 0, 0);
    cs.setSunDirection(moved);
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const fog = new VolumetricFogPass(cam, { intensity: 0.4, density: 0.02 });
    fog.setSunDirection(moved);
    const fogDir = fog.marchMat.uniforms.uSunDir.value as THREE.Vector3;
    expect(fogDir.x).toBeCloseTo(1, 4);

    cs.dispose();
    fog.dispose();
    rig.dispose();
  });

  test("FIX-16 lowers shadow normalBias clamps and exports isShadowPractical", () => {
    const standard = computeDirectionalShadowBias(8, 4096, 0.5, 50);
    expect(standard.normalBias).toBeLessThan(0.006);
    expect(standard.normalBias).toBeGreaterThan(0.003);

    const point = new THREE.PointLight();
    configureShadowLight(point);
    expect(point.shadow.normalBias).toBeCloseTo(0.004, 5);

    const spot = new THREE.SpotLight();
    configureShadowLight(spot);
    expect(spot.shadow.normalBias).toBeCloseTo(0.004, 5);

    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const csm = createCascadedSun(scene, cam, { cascades: 2, maxFar: 40, shadowMapSize: 2048 });
    expect(csm.lights[0]!.shadow.normalBias).toBeLessThan(0.02);
    csm.dispose();

    const rig = createLightingRig(scene);
    applyLightingRig(
      rig,
      lightsAt(
        [
          {
            t: 0,
            practicals: [
              { id: "pt", name: "Pt", kind: "point", at: [0, 2, 0], color: "#fff", intensity: 2, castShadow: true },
              { id: "ar", name: "Ar", kind: "area", at: [0, 3, 0], color: "#fff", intensity: 2 },
            ],
          },
        ],
        0,
      ),
      0,
    );
    const ptHandle = rig.practicals.get("pt");
    const arHandle = rig.practicals.get("ar");
    expect(isShadowPractical(ptHandle)).toBe(true);
    expect(isShadowPractical(arHandle)).toBe(false);
    expect(isShadowPractical(ptHandle) ? ptHandle.light.shadow.normalBias : -1).toBeCloseTo(0.004, 5);
    rig.dispose();
  });

  test("FIX-17 cut:true inherits previous state, merges non-empty practicals by id, preserves practicals:[] clear, and warns on unknown preset", () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const resolved = resolveLightKeys([
        {
          t: 0,
          preset: "golden-hour",
          practicals: [
            { id: "lamp-a", name: "Lamp A", kind: "point", at: [1, 2, 3], color: "#ffaa44", intensity: 2 },
            { id: "lamp-b", name: "Lamp B", kind: "point", at: [-1, 2, 0], color: "#aaccff", intensity: 4 },
          ],
        },
        {
          t: 2,
          cut: true,
          key: { intensity: 7 },
          practicals: [
            { id: "lamp-a", name: "Lamp A", kind: "point", at: [1, 2, 3], color: "#ffaa44", intensity: 9 },
          ],
        },
        {
          t: 4,
          cut: true,
          practicals: [],
        },
        {
          t: 6,
          preset: "nonexistent-preset-name",
        },
      ]);

      expect(resolved[1]!.state.key.color).toBe(LIGHT_PRESETS["golden-hour"].state.key.color);
      expect(resolved[1]!.state.key.intensity).toBe(7);
      expect(resolved[1]!.state.practicals.map((p) => p.id)).toEqual(["lamp-a", "lamp-b"]);
      expect(resolved[1]!.state.practicals.find((p) => p.id === "lamp-a")?.intensity).toBe(9);
      expect(resolved[1]!.state.practicals.find((p) => p.id === "lamp-b")?.intensity).toBe(4);
      expect(resolved[2]!.state.practicals).toEqual([]);
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  test("FIX-18 keeps shadowRadius <= 4 across all LIGHT_PRESETS and sunStateAt overcast/clear modes", () => {
    for (const id of LIGHT_PRESET_IDS) {
      expect(LIGHT_PRESETS[id].state.key.shadowRadius).toBeLessThanOrEqual(4);
    }
    for (let hour = 0; hour < 24; hour++) {
      expect(sunStateAt(hour, { overcast: false }).key.shadowRadius ?? 0).toBeLessThanOrEqual(4);
      expect(sunStateAt(hour, { overcast: true }).key.shadowRadius ?? 0).toBeLessThanOrEqual(4);
    }
  });

  test("FIX-19 installStablePCF uses interleavedGradientNoise and lookdev re-exports missing helpers", () => {
    const pcf = installStablePCF({ samples: 12 });
    try {
      expect(THREE.ShaderChunk.shadowmap_pars_fragment).toContain("interleavedGradientNoise");
    } finally {
      pcf.uninstall();
    }
    expect(typeof lookdev.toFloatAttributes).toBe("function");
    expect(typeof lookdev.isShadowPractical).toBe("function");
    expect(typeof lookdev.hdriSun).toBe("function");
    expect(typeof lookdev.splitSun).toBe("function");
  });

  test("FIX-19 lookdev updateLighting preserves setupIndoorGI environmentIntensity and hemisphere fill when scene.environment is null", () => {
    const scene = new THREE.Scene();
    const lightingRig = createLightingRig(scene);
    const fakeRenderer = {} as THREE.WebGLRenderer;
    const indoorGi = lookdev.setupIndoorGI(fakeRenderer, scene, {
      center: [0, 1, 0],
      size: [4, 3, 4],
      skipBounce: true,
      reflection: false,
      environmentIntensity: 0.27,
    });
    const updateLighting = lookdev.createLookdevLightingUpdater({ scene, lightingRig });
    const envTex = new THREE.Texture();

    try {
      indoorGi.activate(scene);
      expect(scene.environmentIntensity).toBeCloseTo(0.27, 5);

      updateLighting([{ t: 0, preset: "photoreal-sunlit" }], 0);
      expect(scene.environmentIntensity).toBeCloseTo(0.27, 5);

      updateLighting([{ t: 0, world: { environmentIntensity: 1.4, ambientIntensity: 0.6 } }], 0);
      expect(scene.environmentIntensity).toBeCloseTo(0.27, 5);

      updateLighting([], 0, { env: 1.8 });
      expect(scene.environmentIntensity).toBeCloseTo(0.27, 5);

      indoorGi.deactivate(scene);
      updateLighting([{ t: 0, world: { environmentIntensity: 1.4, ambientIntensity: 0.6 } }], 0);
      expect(scene.environmentIntensity).toBeCloseTo(1.4, 5);

      scene.environment = null;
      updateLighting(
        [{ t: 0, fill: { negativeFill: false }, world: { ambientIntensity: 0.6, environmentIntensity: 1.1 } }],
        0,
      );
      expect(lightingRig.hemisphere.intensity).toBeCloseTo(0.6, 5);
      expect(lightingRig.ambient.intensity).toBe(0);

      scene.environment = envTex;
      updateLighting(
        [{ t: 0, fill: { negativeFill: false }, world: { ambientIntensity: 0.6, environmentIntensity: 1.1 } }],
        0,
      );
      expect(lightingRig.hemisphere.intensity).toBe(0);
      expect(lightingRig.ambient.intensity).toBe(0);
      expect(scene.environmentIntensity).toBeCloseTo(1.1, 5);
    } finally {
      indoorGi.dispose();
      lightingRig.dispose();
      envTex.dispose();
    }
  });
});

describe("WS-1 FIX-25 & FIX-27 camera pace, eases, transitions, blur sizing, dof, pbr refcount & random", () => {
  test("FIX-25 keeps speed through gentle 15 deg bends, stops at 90 deg, and zeroes rest slopes on eases", () => {
    const step = 10 * paceSample;
    const gentle = spatialJoinSlopes(
      1,
      1,
      10,
      10,
      new THREE.Vector3(step, 0, 0),
      new THREE.Vector3(Math.cos(Math.PI / 12) * step, 0, Math.sin(Math.PI / 12) * step),
    );
    expect(gentle[0]).toBeGreaterThan(0.95);
    expect(gentle[1]).toBeGreaterThan(0.95);

    const sharp = spatialJoinSlopes(
      1,
      1,
      10,
      10,
      new THREE.Vector3(step, 0, 0),
      new THREE.Vector3(0, 0, step),
    );
    expect(sharp[0]).toBe(0);
    expect(sharp[1]).toBe(0);

    const eps = 1e-4;
    for (const name of ["softIn", "buildIn", "launchIn", "stdInOut", "strongInOut", "whipBuild"] as const) {
      const fn = EASES[name];
      expect((fn(eps) - fn(0)) / eps).toBeLessThan(0.02);
    }
    for (const name of ["stdInOut", "strongInOut", "whipBuild"] as const) {
      const fn = EASES[name];
      expect((fn(1) - fn(1 - eps)) / eps).toBeLessThan(0.02);
    }
  });

  test("FIX-25 segmentAt extrapolates smoothly across cuts, onScreenRanges defaults far=1000, and segments invalidates on mutation", () => {
    const keys = [
      { t: 0, p: [0, 1, 5], l: [0, 1, 0], ease: "linear", wave: 0 },
      { t: 4, p: [4, 1, 5], l: [4, 1, 0], ease: "linear", wave: 0 },
      { t: 4, cut: true, p: [20, 1, 5], l: [20, 1, 0], ease: "linear", wave: 0 },
      { t: 8, p: [24, 1, 5], l: [24, 1, 0], ease: "linear", wave: 0 },
    ];
    const shots = [{ t: 0 }, { t: 4, transition: { fx: "dissolve", len: 2 } }];
    expect(viewTime(shots, 8, 0, 4.5)).toBeCloseTo(4 - 1e-6, 8);
    expect(viewTime(shots, 8, 1, 3.5)).toBe(4);

    const outTimes = transitionViewTimes(shots, 8, 0, 4.5);
    const inTimes = transitionViewTimes(shots, 8, 1, 3.5);
    const outCam = cameraAt(outTimes.time, keys, { segmentAt: outTimes.segmentAt });
    const inCam = cameraAt(inTimes.time, keys, { segmentAt: inTimes.segmentAt });
    expect(outCam.base.p.x).toBeCloseTo(4.5, 3);
    expect(inCam.base.p.x).toBeCloseTo(19.5, 3);

    const farBox = new THREE.Box3(new THREE.Vector3(-2, -1, -252), new THREE.Vector3(2, 3, -248));
    const lookNegZ = [{ t: 0, p: [0, 1, 0], l: [0, 1, -10], wave: 0 }];
    expect(onScreenRanges(farBox, lookNegZ, 1, 16 / 9).length).toBeGreaterThan(0);
    expect(onScreenRanges(farBox, lookNegZ, 1, 16 / 9, { far: 100 })).toEqual([]);

    const mutableKeys = [
      { t: 0, p: [0, 0, 5], l: [0, 0, 0], ease: "linear", wave: 0 },
      { t: 2, p: [2, 0, 5], l: [0, 0, 0], ease: "linear", wave: 0 },
    ];
    expect(cameraAt(1, mutableKeys).base.p.x).toBeCloseTo(1, 5);
    mutableKeys[1]!.p = [10, 0, 5];
    expect(cameraAt(1, mutableKeys).base.p.x).toBeCloseTo(5, 5);
    mutableKeys[1]!.p[0] = 6;
    expect(cameraAt(1, mutableKeys).base.p.x).toBeCloseTo(3, 5);
  });

  test("FIX-27 blur sizing, makeDof idle release guard, pbr-presets refcount, and random helpers", () => {
    const halation = new PhysicalHalationEffect({ intensity: 0.5 });
    halation.setSize(800, 400);
    const halInternal = halation as unknown as {
      ensureResources: () => void;
      tightBlurMat: { uniforms: { texelSize: { value: THREE.Vector2 } } } | null;
      wideBlurMat: { uniforms: { texelSize: { value: THREE.Vector2 } } } | null;
    };
    halInternal.ensureResources();
    const tightTexel = halInternal.tightBlurMat!.uniforms.texelSize.value;
    const wideTexel = halInternal.wideBlurMat!.uniforms.texelSize.value;
    expect(tightTexel.x).toBeCloseTo(1 / 400, 5);
    expect(tightTexel.y).toBeCloseTo(1 / 200, 5);
    expect(wideTexel.x).toBeCloseTo(1 / 200, 5);
    expect(wideTexel.y).toBeCloseTo(1 / 100, 5);
    halation.dispose();

    const flare = new LensFlareEffect({ intensity: 0.5 });
    flare.setSize(800, 400);
    const flareInternal = flare as unknown as {
      ensureResources: () => void;
      blurMat: { uniforms: { texelSize: { value: THREE.Vector2 } } } | null;
    };
    flareInternal.ensureResources();
    const flareTexel = flareInternal.blurMat!.uniforms.texelSize.value;
    expect(flareTexel.x).toBeCloseTo(1 / 200, 5);
    expect(flareTexel.y).toBeCloseTo(1 / 100, 5);
    flare.dispose();

    const fakeComposer = { addPass() {} } as unknown as Parameters<typeof makeDof>[0];
    const cam = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 100);
    const dof = makeDof(fakeComposer, cam);
    const dofInternal = dof.effect as unknown as { renderTarget: THREE.WebGLRenderTarget };
    let disposes = 0;
    dofInternal.renderTarget.addEventListener("dispose", () => disposes++);
    dof.update({ fstop: 0 });
    dof.update({ fstop: 0 });
    expect(disposes).toBe(0);
    dof.effect.dispose();

    const carA = createCarPaintMaterial({ flakeTextureSize: 32, seed: 41 });
    const carB = createCarPaintMaterial({ flakeTextureSize: 32, seed: 41 });
    let texDisposes = 0;
    carA.normalMap!.addEventListener("dispose", () => texDisposes++);
    carA.normalMap!.dispose();
    carA.normalMap!.dispose();
    expect(texDisposes).toBe(0);
    carA.dispose();
    carA.dispose();
    expect(texDisposes).toBe(0);
    carB.dispose();
    expect(texDisposes).toBe(1);

    const cloth = createMacroMaterial("cloth", { textureSize: 32, seed: 42 });
    cloth.dispose();

    expect(noise2(1.5, 2.5, 7)).toBe(noise2(1.5, 2.5, 7));
    expect(fbm(0.4, 0.8, 4, 3)).toBeGreaterThanOrEqual(0);
    expect(fbm(0.4, 0.8, 4, 3)).toBeLessThanOrEqual(1);
    expect(smoothMin(1, 1.2, 0.5)).toBeLessThan(1);
    expect(smoothMin(1, 2, 0.5)).toBe(1);
    expect(smoothMin(1, 2, 0)).toBe(1);
  });
});
