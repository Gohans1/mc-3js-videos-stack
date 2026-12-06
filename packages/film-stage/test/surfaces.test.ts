import { describe, expect, it } from "bun:test";

import * as THREE from "three";

import {
  createCausticsPlane,
  createFlame,
  createHazeLayer,
  createPhysicalMaterial,
  createVolumetricBeam,
  createWaterSurface,
  createWetGround,
  createXRayMaterial,
  type FlamePresetName,
  MATERIAL_PRESET_IDS,
  MATERIAL_PRESETS,
  type MaterialPresetName,
  type WaterPresetName,
  type XRayPresetName,
} from "../src/surfaces";

function expectDisposedOnce(targets: THREE.EventDispatcher[], dispose: () => void) {
  const counts = targets.map(() => 0);
  targets.forEach((t, i) => t.addEventListener("dispose", () => counts[i]++));
  dispose();
  dispose();
  expect(counts).toEqual(targets.map(() => 1));
}

function expectLinearHdrShader(mat: THREE.ShaderMaterial) {
  expect(mat.fragmentShader).not.toContain("#include <tonemapping_fragment>");
  expect(mat.fragmentShader).not.toContain("#include <colorspace_fragment>");
}

describe("createWaterSurface", () => {
  it("builds horizontal MeshPhysicalMaterial with overrides, underwater doubleSide, and seamless normal DataTextures", () => {
    const water = createWaterSurface({
      preset: "pool",
      size: [20, 10],
      color: "#1199aa",
      roughness: 0.12,
      clearcoat: 0.85,
      waveScale: 0.5,
      y: -0.25,
      textureSize: 32,
    });
    expect(water.mesh.rotation.x).toBeCloseTo(-Math.PI / 2, 6);
    expect(water.mesh.position.y).toBeCloseTo(-0.25, 6);
    expect(water.material.normalMap?.repeat.toArray()).toEqual([10, 5]);
    expect(water.material.clearcoatNormalMap).not.toBe(water.material.normalMap);
    expect(water.material.normalMap?.colorSpace).toBe(THREE.NoColorSpace);

    const b = createWaterSurface({ preset: "pool", textureSize: 32 });
    const a = createWaterSurface({ preset: "ocean", textureSize: 32 });
    const dataA = (a.material.normalMap as THREE.DataTexture).image.data as Uint8Array;
    expect(dataA.length).toBe(32 * 32 * 4);

    const underwater = createWaterSurface({
      preset: "tropical",
      opacity: 0.72,
      doubleSide: true,
      textureSize: 16,
    });
    expect(underwater.material.transparent).toBe(true);
    expect(underwater.material.depthWrite).toBe(false);
    expect(underwater.material.side).toBe(THREE.DoubleSide);
    expect(
      createWaterSurface({ preset: "lava", textureSize: 16 }).material.emissiveIntensity,
    ).toBeGreaterThan(1);

    expectDisposedOnce(
      [
        water.mesh.geometry,
        water.material,
        water.material.normalMap!,
        water.material.clearcoatNormalMap!,
      ],
      water.dispose,
    );
    a.dispose();
    b.dispose();
    underwater.dispose();
  });

  it("seeks UV offsets deterministically across backward scrubs and NaN", () => {
    const water = createWaterSurface({ preset: "ocean", flowSpeed: [0.02, 0.05], textureSize: 16 });
    const normal = water.material.normalMap!;
    const coat = water.material.clearcoatNormalMap!;
    water.update(5);
    const snap = [normal.offset.x, normal.offset.y, coat.offset.x, coat.offset.y];
    expect(snap[0]).toBeCloseTo(0.1, 6);
    expect(snap[2]).not.toBeCloseTo(snap[0], 3);
    water.update(99.5);
    water.update(5);
    expect([normal.offset.x, normal.offset.y, coat.offset.x, coat.offset.y]).toEqual(snap);
    water.update(Number.NaN);
    expect(Number.isFinite(normal.offset.x)).toBe(true);
    water.dispose();
  });
});

