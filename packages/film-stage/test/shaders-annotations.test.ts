import { describe, expect, it } from "bun:test";
import { BlendFunction, EffectAttribute, EffectPass } from "postprocessing";
import * as THREE from "three";

import { createPathRibbon, createPulsePin, createTimedInstances } from "../src/annotations";
import { createEyelidsEffect, EyelidsEffect } from "../src/eyelids";
import {
  applyPatchyAntiTiling,
  applyUnderFurnitureAO,
  applyWaterAbsorption,
} from "../src/shaders";

function compileShaderFor(material: THREE.Material) {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: `
      #include <common>
      #include <project_vertex>
    `,
    fragmentShader: `
      #include <common>
      #include <map_fragment>
      #include <roughnessmap_fragment>
      #include <normal_fragment_begin>
      #include <normal_fragment_maps>
      #include <aomap_fragment>
      #include <opaque_fragment>
    `,
  } as unknown as THREE.WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
  return shader;
}

describe("shaders hooks", () => {
  it("composes with prior hooks, injects r187-safe GLSL without redundant tonemapping/colorspace, and is idempotent", () => {
    const mat = new THREE.MeshStandardMaterial({ color: "#889977" });
    let priorCalls = 0;
    mat.customProgramCacheKey = () => "base-key";
    mat.onBeforeCompile = (s) => {
      priorCalls++;
      s.uniforms.uCustom = { value: 1 };
    };

    applyWaterAbsorption(mat, { surfaceY: 1.2, fogDensity: 0.12, absorptionRgb: [0.08, 0.04, 0.02] });
    applyWaterAbsorption(mat, { surfaceY: 99 });
    applyUnderFurnitureAO(mat, { minX: -1, maxX: 1, minZ: -2, maxZ: 2, height: 0.4, strength: 0.85 });
    applyPatchyAntiTiling(mat, { scale: 0.05, tintStrength: 0.3, roughnessSpread: 0.15, normalDampen: 0.4 });

    const shader = compileShaderFor(mat);
    expect(priorCalls).toBe(1);
    expect(shader.uniforms.uCustom.value).toBe(1);
    expect(shader.uniforms.uWaterSurfaceY.value).toBe(1.2);
    expect((shader.uniforms.uUnderFurnBounds.value as THREE.Vector4).toArray()).toEqual([-1, 1, -2, 2]);
    expect(shader.uniforms.uPatchScale.value).toBe(0.05);

    expect(mat.customProgramCacheKey()).toBe(
      "base-key:water-absorption:under-furniture-ao:patchy-anti-tiling",
    );
    expect(shader.fragmentShader).toContain("waterDepthFog");
    expect(shader.fragmentShader).toContain("underFurnitureSkyView(vUnderFurnWorld)");
    expect(shader.fragmentShader).toContain("nonPerturbedNormal");
    expect(shader.fragmentShader).not.toContain("#include <tonemapping_fragment>");
    expect(shader.fragmentShader).not.toContain("#include <colorspace_fragment>");
    expect(shader.vertexShader.match(/vWaterWorldPos/g)?.length).toBe(2);
  });
});

describe("eyelids post effect", () => {
  it("builds convolution SRC effect with clamped state updates and idempotent disposal", () => {
    const handle = createEyelidsEffect({
      aspect: 16 / 9,
      open: 0.4,
      blur: 0.8,
      desaturate: 0.6,
      doubleVision: 0.9,
    });
    expect(handle.effect).toBeInstanceOf(EyelidsEffect);
    expect(handle.effect.getAttributes() & EffectAttribute.CONVOLUTION).not.toBe(0);
    expect(handle.effect.blendMode.blendFunction).toBe(BlendFunction.SRC);
    expect(handle.effect.fragmentShader).not.toContain("#include <tonemapping_fragment>");

    handle.setOpen(-0.5);
    expect(handle.effect.uniforms.get("uOpen")?.value).toBe(0);
    handle.setOpen(1.4);
    expect(handle.effect.uniforms.get("uOpen")?.value).toBe(1);
    handle.setAspect(9 / 16);
    expect(handle.effect.uniforms.get("uAspect")?.value).toBeCloseTo(9 / 16, 6);
    handle.setState({ open: 0.25, blur: 2, desaturate: -1, doubleVision: 0.5 });
    expect(handle.effect.uniforms.get("uOpen")?.value).toBe(0.25);
    expect(handle.effect.uniforms.get("uBlur")?.value).toBe(1);
    expect(handle.effect.uniforms.get("uDesaturate")?.value).toBe(0);
    expect(handle.effect.uniforms.get("uDoubleVision")?.value).toBe(0.5);

    const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 50);
    const pass = new EffectPass(cam, handle.effect);
    expect(pass.effects).toContain(handle.effect);
    pass.dispose();
    handle.dispose();
    handle.dispose();
  });
});

