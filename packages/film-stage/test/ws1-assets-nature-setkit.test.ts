import { describe, expect, test } from "bun:test";

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";

import {
  loadModel,
  loadSky,
  loadSurface,
  sanitizeMaterials,
  toFloatAttributes,
} from "../src/assets";
import { bakeSkyFadeProbe, capSkySun } from "../src/bounce";
import {
  bleedRgbaPixels,
  createAcaciaTree,
  createFoliageMaterial,
  createImpactDent,
  createLayeredTerrain,
  createSpruceTree,
} from "../src/nature";
import {
  createInstancedBoxBatch,
  flattenMeshes,
  GeometryBatch,
  splitMeshByPredicate,
  splitMeshClusters,
  stripBelow,
} from "../src/set-kit";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

async function withMockImageDom<T>(run: () => Promise<T>): Promise<T> {
  const had = "document" in globalThis;
  const prev = Reflect.get(globalThis, "document");
  Reflect.set(globalThis, "document", {
    createElementNS() {
      const el = new EventTarget() as EventTarget & {
        src: string;
        complete: boolean;
        naturalWidth: number;
        naturalHeight: number;
      };
      el.complete = false;
      el.naturalWidth = 1;
      el.naturalHeight = 1;
      Object.defineProperty(el, "src", {
        set(url: string) {
          fetch(url)
            .then((res) => {
              el.complete = true;
              el.dispatchEvent(new Event(res.ok ? "load" : "error"));
            })
            .catch(() => el.dispatchEvent(new Event("error")));
        },
      });
      return el;
    },
  });
  try {
    return await run();
  } finally {
    if (had) Reflect.set(globalThis, "document", prev);
    else Reflect.deleteProperty(globalThis, "document");
  }
}

describe("WS-1 FIX-06 quantized attribute promotion", () => {
  test("toFloatAttributes de-normalizes Int16/Int8 and InterleavedBufferAttribute without overflow", () => {
    const geo = new THREE.BufferGeometry();
    const int16 = new Int16Array([32767, 0, -32767, 16384, 32767, 0, 0, -16384, 32767]);
    geo.setAttribute("position", new THREE.BufferAttribute(int16, 3, true));
    const interleaved = new THREE.InterleavedBuffer(new Int8Array([0, 127, 0, 0, 127, 0, 0, 0, 0, 0, 127, 0]), 4);
    geo.setAttribute("normal", new THREE.InterleavedBufferAttribute(interleaved, 3, 0, true));

    toFloatAttributes(geo);
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
    expect(pos.array).toBeInstanceOf(Float32Array);
    expect(pos.normalized).toBe(false);
    expect(pos.getX(0)).toBeCloseTo(1, 3);
    expect(pos.getZ(0)).toBeCloseTo(-1, 3);
    expect(nor.array).toBeInstanceOf(Float32Array);
    expect(nor.getY(0)).toBeCloseTo(1, 2);

    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(5, 2, -3));
    expect(pos.getX(0)).toBeCloseTo(6, 3);
    expect(pos.getY(0)).toBeCloseTo(2, 3);
  });

  test("GeometryBatch.add and createImpactDent safely promote quantized Int16 positions", () => {
    const qGeo = new THREE.BufferGeometry();
    qGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Int16Array([0, 0, 0, 16384, 0, 0, 0, 0, 16384]), 3, true),
    );
    const batch = new GeometryBatch();
    batch.add("mat", qGeo, 10, 0, 0);
    const [merged] = batch.meshes({ mat: [new THREE.MeshStandardMaterial(), "#ffffff"] }, "q");
    const pos = merged!.geometry.getAttribute("position") as THREE.BufferAttribute;
    expect(pos.array).toBeInstanceOf(Float32Array);
    expect(pos.getX(0)).toBeCloseTo(10, 3);
    expect(pos.getX(1)).toBeCloseTo(10.5, 2);

    const dent = createImpactDent(
      qGeo,
      { x: -1, z: -1, cell: 1, side: 4, depth: new Float32Array(16).fill(-0.2) },
      () => 0,
    );
    dent.press(1);
    const afterPos = qGeo.getAttribute("position") as THREE.BufferAttribute;
    expect(afterPos.array).toBeInstanceOf(Float32Array);
    expect(afterPos.getY(0)).toBeCloseTo(-0.2, 3);
  });
});

