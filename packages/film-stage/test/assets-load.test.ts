import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { loadModel, loadSky, loadSurface, sanitizeMaterials } from "../src/assets";

describe("loadModel loads a model as it should be seen", () => {
  const triangle = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
  const node = (name: string, lod?: number) => ({
    name,
    mesh: 0,
    ...(lod ? { extras: { lod: { index: lod, mesh: name.replace(/_LOD\d$/, "") } } } : {}),
  });
  const megascan = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1, 2, 3] }],
    nodes: [node("SM_VarA"), node("SM_VarA_LOD1", 1), node("SM_VarB"), node("SM_VarB_LOD1", 1)],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: "VEC3",
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
    bufferViews: [{ buffer: 0, byteLength: triangle.length }],
    buffers: [
      {
        byteLength: triangle.length,
        uri: `data:application/octet-stream;base64,${triangle.toString("base64")}`,
      },
    ],
  };

  async function withGltfServer(
    doc: Record<string, unknown>,
    file: string,
    run: (model: THREE.Object3D) => void,
  ) {
    const server = Bun.serve({ port: 0, fetch: () => Response.json(doc) });
    const hasProgressEvent = "ProgressEvent" in globalThis;
    if (!hasProgressEvent) Reflect.set(globalThis, "ProgressEvent", class extends Event {});
    try {
      run(await loadModel(`${server.url}${file}`));
    } finally {
      if (!hasProgressEvent) Reflect.deleteProperty(globalThis, "ProgressEvent");
      server.stop(true);
    }
  }

  test("a Megascans glTF keeps each variant's full-detail mesh and drops its lower LODs", async () => {
    await withGltfServer(megascan, "fern.gltf", (model) => {
      expect(model.children.map((c) => c.name)).toEqual(["SM_VarA", "SM_VarB"]);
    });
  });

  test("keeps lower-LOD meshes when a glTF has no primary mesh at all", async () => {
    const lowerOnly = {
      ...megascan,
      scenes: [{ nodes: [0, 1] }],
      nodes: [node("SM_VarA_LOD1", 1), node("SM_VarB_LOD2", 2)],
    };
    await withGltfServer(lowerOnly, "lower-only.gltf", (model) => {
      expect(model.children.map((c) => c.name)).toEqual(["SM_VarA_LOD1", "SM_VarB_LOD2"]);
    });
  });

  test("disables frustum culling on loaded SkinnedMesh while keeping static Mesh frustumCulled", async () => {
    const joints = Buffer.from(new Uint16Array(12).buffer);
    const weights = Buffer.from(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]).buffer);
    const ibm = Buffer.from(new Float32Array(new THREE.Matrix4().identity().elements).buffer);
    const chunks = [triangle, joints, weights, ibm];
    const bin = Buffer.concat(chunks);
    let offset = 0;
    const bufferViews = chunks.map((c) => {
      const view = { buffer: 0, byteOffset: offset, byteLength: c.length };
      offset += c.length;
      return view;
    });
    const riggedGltf = {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0, 1, 2] }],
      nodes: [
        { name: "RootBone" },
        { name: "RiggedPart", mesh: 0, skin: 0 },
        { name: "StaticPart", mesh: 1 },
      ],
      skins: [{ joints: [0], inverseBindMatrices: 3 }],
      meshes: [
        { primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] },
        { primitives: [{ attributes: { POSITION: 0 } }] },
      ],
      accessors: [
        ...megascan.accessors,
        { bufferView: 1, componentType: 5123, count: 3, type: "VEC4" },
        { bufferView: 2, componentType: 5126, count: 3, type: "VEC4" },
        { bufferView: 3, componentType: 5126, count: 1, type: "MAT4" },
      ],
      bufferViews,
      buffers: [
        {
          byteLength: bin.length,
          uri: `data:application/octet-stream;base64,${bin.toString("base64")}`,
        },
      ],
    };

    await withGltfServer(riggedGltf, "rigged.gltf", (model) => {
      const rigged = model.getObjectByName("RiggedPart");
      const staticPart = model.getObjectByName("StaticPart");
      expect(rigged).toBeInstanceOf(THREE.SkinnedMesh);
      expect(rigged?.frustumCulled).toBe(false);
      expect(staticPart).toBeInstanceOf(THREE.Mesh);
      expect(staticPart).not.toBeInstanceOf(THREE.SkinnedMesh);
      expect(staticPart?.frustumCulled).toBe(true);
    });
  });
});

