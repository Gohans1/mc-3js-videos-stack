import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  createCelestialDisc,
  createCloudLayer,
  createSkyDome,
  createStarfield,
  createStudioBackdrop,
  type SkyPresetId,
  type StudioBackdropPresetId,
} from "../src/sky";

const expectLinearHdr = (mat: THREE.ShaderMaterial) => {
  expect(mat.fragmentShader).not.toContain("#include <tonemapping_fragment>");
  expect(mat.fragmentShader).not.toContain("#include <colorspace_fragment>");
};

describe("createSkyDome & createStudioBackdrop", () => {
  test("createSkyDome builds linear-HDR BackSide sphere, follows parented camera, and rejects unknown/prototype presets", () => {
    const scene = new THREE.Scene();
    const sky = createSkyDome({
      zenith: "#3366aa",
      horizon: "#ccdde8",
      sunDir: [-2, 4, -2],
      sunGlow: 0.8,
    });
    scene.add(sky.mesh);

    expect(sky.material.side).toBe(THREE.BackSide);
    expect(sky.material.depthWrite).toBe(false);
    expect(sky.mesh.renderOrder).toBeLessThan(0);
    expectLinearHdr(sky.material);
    expect(sky.uniforms.sunDir.value.length()).toBeCloseTo(1, 5);

    sky.set({ sunGlow: 0.3, sunDir: [0, 0, 0] });
    expect(sky.uniforms.zenith.value.getHexString()).toBe("3366aa");
    expect(sky.uniforms.sunDir.value.length()).toBeCloseTo(1, 5);

    const rig = new THREE.Group();
    rig.position.set(10, 2, -5);
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(1, 3, 4);
    rig.add(cam);
    scene.add(rig);
    sky.follow(cam);
    expect(sky.mesh.position.toArray()).toEqual([11, 5, -1]);

    sky.dispose();
    sky.dispose();
    expect(scene.children).not.toContain(sky.mesh);

    for (const bad of ["mars", "toString"] as const) {
      expect(() => createSkyDome({ preset: bad as SkyPresetId })).toThrow(/daylight/);
    }
  });

  test("createStudioBackdrop creates linear-HDR radial halo without inline dither, updates aspect, and rejects bad presets", () => {
    const scene = new THREE.Scene();
    const backdrop = createStudioBackdrop({
      edge: "#33aec4",
      halo: "#b5c1c8",
      aspect: 9 / 16,
      power: 1.5,
    });
    scene.add(backdrop.mesh);
    expect(backdrop.material.depthWrite).toBe(false);
    expect(backdrop.material.depthTest).toBe(false);
    expectLinearHdr(backdrop.material);
    expect(backdrop.material.fragmentShader).not.toContain("255.0");

    backdrop.set({ edge: "#112233", power: 2.2 });
    backdrop.setAspect(16 / 9);
    expect(backdrop.uniforms.edge.value.getHexString()).toBe("112233");
    expect(backdrop.uniforms.aspect.value).toBeCloseTo(16 / 9, 5);

    backdrop.dispose();
    backdrop.dispose();
    expect(scene.children).not.toContain(backdrop.mesh);

    for (const bad of ["invalid", "toString"] as const) {
      expect(() => createStudioBackdrop({ preset: bad as StudioBackdropPresetId })).toThrow(
        /explainer-cyan/,
      );
    }
  });
});

describe("createCloudLayer", () => {
  const quads = (layer: ReturnType<typeof createCloudLayer>) => {
    const geo = layer.mesh.geometry;
    const pos = geo.getAttribute("position");
    const col = geo.getAttribute("color");
    const idx = geo.getIndex()!;
    const out: Array<{ n: string; shade: number }> = [];
    for (let q = 0; q < idx.count / 6; q++) {
      const [a, b, c] = [0, 1, 2].map((i) =>
        new THREE.Vector3().fromBufferAttribute(pos, idx.getX(q * 6 + i)),
      );
      const n = b.clone().sub(a).cross(c.clone().sub(a)).normalize().round();
      out.push({ n: n.toArray().map(String).join(","), shade: col.getX(idx.getX(q * 6)) });
    }
    return out;
  };

  test("shades six outward faces as Minecraft does and culls shared faces across tiled seams", () => {
    const single = createCloudLayer({
      cell: 12,
      height: 4,
      grid: [
        [1, 0],
        [0, 0],
      ],
    });
    const onScreen = (v: number) => new THREE.Color(v, v, v).getStyle(THREE.SRGBColorSpace);
    const shades = Object.fromEntries(
      quads(single).map((q) => [q.n, Number(/\d+/.exec(onScreen(q.shade))![0]) / 255]),
    );
    expect(shades["0,1,0"]).toBeCloseTo(1);
    expect(shades["1,0,0"]).toBeCloseTo(0.9);
    expect(shades["0,0,1"]).toBeCloseTo(0.8);
    expect(shades["0,-1,0"]).toBeCloseTo(0.7);
    single.dispose();

    const seam = createCloudLayer({
      grid: [
        [1, 0, 0, 1],
        [0, 0, 0, 0],
      ],
    });
    expect(quads(seam).length).toBe(10);
    seam.dispose();

    const fromImg = createCloudLayer({
      image: {
        width: 2,
        height: 2,
        data: [255, 255, 255, 255, 0, 0, 0, 0, 255, 255, 255, 40, 0, 0, 0, 0],
      },
    });
    expect(quads(fromImg).length).toBe(6);
    fromImg.dispose();
  });

  test("uses two depth-before-color passes, tiles past fade distance, and drifts deterministically", () => {
    const layer = createCloudLayer({ grid: [[1]] });
    const [depth, colour] = layer.mesh.material;
    expect(depth!.colorWrite).toBe(false);
    expect(depth!.depthWrite).toBe(true);
    expect(colour).toBe(layer.material);
    expect(colour!.depthFunc).toBe(THREE.LessEqualDepth);
    layer.dispose();

    const far = createCloudLayer({
      cell: 12,
      grid: [
        [1, 0],
        [0, 0],
      ],
      fade: 50,
    });
    expect(far.uniforms.cloudSpan.value.x / 2).toBeGreaterThanOrEqual(50);
    const copies = far.uniforms.cloudSpan.value.x / 24;
    expect(quads(far).length).toBe(6 * copies * copies);
    far.dispose();

    const opts = { cell: 10, height: 3, gridSize: 16, coverage: 0.4, seed: 42, altitude: 80 };
    const a = createCloudLayer(opts),
      b = createCloudLayer(opts);
    expect(Array.from(a.mesh.geometry.getAttribute("position").array)).toEqual(
      Array.from(b.mesh.geometry.getAttribute("position").array),
    );
    const cam = new THREE.PerspectiveCamera();
    cam.position.set(250, 12, -190);
    a.follow(cam, { y: 95, origin: [500, -400] });
    a.update(5, [4, -2]);
    expect(a.uniforms.cloudShift.value.toArray()).toEqual([270, -220]);
    a.update(12, [4, -2]);
    a.update(5, [4, -2]);
    expect(a.uniforms.cloudShift.value.toArray()).toEqual([270, -220]);
    a.dispose();
    b.dispose();
  });
});