describe("WS-1 FIX-20 loadSky luminance summary, keepEquirect guard & actionable errors", () => {
  test("computes finite average/luminance before disposing equirect and guards backdrop !== none", async () => {
    const w = 16;
    const h = 8;
    const makeHdr = () => {
      const data = new Float32Array(w * h * 4).fill(0.5);
      const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
      tex.image = { width: w, height: h, data };
      return tex;
    };
    const origHdr = HDRLoader.prototype.loadAsync;
    const origPmrem = THREE.PMREMGenerator.prototype.fromEquirectangular;
    const origDispose = THREE.PMREMGenerator.prototype.dispose;
    HDRLoader.prototype.loadAsync = async () => makeHdr();
    THREE.PMREMGenerator.prototype.fromEquirectangular = () =>
      ({ texture: new THREE.CubeTexture(), dispose() {} }) as unknown as THREE.WebGLRenderTarget;
    THREE.PMREMGenerator.prototype.dispose = () => {};
    const renderer = {} as THREE.WebGLRenderer;
    try {
      const drawnByFilm = await loadSky(renderer, "none.hdr", { backdrop: "none", sun: "sky" });
      expect(drawnByFilm.hasEquirect).toBe(true);
      expect(drawnByFilm.equirect.image.width).toBe(w);
      expect(THREE.DataUtils.fromHalfFloat(drawnByFilm.equirect.image.data![0]!)).toBeCloseTo(0.5, 2);
      drawnByFilm.dispose();

      const noneSky = await loadSky(renderer, "none.hdr", { backdrop: "none", sun: "sky", keepEquirect: false });
      expect((noneSky.equirect.image as { data: unknown }).data).toBeNull();
      expect(noneSky.hasEquirect).toBe(false);
      expect(Number.isFinite(noneSky.luminance)).toBe(true);
      expect(noneSky.luminance).toBeGreaterThan(0.1);
      expect(noneSky.average.r).toBeGreaterThan(0.1);
      expect(() => capSkySun(noneSky.equirect)).toThrow(/keepEquirect: true/);
      expect(() => bakeSkyFadeProbe(renderer, noneSky.equirect)).toThrow(/keepEquirect: true/);
      noneSky.dispose();

      const sphereSky = await loadSky(renderer, "sphere.hdr", {
        backdrop: "sphere",
        keepEquirect: false,
      });
      expect(sphereSky.hasEquirect).toBe(true);
      expect((sphereSky.equirect.source.data as { data?: unknown })?.data).not.toBeNull();
      sphereSky.dispose();
    } finally {
      HDRLoader.prototype.loadAsync = origHdr;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origPmrem;
      THREE.PMREMGenerator.prototype.dispose = origDispose;
    }
  });
});

describe("loadSky without a backdrop", () => {
  test("a soft sky's picture leaves the card after its light is baked, until the film draws it", async () => {
    const w = 16;
    const h = 8;
    const equirect = new THREE.DataTexture(new Float32Array(w * h * 4).fill(0.5), w, h, THREE.RGBAFormat, THREE.FloatType);
    const origHdr = HDRLoader.prototype.loadAsync;
    const origPmrem = THREE.PMREMGenerator.prototype.fromEquirectangular;
    const origDispose = THREE.PMREMGenerator.prototype.dispose;
    const events: string[] = [];
    equirect.addEventListener("dispose", () => events.push("off the card"));
    HDRLoader.prototype.loadAsync = async () => equirect;
    THREE.PMREMGenerator.prototype.fromEquirectangular = () => {
      events.push("light baked");
      return { texture: new THREE.CubeTexture(), dispose() {} } as unknown as THREE.WebGLRenderTarget;
    };
    THREE.PMREMGenerator.prototype.dispose = () => {};
    try {
      const sky = await loadSky({} as THREE.WebGLRenderer, "soft.hdr", { backdrop: "none", sun: "sky", groundBounce: false });
      expect(events).toEqual(["light baked", "off the card"]);
      expect(sky.equirect.image.data).not.toBeNull();
    } finally {
      HDRLoader.prototype.loadAsync = origHdr;
      THREE.PMREMGenerator.prototype.fromEquirectangular = origPmrem;
      THREE.PMREMGenerator.prototype.dispose = origDispose;
    }
  });
});