describe("annotations: createPathRibbon, createPulsePin & createTimedInstances", () => {
  it("reveals ribbon segments via drawRange, orients arrow & chevrons deterministically, and pulses pin", () => {
    const pts = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(4, 0, 0), new THREE.Vector3(4, 0, 4)];
    const ribbon = createPathRibbon(pts, {
      width: 0.2,
      dashed: true,
      dashLength: 0.5,
      gapLength: 0.5,
      arrow: true,
      chevrons: 4,
      emissiveIntensity: 1.5,
    });

    const body = ribbon.group.getObjectByName("path-ribbon-body") as THREE.Mesh;
    const arrow = ribbon.group.getObjectByName("path-ribbon-arrow") as THREE.Mesh;
    const chev0 = ribbon.group.getObjectByName("path-ribbon-chevron-0") as THREE.Mesh;
    const totalCount = (body.geometry.getAttribute("position") as THREE.BufferAttribute).count;

    ribbon.show(0);
    expect(body.visible).toBe(false);
    expect(arrow.visible).toBe(false);
    expect(body.geometry.drawRange.count).toBe(0);

    ribbon.show(0.5);
    expect(body.visible).toBe(true);
    expect(arrow.visible).toBe(true);
    expect(body.geometry.drawRange.count).toBeGreaterThan(0);
    expect(body.geometry.drawRange.count).toBeLessThan(totalCount);
    expect(arrow.position.x).toBeCloseTo(4, 3);
    expect(arrow.position.z).toBeCloseTo(0, 3);

    ribbon.show(1);
    expect(body.geometry.drawRange.count).toBe(totalCount);
    expect(arrow.position.x).toBeCloseTo(4, 3);
    expect(arrow.position.z).toBeCloseTo(4, 3);

    ribbon.updateChevrons(1.25, 2);
    const snapPos = chev0.position.toArray();
    ribbon.updateChevrons(7.5, 2);
    ribbon.updateChevrons(1.25, 2);
    expect(chev0.position.toArray()).toEqual(snapPos);
    ribbon.dispose();

    const pin = createPulsePin({ radius: 0.5, rings: 2, speed: 1 });
    pin.update(0.25);
    const ring1 = pin.group.children[1] as THREE.Mesh;
    const ringMat1 = ring1.material as THREE.MeshBasicMaterial;
    const scaleSnap = ring1.scale.x;
    const opacitySnap = ringMat1.opacity;
    pin.update(2.8);
    pin.update(0.25);
    expect(ring1.scale.x).toBeCloseTo(scaleSnap, 6);
    expect(ringMat1.opacity).toBeCloseTo(opacitySnap, 6);
    pin.dispose();
  });

  it("uses 1e-4 hidden scale (never 0) and scrubs pop/rise/drop timed instances deterministically", () => {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial();
    const m0 = new THREE.Matrix4().makeTranslation(1, 2, 3);
    const m1 = new THREE.Matrix4().makeTranslation(4, 2, 6);
    const m2 = new THREE.Matrix4().makeTranslation(7, 2, 9);

    const timed = createTimedInstances(geo, mat, [
      { matrix: m0, from: 1, to: 4, mode: "pop", duration: 0.4 },
      { matrix: m1, from: 1, mode: "rise", duration: 0.5, offsetY: 2 },
      { matrix: m2, from: 1, mode: "drop", duration: 0.5, offsetY: 3 },
    ]);

    const read = (i: number) => {
      const m = new THREE.Matrix4();
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const s = new THREE.Vector3();
      timed.mesh.getMatrixAt(i, m);
      m.decompose(p, q, s);
      return { p, s };
    };

    timed.update(0.5);
    const s0Before = read(0).s;
    const s1Before = read(1).s;
    expect(s0Before.x).toBeGreaterThan(0);
    expect(s0Before.x).toBeCloseTo(1e-4, 6);
    expect(s0Before.y).toBeCloseTo(1e-4, 6);
    expect(s0Before.z).toBeCloseTo(1e-4, 6);
    expect(s1Before.x).toBeGreaterThan(0);
    expect(s1Before.x).toBeCloseTo(1e-4, 6);

    timed.update(1.0);
    expect(read(1).p.y).toBeCloseTo(0, 5);
    expect(read(2).p.y).toBeCloseTo(5, 5);

    timed.update(1.25);
    const midSnap = [read(0).s.x, read(1).p.y, read(2).p.y];
    expect(read(1).p.y).toBeGreaterThan(0);
    expect(read(1).p.y).toBeLessThan(2);
    expect(read(2).p.y).toBeGreaterThan(2);
    expect(read(2).p.y).toBeLessThan(5);

    timed.update(3.0);
    expect(read(0).s.toArray()).toEqual([1, 1, 1]);
    expect(read(1).p.y).toBeCloseTo(2, 5);
    expect(read(2).p.y).toBeCloseTo(2, 5);

    timed.update(4.0);
    const s0After = read(0).s;
    expect(s0After.x).toBeGreaterThan(0);
    expect(s0After.x).toBeCloseTo(1e-4, 6);
    expect(s0After.y).toBeCloseTo(1e-4, 6);
    expect(s0After.z).toBeCloseTo(1e-4, 6);

    timed.update(1.25);
    expect([read(0).s.x, read(1).p.y, read(2).p.y]).toEqual(midSnap);
    timed.dispose();
    geo.dispose();
    mat.dispose();
  });
});
