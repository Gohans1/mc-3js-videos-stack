import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { bakeLightWash, bakePoolGlow, bakeToeGlow, createSoftSpots } from "../src/contact";
import { createTroddenGrass } from "../src/nature";
import { createWetGround } from "../src/surfaces";
import { buildVehicleRig } from "../src/vehicle-rig";

function trackDisposals(targets: THREE.EventDispatcher<{ dispose: object }>[]) {
  const counts = targets.map(() => 0);
  targets.forEach((target, idx) => {
    target.addEventListener("dispose", () => {
      counts[idx] = counts[idx]! + 1;
    });
  });
  return counts;
}

describe("Wave-4 InstancedMesh disposal fixes", () => {
  test("createTroddenGrass.dispose invokes mesh.dispose(), disposes geometry/materials once, and detaches from scene", () => {
    const scene = new THREE.Scene();
    const grass = createTroddenGrass({
      spots: [
        { x: 0, y: 0, z: 0, turn: 0.2, size: 1 },
        { x: 1, y: 0, z: -0.5, turn: 1.1, size: 0.9 },
      ],
      blades: 6,
      seeds: 1,
    });
    scene.add(grass.mesh);

    const counts = trackDisposals([
      grass.mesh,
      grass.mesh.geometry,
      grass.material,
      grass.depthMaterial,
    ]);

    grass.dispose();
    expect(grass.mesh.parent).toBeNull();
    expect(counts).toEqual([1, 1, 1, 1]);

    grass.dispose();
    expect(counts).toEqual([1, 1, 1, 1]);
  });

  test("createSoftSpots.dispose invokes mesh.dispose(), disposes geometry/material once, and detaches from scene", () => {
    const scene = new THREE.Scene();
    const spots = createSoftSpots(4, "test-soft-spots");
    scene.add(spots.mesh);
    spots.set(0, [0, 0.01, 0], 1, 1, 0, 0.5);

    const counts = trackDisposals([
      spots.mesh,
      spots.mesh.geometry,
      spots.mesh.material as THREE.Material,
    ]);

    spots.dispose();
    expect(spots.mesh.parent).toBeNull();
    expect(counts).toEqual([1, 1, 1]);

    spots.dispose();
    expect(counts).toEqual([1, 1, 1]);
  });

  test("bakeLightWash, bakeToeGlow, and bakePoolGlow invoke mesh.dispose() once and detach from parent", () => {
    const parent = new THREE.Group();
    const wash = bakeLightWash(parent, "test-wash", "fall", 1.2, [new THREE.Matrix4()]);
    const toe = bakeToeGlow(parent, 2, 1.5, 1.1);
    const pool = bakePoolGlow(parent, "test-pool", 1.0, [{ at: [0, 0.01, 0], w: 1, d: 1 }]);

    for (const handle of [wash, toe, pool]) {
      const counts = trackDisposals([handle.mesh, handle.mesh.geometry, handle.material]);
      handle.dispose();
      expect(handle.mesh.parent).toBeNull();
      expect(counts).toEqual([1, 1, 1]);

      handle.dispose();
      expect(counts).toEqual([1, 1, 1]);
    }
  });
});

function makeReflectorRenderer() {
  let currentTarget: THREE.WebGLRenderTarget | null = null;
  let renderCalls = 0;
  const boundTargets: (THREE.WebGLRenderTarget | null)[] = [];
  const renderer = {
    xr: { enabled: false },
    shadowMap: { autoUpdate: true },
    autoClear: true,
    state: {
      buffers: { depth: { setMask() {} } },
      viewport() {},
    },
    getRenderTarget: () => currentTarget,
    setRenderTarget(target: THREE.WebGLRenderTarget | null) {
      currentTarget = target;
      boundTargets.push(target);
    },
    clear() {},
    render() {
      renderCalls++;
    },
  } as unknown as THREE.WebGLRenderer;
  return {
    renderer,
    boundTargets,
    getRenderCalls: () => renderCalls,
    reset() {
      renderCalls = 0;
      boundTargets.length = 0;
    },
  };
}

function makeVehicleAtlasRoot(width: number, height: number, readable = true): THREE.Group {
  const root = new THREE.Group();
  let atlas: THREE.Texture;
  if (readable) {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const darkWindow = x >= 1 && x <= width - 2 && y >= 1 && y <= height - 2;
        data[i] = darkWindow ? 10 : 210;
        data[i + 1] = darkWindow ? 12 : 180;
        data[i + 2] = darkWindow ? 16 : 90;
        data[i + 3] = 255;
      }
    }
    atlas = new THREE.DataTexture(data, width, height);
    atlas.needsUpdate = true;
  } else {
    atlas = new THREE.Texture();
  }

  const bodyMat = new THREE.MeshStandardMaterial({ name: "Paint", map: atlas });
  const tireMat = new THREE.MeshStandardMaterial({ name: "TireMat", color: 0x222222 });
  const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.0, 4.4), bodyMat);
  bodyMesh.name = "BodyShell";
  bodyMesh.position.set(0, 0.85, 0);
  root.add(bodyMesh);

  for (const [name, x, z] of [
    ["WheelFL", 0.85, 1.4],
    ["WheelFR", -0.85, 1.4],
    ["WheelRL", 0.85, -1.4],
    ["WheelRR", -0.85, -1.4],
  ] as const) {
    const geo = new THREE.CylinderGeometry(0.35, 0.35, 0.24, 12);
    geo.rotateZ(Math.PI / 2);
    const wheel = new THREE.Mesh(geo, tireMat);
    wheel.name = name;
    wheel.position.set(x, 0.35, z);
    root.add(wheel);
  }
  return root;
}