describe("WS-1 FIX-21 & FIX-22 material sanitization, cloning & buffer retry", () => {
  test("sanitizeMaterials fixes opaque BLEND before convertUnlit, computes normals, fixes false metals safely, and clamps roughness with map", () => {
    const root = new THREE.Group();
    const opaqueTex = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255]), 1, 1);
    const alphaTex = new THREE.DataTexture(new Uint8Array([120, 120, 120, 128]), 1, 1);

    const opaqueBlendUnlit = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ map: opaqueTex, transparent: true, depthWrite: false }),
    );
    const realGlass = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshPhysicalMaterial({ transparent: true, opacity: 0.4, transmission: 0.9 }),
    );
    const semiAlpha = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ map: alphaTex, transparent: true, depthWrite: false }),
    );
    const falseWood = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ name: "OakWood", metalness: 1, roughness: 0.7 }),
    );
    const chrome = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ name: "ChromeTrim", metalness: 1, roughness: 0.05 }),
    );
    const steelWall = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ name: "steel_wall", metalness: 1, roughness: 0.2 }),
    );
    const wetGround = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ roughness: 0.02, roughnessMap: opaqueTex, metalness: 0 }),
    );
    const noNormalsGeo = new THREE.BufferGeometry();
    noNormalsGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3),
    );
    const noNormalsMesh = new THREE.Mesh(noNormalsGeo, new THREE.MeshStandardMaterial());

    root.add(opaqueBlendUnlit, realGlass, semiAlpha, falseWood, chrome, steelWall, wetGround, noNormalsMesh);
    const report = sanitizeMaterials(root, { convertUnlit: true });

    expect(opaqueBlendUnlit.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect((opaqueBlendUnlit.material as THREE.MeshStandardMaterial).transparent).toBe(false);
    expect((opaqueBlendUnlit.material as THREE.MeshStandardMaterial).depthWrite).toBe(true);
    expect((realGlass.material as THREE.MeshPhysicalMaterial).transparent).toBe(true);
    expect((semiAlpha.material as THREE.MeshStandardMaterial).transparent).toBe(true);
    expect((falseWood.material as THREE.MeshStandardMaterial).metalness).toBe(0);
    expect((chrome.material as THREE.MeshStandardMaterial).metalness).toBe(1);
    expect((steelWall.material as THREE.MeshStandardMaterial).metalness).toBe(1);
    expect((wetGround.material as THREE.MeshStandardMaterial).roughness).toBeGreaterThanOrEqual(0.15);
    expect(noNormalsGeo.getAttribute("normal")).toBeDefined();
    expect(report.fixedOpaqueBlend).toBe(1);
    expect(report.fixedFalseMetals).toBe(1);
    expect(report.computedNormals).toBe(1);
  });

  test("loadModel clones materials even without sanitize and retries transient GLTFLoader buffer failures", async () => {
    const origGltf = GLTFLoader.prototype.loadAsync;
    let attempts = 0;
    GLTFLoader.prototype.loadAsync = async (url: string) => {
      attempts++;
      if (url.includes("transient-buf") && attempts === 1) {
        throw new Error('THREE.GLTFLoader: Failed to load buffer "mesh.bin".');
      }
      if (url.includes("missing-buf-404")) {
        throw Object.assign(
          new Error('THREE.GLTFLoader: Failed to load buffer "missing.bin" responded with 404'),
          { status: 404 },
        );
      }
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.4 })));
      return { scene: g, animations: [] } as never;
    };
    try {
      const a = await loadModel("https://example.invalid/transient-buf.glb");
      const b = await loadModel("https://example.invalid/transient-buf.glb");
      expect(attempts).toBe(2);
      const matA = (a.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
      const matB = (b.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
      expect(matA).not.toBe(matB);
      matA.roughness = 0.9;
      expect(matB.roughness).toBeCloseTo(0.4, 5);

      const before404 = attempts;
      await expect(loadModel("https://example.invalid/missing-buf-404.glb")).rejects.toThrow(/404/);
      expect(attempts - before404).toBe(1);
    } finally {
      GLTFLoader.prototype.loadAsync = origGltf;
    }
  });

  test("loadSurface attaches roughnessFloor shader hook when requested", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        if (new URL(req.url).pathname.endsWith("/surface.json")) {
          return Response.json({ map: "c.png", roughnessMap: "r.png" });
        }
        return new Response(PNG_1X1, { headers: { "content-type": "image/png" } });
      },
    });
    try {
      await withMockImageDom(async () => {
        const mat = await loadSurface(`${server.url}ground/`, { roughnessFloor: 0.6 });
        const shader = {
          vertexShader: "",
          fragmentShader: "#include <common>\n#include <roughnessmap_fragment>",
          uniforms: {},
        } as unknown as THREE.WebGLProgramParametersWithUniforms;
        mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
        expect(shader.fragmentShader).toContain("uMinRoughness");
        expect(shader.fragmentShader).toContain("max(roughnessFactor, uMinRoughness)");
      });
    } finally {
      server.stop(true);
    }
  });
});