describe("loadSurface configures texture repeat and wrapping for surfaces vs decals", () => {
  const PNG_1X1 = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  );

  async function withSurfaceServer(
    surfaceJson: Record<string, unknown>,
    run: (baseUrl: string) => Promise<void>,
  ) {
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path.endsWith("/surface.json")) return Response.json(surfaceJson);
        return new Response(PNG_1X1, { headers: { "content-type": "image/png" } });
      },
    });
    const hadDocument = "document" in globalThis;
    const prevDocument = Reflect.get(globalThis, "document");
    Reflect.set(globalThis, "document", {
      createElementNS(_ns: string, _tag: string) {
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
      await run(`${server.url}tex/`);
    } finally {
      if (hadDocument) Reflect.set(globalThis, "document", prevDocument);
      else Reflect.deleteProperty(globalThis, "document");
      server.stop(true);
    }
  }

  test("defaults a decal with tile metadata to repeat [1, 1] and ClampToEdgeWrapping", async () => {
    await withSurfaceServer(
      {
        map: "color.png",
        normalMap: "normal.png",
        alphaMap: "alpha.png",
        tile: [0.8, 0.8],
        decal: true,
      },
      async (url) => {
        const mat = await loadSurface(url);
        expect(mat.map?.repeat.toArray()).toEqual([1, 1]);
        expect(mat.map?.wrapS).toBe(THREE.ClampToEdgeWrapping);
        expect(mat.map?.wrapT).toBe(THREE.ClampToEdgeWrapping);
        expect(mat.normalMap?.repeat.toArray()).toEqual([1, 1]);
        expect(mat.normalMap?.wrapS).toBe(THREE.ClampToEdgeWrapping);
        expect(mat.alphaMap?.wrapS).toBe(THREE.ClampToEdgeWrapping);
      },
    );
  });

  test("honors explicit repeat on a decal with RepeatWrapping when tiling is requested", async () => {
    await withSurfaceServer({ map: "color.png", tile: [0.8, 0.8], decal: true }, async (url) => {
      const mat = await loadSurface(url, { repeat: [2, 1] });
      expect(mat.map?.repeat.toArray()).toEqual([2, 1]);
      expect(mat.map?.wrapS).toBe(THREE.RepeatWrapping);
      expect(mat.map?.wrapT).toBe(THREE.RepeatWrapping);
    });
  });

  test("keeps ClampToEdgeWrapping when a decal explicitly asks for repeat [1, 1]", async () => {
    await withSurfaceServer({ map: "color.png", tile: [0.8, 0.8], decal: true }, async (url) => {
      const mat = await loadSurface(url, { repeat: [1, 1] });
      expect(mat.map?.repeat.toArray()).toEqual([1, 1]);
      expect(mat.map?.wrapS).toBe(THREE.ClampToEdgeWrapping);
      expect(mat.map?.wrapT).toBe(THREE.ClampToEdgeWrapping);
    });
  });

  test("tiles a non-decal surface by 1 / tile with RepeatWrapping", async () => {
    await withSurfaceServer(
      { map: "color.png", normalMap: "normal.png", tile: [0.8, 0.8] },
      async (url) => {
        const mat = await loadSurface(url);
        expect(mat.map?.repeat.x).toBeCloseTo(1.25, 5);
        expect(mat.map?.repeat.y).toBeCloseTo(1.25, 5);
        expect(mat.map?.wrapS).toBe(THREE.RepeatWrapping);
        expect(mat.map?.wrapT).toBe(THREE.RepeatWrapping);
        expect(mat.normalMap?.repeat.x).toBeCloseTo(1.25, 5);
        expect(mat.normalMap?.wrapS).toBe(THREE.RepeatWrapping);
      },
    );
  });

  test("omits missing optional maps so MeshStandardMaterial emits no undefined-parameter warnings", async () => {
    const warnings: string[] = [];
    const prevWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "));
    try {
      await withSurfaceServer({ map: "color.png", normalMap: "normal.png" }, async (url) => {
        const mat = await loadSurface(url);
        expect(mat.map).toBeInstanceOf(THREE.Texture);
        expect(mat.normalMap).toBeInstanceOf(THREE.Texture);
        expect(mat.aoMap).toBeNull();
        expect(mat.roughnessMap).toBeNull();
        expect(mat.metalnessMap).toBeNull();
        expect(mat.alphaMap).toBeNull();
        expect(mat.emissiveMap).toBeNull();
        expect(mat.emissive.getHex()).toBe(0x000000);
      });
    } finally {
      console.warn = prevWarn;
    }
    expect(warnings).toEqual([]);
  });

  test("rejects combining breakTiling with a non-zero displacementScale", async () => {
    await withSurfaceServer(
      { map: "color.png", displacementMap: "disp.png", tile: [2, 2] },
      async (url) => {
        await expect(
          loadSurface(url, { breakTiling: true, displacementScale: 0.05 }),
        ).rejects.toThrow(/breakTiling.*displacementScale|displacement.*hex/i);
      },
    );
  });

  test("allows breakTiling when displacementScale is zero", async () => {
    await withSurfaceServer(
      { map: "color.png", displacementMap: "disp.png", tile: [2, 2] },
      async (url) => {
        const mat = await loadSurface(url, { breakTiling: true, displacementScale: 0 });
        expect(mat.displacementMap).toBeNull();
        expect(typeof mat.onBeforeCompile).toBe("function");
      },
    );
  });

  test("rejects variant: 0 with the 1-indexed colour variant error instead of loading variant 1", async () => {
    await withSurfaceServer(
      { map: "col1.png", colors: ["col1.png", "col2.png"], tile: [1, 1] },
      async (url) => {
        await expect(loadSurface(url, { variant: 0 })).rejects.toThrow(/colour variants 1 to 2/);
      },
    );
  });

  test("applies side option to MeshStandardMaterial when provided and defaults to FrontSide", async () => {
    await withSurfaceServer(
      { map: "leaf.png", alphaMap: "alpha.png", tile: [1, 1] },
      async (url) => {
        const doubleSided = await loadSurface(url, { side: THREE.DoubleSide });
        const frontSided = await loadSurface(url);
        expect(doubleSided.side).toBe(THREE.DoubleSide);
        expect(frontSided.side).toBe(THREE.FrontSide);
      },
    );
  });

  test("loads emissiveMap as sRGB with white emissive colour and configurable emissiveIntensity", async () => {
    await withSurfaceServer(
      { map: "color.png", emissiveMap: "emission.png", tile: [2, 2] },
      async (url) => {
        const defaultGlow = await loadSurface(url);
        expect(defaultGlow.emissiveMap).toBeInstanceOf(THREE.Texture);
        expect(defaultGlow.emissiveMap?.colorSpace).toBe(THREE.SRGBColorSpace);
        expect(defaultGlow.emissiveMap?.repeat.toArray()).toEqual([0.5, 0.5]);
        expect(defaultGlow.emissiveMap?.wrapS).toBe(THREE.RepeatWrapping);
        expect(defaultGlow.emissive.getHex()).toBe(0xffffff);
        expect(defaultGlow.emissiveIntensity).toBe(1);

        const brightGlow = await loadSurface(url, { emissiveIntensity: 2.5 });
        expect(brightGlow.emissiveIntensity).toBe(2.5);

        const mutedGlow = await loadSurface(url, { emissiveIntensity: 0 });
        expect(mutedGlow.emissiveIntensity).toBe(0);
      },
    );
  });

  test("hex-tiles emissivemap_fragment alongside other maps when breakTiling is enabled", async () => {
    await withSurfaceServer(
      { map: "color.png", emissiveMap: "emission.png", tile: [1, 1] },
      async (url) => {
        const mat = await loadSurface(url, { breakTiling: true });
        const shader = {
          fragmentShader: THREE.ShaderLib.standard.fragmentShader,
        } as THREE.WebGLProgramParametersWithUniforms;
        mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
        expect(shader.fragmentShader).toContain("hexMap( map, vMapUv )");
        expect(shader.fragmentShader).toContain("hexTex( emissiveMap, vEmissiveMapUv )");
      },
    );
  });
});