describe("Wave-6 wet-ground reflection guard & vehicle RG8 alpha masks", () => {
  test("createWetGround skips reflection pass under scene.overrideMaterial and when strength <= 0, and renders normally when active", () => {
    const wet = createWetGround({ res: 64, strength: 0.5 });
    const scene = new THREE.Scene();
    scene.add(wet.mesh);
    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.set(0, 2, 4);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    wet.mesh.updateMatrixWorld(true);

    const { renderer, boundTargets, getRenderCalls, reset } = makeReflectorRenderer();
    const overrideMat = new THREE.MeshDepthMaterial();

    scene.overrideMaterial = overrideMat;
    wet.mesh.onBeforeRender(renderer, scene, camera, wet.mesh.geometry, overrideMat, null);
    expect(getRenderCalls()).toBe(0);
    expect(boundTargets).toEqual([]);

    scene.overrideMaterial = null;
    wet.setStrength(0);
    wet.mesh.onBeforeRender(
      renderer,
      scene,
      camera,
      wet.mesh.geometry,
      wet.mesh.material as THREE.Material,
      null,
    );
    expect(getRenderCalls()).toBe(0);
    expect(boundTargets).toEqual([]);

    wet.setStrength(0.6);
    wet.mesh.forceUpdate = true;
    wet.mesh.onBeforeRender(
      renderer,
      scene,
      camera,
      wet.mesh.geometry,
      wet.mesh.material as THREE.Material,
      null,
    );
    expect(getRenderCalls()).toBe(1);
    expect(boundTargets).toEqual([wet.mesh.getRenderTarget(), null]);
    expect(wet.mesh.forceUpdate).toBe(false);

    reset();
    const dryWet = createWetGround({ res: 64, strength: 0 });
    scene.add(dryWet.mesh);
    dryWet.mesh.updateMatrixWorld(true);
    dryWet.mesh.onBeforeRender(
      renderer,
      scene,
      camera,
      dryWet.mesh.geometry,
      dryWet.mesh.material as THREE.Material,
      null,
    );
    expect(getRenderCalls()).toBe(0);

    overrideMat.dispose();
    dryWet.dispose();
    wet.dispose();
  });

  test("buildVehicleRig windowMasks emits RGFormat unpackAlignment=1 masks with exact .g channel values for readable and fallback atlases", () => {
    const w = 5;
    const h = 5;
    const rig = buildVehicleRig(makeVehicleAtlasRoot(w, h, true), {
      name: "MaskCar",
      length: 4.5,
      tires: /^TireMat /,
      glass: { on: /^Paint /, boxes: [[0, 0, 1, 1]], darkThreshold: 40 },
    });

    let paintMask: THREE.DataTexture | null = null;
    let glassMask: THREE.DataTexture | null = null;
    rig.body.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material as THREE.MeshStandardMaterial;
      if (!mat.alphaMap) return;
      if (mat.transparent) glassMask = mat.alphaMap as THREE.DataTexture;
      else paintMask = mat.alphaMap as THREE.DataTexture;
    });

    expect(paintMask).toBeInstanceOf(THREE.DataTexture);
    expect(glassMask).toBeInstanceOf(THREE.DataTexture);

    for (const tex of [paintMask!, glassMask!]) {
      expect(tex.format).toBe(THREE.RGFormat);
      expect(tex.unpackAlignment).toBe(1);
      expect(tex.generateMipmaps).toBe(true);
      expect(tex.minFilter).toBe(THREE.LinearMipmapLinearFilter);
      expect(tex.magFilter).toBe(THREE.LinearFilter);
      expect(tex.image.data).toBeInstanceOf(Uint8Array);
      expect((tex.image.data as Uint8Array).length).toBe(w * h * 2);
    }

    const paintData = paintMask!.image.data as Uint8Array;
    const glassData = glassMask!.image.data as Uint8Array;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dst = (y * w + x) * 2;
        const isDark = x >= 1 && x <= w - 2 && y >= 1 && y <= h - 2;
        expect([paintData[dst], paintData[dst + 1]]).toEqual(isDark ? [0, 0] : [255, 255]);
        expect([glassData[dst], glassData[dst + 1]]).toEqual(isDark ? [255, 255] : [0, 0]);
      }
    }

    const fallbackRig = buildVehicleRig(makeVehicleAtlasRoot(4, 4, false), {
      name: "FallbackMaskCar",
      length: 4.5,
      tires: /^TireMat /,
      glass: { on: /^Paint /, boxes: [[0, 0, 1, 1]], darkThreshold: 40 },
    });

    let fbPaint: THREE.DataTexture | null = null;
    let fbGlass: THREE.DataTexture | null = null;
    fallbackRig.body.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = obj.material as THREE.MeshStandardMaterial;
      if (!mat.alphaMap) return;
      if (mat.transparent) fbGlass = mat.alphaMap as THREE.DataTexture;
      else fbPaint = mat.alphaMap as THREE.DataTexture;
    });

    expect(fbPaint!.format).toBe(THREE.RGFormat);
    expect(fbPaint!.unpackAlignment).toBe(1);
    expect(Array.from(fbPaint!.image.data as Uint8Array)).toEqual([255, 255]);
    expect(fbGlass!.format).toBe(THREE.RGFormat);
    expect(fbGlass!.unpackAlignment).toBe(1);
    expect(Array.from(fbGlass!.image.data as Uint8Array)).toEqual([0, 0]);
  });
});