describe("WS-1 FIX-23 & FIX-24 nature and set-kit fixes", () => {
  test("createFoliageMaterial defaults shaded to false, procedural trees opt in, and depth gets SHARP_ALPHA_GLSL", () => {
    const generic = createFoliageMaterial({ leaf: true });
    expect(generic.material.vertexColors).toBe(false);
    const depthShader = {
      vertexShader: "#include <common>\n#include <begin_vertex>",
      fragmentShader: "#include <common>\n#include <alphatest_fragment>",
      uniforms: {},
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    generic.depth.onBeforeCompile(depthShader, {} as THREE.WebGLRenderer);
    expect(depthShader.fragmentShader).toContain("textureSize(map, 0)");
    generic.dispose();

    const acacia = createAcaciaTree({ seed: 3 });
    expect(acacia.wood.material.vertexColors).toBe(true);
    expect(acacia.leaf.material.vertexColors).toBe(true);
    acacia.dispose();

    const spruce = createSpruceTree({ seed: 5 });
    expect(spruce.wood.material.vertexColors).toBe(true);
    expect(spruce.leaf.material.vertexColors).toBe(true);
    spruce.dispose();
  });

  test("createLayeredTerrain resolves pack-surface surface.json and respects roughness & uMinRoughness", async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const p = new URL(req.url).pathname;
        if (p.endsWith("/surface.json")) {
          return Response.json({
            map: "mud_diff.jpg",
            normalMap: "mud_nor_gl.jpg",
            roughnessMap: "mud_arm.jpg",
          });
        }
        return new Response(PNG_1X1, { headers: { "content-type": "image/jpeg" } });
      },
    });
    try {
      await withMockImageDom(async () => {
        const terrain = await createLayeredTerrain({
          xs: [0, 1],
          zs: [0, 1],
          heightAt: () => 0,
          minRoughness: 0.62,
          layers: [
            { folder: `${server.url}mud`, tile: 2 },
            { tile: 2 },
            { tile: 2 },
          ],
        });
        expect(terrain.uniforms.uMinRoughness!.value).toBeCloseTo(0.62, 5);
        const shader = {
          vertexShader: "#include <common>\n#include <begin_vertex>",
          fragmentShader:
            "#include <common>\n#include <map_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <aomap_fragment>",
          uniforms: {},
        } as unknown as THREE.WebGLProgramParametersWithUniforms;
        terrain.material.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
        expect(shader.fragmentShader).toContain("gSoil.arm.g * roughness");
        expect(shader.fragmentShader).toContain("uMinRoughness");
        terrain.dispose();
      });
    } finally {
      server.stop(true);
    }
  });

  test("buildSubsetGeometry preserves multi-material groups, normalizeBatchGeometry computes unit normals, and bleedRgbaPixels preserves dark opaque interiors while bleeding transparent fringes", () => {
    const multiGeo = new THREE.BoxGeometry(2, 2, 2);
    const mats = Array.from({ length: 6 }, (_, i) => new THREE.MeshStandardMaterial({ name: `m${i}` }));
    const mesh = new THREE.Mesh(multiGeo, mats);

    const { partA, partB } = splitMeshByPredicate(mesh, (a, b, c) => (a.y + b.y + c.y) / 3 >= 0);
    expect(partA.geometry.groups.length).toBeGreaterThan(0);
    expect(partB.geometry.groups.length).toBeGreaterThan(0);
    expect(partA.geometry.groups.reduce((s, g) => s + g.count, 0)).toBe(partA.geometry.index!.count);

    const clusters = splitMeshClusters(mesh, (c) => (c.x >= 0 ? "pos" : "neg"));
    expect(clusters.get("pos")!.geometry.groups.length).toBeGreaterThan(0);

    const strippedMesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), mats);
    const wrap = new THREE.Group().add(strippedMesh);
    expect(stripBelow(wrap, 0.5)).toBeGreaterThan(0);
    expect(strippedMesh.geometry.groups.length).toBeGreaterThan(0);

    const noNorm = new THREE.BufferGeometry();
    noNorm.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 0, -1], 3),
    );
    const flat = flattenMeshes(new THREE.Mesh(noNorm, new THREE.MeshStandardMaterial()));
    const flatNor = flat[0]!.geometry.getAttribute("normal") as THREE.BufferAttribute;
    expect(Math.hypot(flatNor.getX(0), flatNor.getY(0), flatNor.getZ(0))).toBeCloseTo(1, 4);
    expect(flatNor.getY(0)).toBeCloseTo(1, 4);

    const mat = new THREE.MeshStandardMaterial();
    const batch = createInstancedBoxBatch({ worldMetreUv: true });
    batch.add([0, 0, 0], [1, 1, 1], mat);
    const built = batch.build();
    const inst = built.children[0] as THREE.InstancedMesh;
    expect(inst.material).not.toBe(mat);
    expect(mat.customProgramCacheKey()).not.toContain("world-metre-uv");
    batch.dispose();

    const data = new Uint8ClampedArray([
      0, 0, 0, 255,
      60, 140, 40, 255,
      0, 0, 0, 5,
    ]);
    bleedRgbaPixels(data, 3, 1);
    expect(Array.from(data.slice(0, 4))).toEqual([0, 0, 0, 255]);
    expect(Array.from(data.slice(4, 8))).toEqual([60, 140, 40, 255]);
    expect(Array.from(data.slice(8, 12))).toEqual([60, 140, 40, 5]);

    const halo = new Uint8ClampedArray([
      10, 20, 10, 80,
      50, 120, 30, 255,
      255, 255, 255, 8,
    ]);
    bleedRgbaPixels(halo, 3, 1);
    expect(Array.from(halo.slice(0, 4))).toEqual([50, 120, 30, 80]);
    expect(Array.from(halo.slice(4, 8))).toEqual([50, 120, 30, 255]);
    expect(Array.from(halo.slice(8, 12))).toEqual([50, 120, 30, 8]);
  });
});