describe("loadSky.apply clears stale texture background when switching backdrop modes", () => {
  test("clears sphere equirect background for none and grounded while keeping a Color background and emitting no THREE.Source deprecation warning", async () => {
    const warnings: string[] = [];
    const prevWarn = console.warn;
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "));
    const hdr = Buffer.concat([
      Buffer.from("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n", "ascii"),
      Buffer.alloc(32, 128),
    ]);
    const server = Bun.serve({ port: 0, fetch: () => new Response(hdr) });
    const hasProgress = "ProgressEvent" in globalThis;
    if (!hasProgress) Reflect.set(globalThis, "ProgressEvent", class extends Event {});
    const renderer = {
      coordinateSystem: THREE.WebGLCoordinateSystem,
      xr: { enabled: false },
      getRenderTarget: () => null,
      getActiveCubeFace: () => 0,
      getActiveMipmapLevel: () => 0,
      setRenderTarget: () => {},
      render: () => {},
    } as unknown as THREE.WebGLRenderer;
    const skies: Awaited<ReturnType<typeof loadSky>>[] = [];
    try {
      const url = `${server.url}sky.hdr`;
      const [sphere, none, grounded] = await Promise.all(
        (["sphere", "none", "grounded"] as const).map((b) =>
          loadSky(renderer, url, { backdrop: b }),
        ),
      );
      skies.push(sphere, none, grounded);
      const scene = new THREE.Scene();
      sphere.apply(scene);
      expect(scene.background).toBe(sphere.equirect);
      none.apply(scene);
      expect(scene.background).toBeNull();
      sphere.apply(scene);
      grounded.apply(scene);
      expect(scene.background).toBeNull();
      const solid = new THREE.Color(0x112233);
      scene.background = solid;
      none.apply(scene);
      expect(scene.background).toBe(solid);
      expect(warnings.filter((w) => w.includes("THREE.Source"))).toEqual([]);
    } finally {
      console.warn = prevWarn;
      for (const s of skies) s.dispose();
      if (!hasProgress) Reflect.deleteProperty(globalThis, "ProgressEvent");
      server.stop(true);
    }
  });

  test("defaults sun to key when an HDRI has a hard sun and to sky when soft, while honoring explicit overrides", async () => {
    const W = 64,
      H = 32;
    const rgbe = ([r, g, b]: number[]) => {
      const e = Math.floor(Math.log2(Math.max(r!, g!, b!))) + 1;
      const scale = 256 / 2 ** e;
      return [Math.floor(r! * scale), Math.floor(g! * scale), Math.floor(b! * scale), e + 128];
    };
    const makeHdr = (withSun: boolean) => {
      const header = `#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${H} +X ${W}\n`;
      const pixels = Array.from({ length: W * H }, (_, i) =>
        rgbe(withSun && i === 4 * W + 20 ? [500_000, 500_000, 400_000] : [0.5, 0.7, 1.0]),
      ).flat();
      return Buffer.concat([Buffer.from(header, "ascii"), Buffer.from(pixels)]);
    };
    const sunnyHdr = makeHdr(true);
    const softHdr = makeHdr(false);
    const server = Bun.serve({
      port: 0,
      fetch(req) {
        return new Response(new URL(req.url).pathname.includes("sunny") ? sunnyHdr : softHdr);
      },
    });
    const hasProgress = "ProgressEvent" in globalThis;
    if (!hasProgress) Reflect.set(globalThis, "ProgressEvent", class extends Event {});
    const renderer = {
      coordinateSystem: THREE.WebGLCoordinateSystem,
      xr: { enabled: false },
      getRenderTarget: () => null,
      getActiveCubeFace: () => 0,
      getActiveMipmapLevel: () => 0,
      setRenderTarget: () => {},
      render: () => {},
    } as unknown as THREE.WebGLRenderer;
    const skies: Awaited<ReturnType<typeof loadSky>>[] = [];
    try {
      const autoSunny = await loadSky(renderer, `${server.url}sunny.hdr`, { backdrop: "none" });
      const autoSoft = await loadSky(renderer, `${server.url}soft.hdr`, { backdrop: "none" });
      const forcedSky = await loadSky(renderer, `${server.url}sunny.hdr`, {
        backdrop: "none",
        sun: "sky",
      });
      skies.push(autoSunny, autoSoft, forcedSky);
      expect(autoSunny.sun.hard).toBe(true);
      expect(autoSunny.sunGoes).toBe("key");
      expect(autoSoft.sun.hard).toBe(false);
      expect(autoSoft.sunGoes).toBe("sky");
      expect(forcedSky.sunGoes).toBe("sky");
    } finally {
      for (const s of skies) s.dispose();
      if (!hasProgress) Reflect.deleteProperty(globalThis, "ProgressEvent");
      server.stop(true);
    }
  });
});