describe("createStarfield, createCelestialDisc & NaN guards", () => {
  test("createStarfield projects with xyww, avoids PRNG collapse, seeks deterministically, and disposes", () => {
    const a = createStarfield({ count: 128, radius: 350, seed: 9 });
    const b = createStarfield({ count: 128, radius: 350, seed: 9 });
    expect(a.material.vertexShader).toContain("p.xyww");
    expect(a.material.vertexShader).toContain("isOrthographic");
    expectLinearHdr(a.material);
    expect(Array.from(a.points.geometry.getAttribute("position").array)).toEqual(
      Array.from(b.points.geometry.getAttribute("position").array),
    );

    const fp = createStarfield({ count: 64, radius: 100, seed: -0x6d2b79f5 });
    const fpPos = fp.points.geometry.getAttribute("position") as THREE.BufferAttribute;
    const xs = new Set(
      Array.from({ length: fpPos.count }, (_, i) => Math.round(fpPos.getX(i) * 100)),
    );
    expect(xs.size).toBeGreaterThan(20);
    fp.dispose();

    a.update(4.5);
    a.update(9.0);
    a.update(4.5);
    expect((a.material.uniforms.uTime as { value: number }).value).toBe(4.5);
    a.dispose();
    b.dispose();
  });

  test("createCelestialDisc renders sun/moon with xyww projection and immediate set()/follow()", () => {
    const sun = createCelestialDisc({
      kind: "sun",
      shape: "square",
      dir: [0, 1, 0],
      distance: 200,
    });
    const moon = createCelestialDisc({
      kind: "moon",
      shape: "round",
      dir: [-1, 1, 0],
      distance: 150,
    });
    expect(sun.material.vertexShader).toContain("p.xyww");
    expectLinearHdr(sun.material);
    expect((sun.material.uniforms.uSquare as { value: number }).value).toBe(1);
    expect((moon.material.uniforms.uSquare as { value: number }).value).toBe(0);

    const cam = new THREE.PerspectiveCamera();
    cam.position.set(10, 5, 20);
    sun.follow(cam);
    sun.set({ dir: [1, 0, 0], distance: 180 });
    expect(sun.mesh.position.toArray()).toEqual([
      expect.closeTo(190, 4),
      expect.closeTo(5, 4),
      expect.closeTo(20, 4),
    ]);
    sun.dispose();
    moon.dispose();
  });

  test("NaN options clamp cleanly across sky, backdrop, clouds, starfield, and celestial disc", () => {
    const sky = createSkyDome({
      radius: Number.NaN,
      sunGlow: Number.NaN,
      sunDir: [Number.NaN, 1, 0],
    });
    expect(Number.isFinite(sky.uniforms.sunGlow.value)).toBe(true);
    expect(Number.isFinite(sky.uniforms.sunDir.value.x)).toBe(true);
    sky.dispose();

    const bd = createStudioBackdrop({ radius: Number.NaN, aspect: Number.NaN });
    bd.setAspect(Number.NaN);
    expect(Number.isFinite(bd.uniforms.aspect.value)).toBe(true);
    bd.dispose();

    const cl = createCloudLayer({ cell: Number.NaN, altitude: Number.NaN });
    expect(Number.isFinite(cl.mesh.position.y)).toBe(true);
    cl.dispose();

    const st = createStarfield({ count: Number.NaN, brightness: Number.NaN });
    expect(Number.isFinite((st.material.uniforms.uBrightness as { value: number }).value)).toBe(
      true,
    );
    st.dispose();

    const dc = createCelestialDisc({ distance: Number.NaN, intensity: Number.NaN });
    expect(Number.isFinite(dc.mesh.position.x)).toBe(true);
    dc.dispose();
  });
});