describe("createWetGround & createHazeLayer", () => {
  it("builds HalfFloat Reflector with linear HDR shader, clamped controls, and idempotent disposal", () => {
    const wet = createWetGround({ strength: 0.65, smear: 0.04, tint: "#ddeeff", res: 128 });
    const mat = wet.mesh.material as THREE.ShaderMaterial;
    const rt = wet.mesh.getRenderTarget();
    expect(wet.mesh.isReflector).toBe(true);
    expect(rt.texture.type).toBe(THREE.HalfFloatType);
    expect(wet.mesh.userData.treatAsOpaque).toBe(true);
    expectLinearHdrShader(mat);

    wet.setStrength(-2);
    wet.setSmear(-1);
    expect(mat.uniforms.strength.value).toBe(0);
    expect(mat.uniforms.smear.value).toBe(0);
    wet.setSmear(Number.POSITIVE_INFINITY);
    expect(mat.uniforms.smear.value).toBe(0);
    expectDisposedOnce([rt, mat, wet.mesh.geometry], wet.dispose);
  });

  it("generates deterministic FBM haze wisps, grid-snaps round camera/origin, clamps opacity, and disposes", () => {
    const a = createHazeLayer({
      count: 6,
      layers: 2,
      seed: 42,
      textureSize: 32,
      variants: 2,
      span: 1000,
      y: 12,
    });
    const b = createHazeLayer({ count: 6, layers: 2, seed: 42, textureSize: 32, variants: 2 });
    expect(a.group.children.length).toBe(12);
    const texA = ((a.group.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial)
      .map as THREE.DataTexture;
    const texB = ((b.group.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial)
      .map as THREE.DataTexture;
    expect(Array.from(texA.image.data as Uint8Array)).toEqual(
      Array.from(texB.image.data as Uint8Array),
    );

    const rig = new THREE.Group();
    const cam = new THREE.PerspectiveCamera();
    rig.position.set(1400, 0, -1600);
    rig.add(cam);
    a.follow(cam);
    expect(a.group.position.toArray()).toEqual([1000, 12, -2000]);
    a.follow(cam, [100, 35, 200]);
    expect(a.group.position.toArray()).toEqual([1100, 35, -1800]);

    a.setOpacity(2.5);
    expect(((a.group.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity).toBe(
      1,
    );

    const uniqueMats = [
      ...new Set(
        a.group.children.map((c) => (c as THREE.Mesh).material as THREE.MeshBasicMaterial),
      ),
    ];
    expectDisposedOnce([(a.group.children[0] as THREE.Mesh).geometry, ...uniqueMats], a.dispose);
    expect(a.group.children.length).toBe(0);
    b.dispose();
  });
});

describe("Physical, XRay, Beam, Caustics, and Flame shaders & error guards", () => {
  it("createPhysicalMaterial preserves MATERIAL_PRESETS immutability and defines non-black sheenColor when sheen > 0", () => {
    const before = MATERIAL_PRESETS["polished-steel"].roughness;
    const mat = createPhysicalMaterial("polished-steel", { color: "#ccaa44", roughness: 0.22 });
    expect(mat.color.getHex()).toBe(0xccaa44);
    expect(MATERIAL_PRESETS["polished-steel"].roughness).toBe(before);
    mat.dispose();

    for (const id of MATERIAL_PRESET_IDS) {
      const m = createPhysicalMaterial(id);
      if (m.sheen > 0) expect(m.sheenColor.getHex(), `${id} sheenColor`).not.toBe(0);
      m.dispose();
    }
  });

  it("createXRayMaterial supports clipping planes, skinning, seekable pulse, and ghost-shell blending", () => {
    const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1.5);
    const mat = createXRayMaterial({ preset: "xray-cyan", clippingPlanes: [plane], pulse: 0.4 });
    expect(mat.clipping).toBe(true);
    expect(mat.clippingPlanes).toEqual([plane]);
    expect(mat.vertexShader).toContain("#include <skinning_vertex>");
    expect(mat.fragmentShader).toContain("#include <clipping_planes_fragment>");
    expectLinearHdrShader(mat);

    mat.update(5);
    const t1 = mat.uniforms.uTime.value;
    mat.update(42);
    mat.update(5);
    expect(mat.uniforms.uTime.value).toBe(t1);
    mat.dispose();

    const ghost = createXRayMaterial({ preset: "ghost-shell", doubleSide: false });
    expect(ghost.blending).toBe(THREE.NormalBlending);
    expect(ghost.side).toBe(THREE.FrontSide);
    ghost.dispose();
  });

  it("createVolumetricBeam, createCausticsPlane, and createFlame keep N8AO/HDR contracts, seek cleanly, and dispose", () => {
    const beam = createVolumetricBeam({ intensity: 1.4 });
    expect(beam.material.blending).toBe(THREE.AdditiveBlending);
    expectLinearHdrShader(beam.material);
    beam.setIntensity(-1);
    expect(beam.material.uniforms.uIntensity.value).toBe(0);
    expectDisposedOnce([beam.mesh.geometry, beam.material], beam.dispose);

    const caustics = createCausticsPlane({ y: 0.05 });
    expect(caustics.mesh.userData.treatAsOpaque).toBe(true);
    expectLinearHdrShader(caustics.material);
    caustics.update(5);
    const ct = caustics.material.uniforms.uTime.value;
    caustics.update(18);
    caustics.update(5);
    expect(caustics.material.uniforms.uTime.value).toBe(ct);
    expectDisposedOnce([caustics.mesh.geometry, caustics.material], caustics.dispose);

    const flame = createFlame({ preset: "campfire", intensity: 3.0 });
    expectLinearHdrShader(flame.material);
    flame.update(2.5);
    const ft = flame.material.uniforms.uTime.value;
    flame.update(19);
    flame.update(2.5);
    expect(flame.material.uniforms.uTime.value).toBe(ft);
    expectDisposedOnce([flame.mesh.geometry, flame.material], flame.dispose);
  });

  it("surface factories reject unknown and Object.prototype preset names", () => {
    for (const name of ["bogus", "toString"] as const) {
      expect(() => createWaterSurface({ preset: name as WaterPresetName })).toThrow(
        /Unknown water preset/,
      );
      expect(() => createPhysicalMaterial(name as MaterialPresetName)).toThrow(
        /Unknown material preset/,
      );
      expect(() => createXRayMaterial({ preset: name as XRayPresetName })).toThrow(
        /Unknown xray preset/,
      );
      expect(() => createFlame({ preset: name as FlamePresetName })).toThrow(
        /Unknown flame preset/,
      );
    }
  });
});