describe("sanitizeMaterials fixes baked emissives, mirror dielectric roughness, extreme albedo, and unlit materials", () => {
  test("strips untextured baked emissives, clamps extreme emissiveIntensity and dielectric roughness, and preserves emissiveMap and metals", () => {
    const root = new THREE.Group();
    const bakedChair = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({
        name: "Chair",
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 5,
        roughness: 0.01,
        metalness: 0.1,
      }),
    );
    const neonSign = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({
        name: "NeonSign",
        emissive: 0xff33aa,
        emissiveMap: new THREE.Texture(),
        emissiveIntensity: 6,
        roughness: 0.3,
      }),
    );
    const chrome = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({
        name: "Chrome",
        roughness: 0.02,
        metalness: 1.0,
      }),
    );
    const sharedUnlit = new THREE.MeshBasicMaterial({ name: "OsakaUnlit", color: 0x99aabb });
    const unlitBuilding = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedUnlit);
    const unlitTwin = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedUnlit);
    root.add(bakedChair, neonSign, chrome, unlitBuilding, unlitTwin);

    const report = sanitizeMaterials(root, { maxAlbedo: 0xd8 / 255, convertUnlit: true });
    const chairMat = bakedChair.material as THREE.MeshStandardMaterial;
    const neonMat = neonSign.material as THREE.MeshStandardMaterial;
    const chromeMat = chrome.material as THREE.MeshStandardMaterial;

    expect(chairMat.emissive.getHex()).toBe(0x000000);
    expect(chairMat.roughness).toBeGreaterThanOrEqual(0.15);
    expect(chairMat.color.r).toBeLessThanOrEqual(0.7);
    expect(neonMat.emissive.getHex()).toBe(0xff33aa);
    expect(neonMat.emissiveIntensity).toBeLessThanOrEqual(2.0);
    expect(chromeMat.roughness).toBeCloseTo(0.02, 5);
    expect(unlitBuilding.material).toBeInstanceOf(THREE.MeshStandardMaterial);
    expect(unlitTwin.material).toBe(unlitBuilding.material);
    expect([
      report.strippedEmissive,
      report.clampedEmissiveIntensity,
      report.clampedRoughness,
      report.convertedUnlit,
    ]).toEqual([1, 1, 1, 1]);
  });
});
