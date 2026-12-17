import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { addGrin } from "../src/expressions";
import { setFace } from "../src/face";
import { metricSkin } from "../src/fur";
import { frayRoots } from "../src/hair";
import { castPerson } from "../src/perform";
import {
  capPersonTextures,
  dressPerson,
  ensureFaceMorphs,
  loadPerson,
  stripOpaqueSpecularMap,
} from "../src/person";
import { findMouth } from "../src/puppet";
import {
  applyFaceGloss,
  type AtlasCanvasLike,
  darkenEyeIrises,
} from "../src/skin";
import {
  matchSkinTone,
  paintClothes,
  recolorAtlas,
} from "../src/wardrobe";

function makeBone(
  name: string,
  pos: [number, number, number],
  parent?: THREE.Object3D,
): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function makeMorphGeo(nonZero: boolean, zeroCount = 2): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  const count = geo.getAttribute("position").count;
  const targets: THREE.BufferAttribute[] = [];
  for (let z = 0; z < zeroCount; z++) {
    targets.push(new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  }
  if (nonZero) {
    const active = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      active[i * 3] = 0.02;
      active[i * 3 + 1] = 0.03;
    }
    targets.push(new THREE.BufferAttribute(active, 3));
  }
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = targets;
  return geo;
}

function makeMockCanvas(
  w: number,
  h: number,
  rgba: readonly [number, number, number, number] = [200, 140, 120, 255],
) {
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = rgba[0];
    pixels[i + 1] = rgba[1];
    pixels[i + 2] = rgba[2];
    pixels[i + 3] = rgba[3];
  }
  let createdW = w;
  let createdH = h;
  const canvas: AtlasCanvasLike = {
    get width() {
      return createdW;
    },
    set width(v: number) {
      createdW = v;
    },
    get height() {
      return createdH;
    },
    set height(v: number) {
      createdH = v;
    },
    getContext: () => ({
      drawImage: () => {},
      getImageData: (_x: number, _y: number, sw: number, sh: number) => ({
        data: sw === w && sh === h ? pixels : new Uint8ClampedArray(sw * sh * 4).fill(rgba[0]),
      }),
      putImageData: () => {},
    }),
  };
  return { canvas, pixels };
}

function makeCompressedTex(): THREE.CompressedTexture {
  const bytes = new Uint8Array(64).fill(128);
  return new THREE.CompressedTexture(
    [{ data: bytes as unknown as Uint8Array<ArrayBuffer>, width: 8, height: 8 }],
    8,
    8,
  );
}

function buildHumanoidWithMorphs() {
  const root = new THREE.Group();
  root.name = "Hero";
  const hips = makeBone("mixamorigHips", [0, 1, 0], root);
  const spine = makeBone("mixamorigSpine", [0, 0.12, 0], hips);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.14, 0], spine);
  const spine2 = makeBone("mixamorigSpine2", [0, 0.14, 0], spine1);
  const neck = makeBone("mixamorigNeck", [0, 0.12, 0], spine2);
  const head = makeBone("mixamorigHead", [0, 0.1, 0], neck);
  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });

  const makeSkinned = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    bone: THREE.Bone,
    skel: THREE.Skeleton,
  ) => {
    const count = geo.getAttribute("position").count;
    const si = new Uint16Array(count * 4);
    const sw = new Float32Array(count * 4);
    const idx = bones.indexOf(bone);
    for (let i = 0; i < count; i++) {
      si[i * 4] = idx;
      sw[i * 4] = 1;
    }
    geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
    geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.bind(skel);
    return mesh;
  };

  const skelA = new THREE.Skeleton(bones);
  skelA.calculateInverses();
  const skelB = new THREE.Skeleton(bones, skelA.boneInverses.map((m) => m.clone()));
  const skelC = new THREE.Skeleton(bones, skelA.boneInverses.map((m) => m.clone()));

  const bodyGeo = makeMorphGeo(false, 3);
  bodyGeo.translate(0, 0.9, 0);
  const bodyMesh = makeSkinned(
    bodyGeo,
    new THREE.MeshPhysicalMaterial({ name: "m01_body" }),
    spine1,
    skelA,
  );
  bodyMesh.morphTargetDictionary = { zeroA: 0, zeroB: 1, zeroC: 2 };
  bodyMesh.morphTargetInfluences = [0, 0, 0];

  const headGeo = makeMorphGeo(true, 2);
  headGeo.translate(0, 1.6, 0);
  const headMesh = makeSkinned(
    headGeo,
    new THREE.MeshPhysicalMaterial({ name: "m01_head" }),
    head,
    skelB,
  );
  headMesh.morphTargetDictionary = { zeroA: 0, zeroB: 1, mouthPucker: 2 };
  headMesh.morphTargetInfluences = [0, 0, 0];

  const hairGeo = makeMorphGeo(false, 2);
  hairGeo.translate(0, 1.65, 0);
  const hairMesh = makeSkinned(
    hairGeo,
    new THREE.MeshPhysicalMaterial({ name: "m01_opacity", transparent: true }),
    head,
    skelC,
  );
  hairMesh.morphTargetDictionary = { zeroA: 0, zeroB: 1 };
  hairMesh.morphTargetInfluences = [0, 0];

  root.add(bodyMesh, headMesh, hairMesh);
  root.updateMatrixWorld(true);
  return { root, bodyMesh, headMesh, hairMesh };
}

describe("VRAM morphs, specular strip, texture cap/dedup, and export optimization", () => {
  test("strips and disposes constant-alpha-255 specularIntensityMap in dressPerson and applyFaceGloss while preserving varying alpha and CompressedTexture", () => {
    const opaqueData = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < opaqueData.length; i += 4) {
      opaqueData[i] = 120;
      opaqueData[i + 1] = 80;
      opaqueData[i + 2] = 40;
      opaqueData[i + 3] = 255;
    }
    const opaqueSpec = new THREE.DataTexture(opaqueData, 4, 4, THREE.RGBAFormat);
    let opaqueDisposed = false;
    opaqueSpec.addEventListener("dispose", () => {
      opaqueDisposed = true;
    });

    const varyingData = opaqueData.slice();
    varyingData[3] = 128;
    const varyingSpec = new THREE.DataTexture(varyingData, 4, 4, THREE.RGBAFormat);
    let varyingDisposed = false;
    varyingSpec.addEventListener("dispose", () => {
      varyingDisposed = true;
    });

    const compSpec = makeCompressedTex();
    const bodyMat = new THREE.MeshPhysicalMaterial({
      name: "m01_body",
      specularIntensityMap: opaqueSpec,
    });
    const headMat = new THREE.MeshPhysicalMaterial({
      name: "m01_head",
      specularIntensityMap: varyingSpec,
    });
    const compMat = new THREE.MeshPhysicalMaterial({
      name: "m01_extra",
      specularIntensityMap: compSpec,
    });
    const person = new THREE.Group().add(
      new THREE.Mesh(new THREE.BoxGeometry(), bodyMat),
      new THREE.Mesh(new THREE.BoxGeometry(), headMat),
      new THREE.Mesh(new THREE.BoxGeometry(), compMat),
    );

    dressPerson(person, { realism: false });
    expect(bodyMat.specularIntensityMap).toBeNull();
    expect(opaqueDisposed).toBe(true);
    expect(headMat.specularIntensityMap).toBe(varyingSpec);
    expect(varyingDisposed).toBe(false);
    expect(compMat.specularIntensityMap).toBe(compSpec);

    applyFaceGloss(headMat);
    expect(headMat.specularIntensityMap).toBeNull();
    expect(varyingDisposed).toBe(true);
  });

  test("dressPerson defaults to leanFace + lazy morph hydration, syncs outline highlight overlays, validates dormant names, and supports eagerMorphs + mannequin", () => {
    const { root, bodyMesh, headMesh, hairMesh } = buildHumanoidWithMorphs();
    dressPerson(root, { realism: false });

    expect(bodyMesh.geometry.morphAttributes.position).toBeUndefined();
    expect(hairMesh.geometry.morphAttributes.position).toBeUndefined();
    expect(headMesh.geometry.morphAttributes.position).toBeUndefined();
    expect(headMesh.morphTargetInfluences).toBeUndefined();

    const outlineOverlay = new THREE.SkinnedMesh(
      headMesh.geometry,
      new THREE.MeshBasicMaterial({ side: THREE.BackSide }),
    );
    outlineOverlay.bind(headMesh.skeleton, headMesh.bindMatrix);
    outlineOverlay.userData.__outlineHighlightOverlay = true;
    headMesh.add(outlineOverlay);

    setFace(root, {});
    setFace(root, { mouthPucker: 0 });
    expect(headMesh.geometry.morphAttributes.position).toBeUndefined();
    expect(() => setFace(root, { typoShape: 0.5 })).toThrow(/typoShape.*mouthPucker/);
    expect(headMesh.geometry.morphAttributes.position).toBeUndefined();

    const mouthAt = findMouth(root)();
    expect(Number.isFinite(mouthAt.y)).toBe(true);
    expect(headMesh.geometry.morphAttributes.position).toBeUndefined();

    setFace(root, { mouthPucker: 0.75 });
    expect(headMesh.geometry.morphAttributes.position?.length).toBe(1);
    expect(headMesh.morphTargetDictionary).toEqual({ mouthPucker: 0 });
    expect(headMesh.morphTargetInfluences).toEqual([0.75]);
    expect(outlineOverlay.geometry).toBe(headMesh.geometry);
    expect(outlineOverlay.morphTargetDictionary).toBe(headMesh.morphTargetDictionary);
    expect(outlineOverlay.morphTargetInfluences).toBe(headMesh.morphTargetInfluences);

    const eager = buildHumanoidWithMorphs();
    dressPerson(eager.root, { realism: false, eagerMorphs: true });
    expect(eager.bodyMesh.geometry.morphAttributes.position).toBeUndefined();
    expect(eager.headMesh.geometry.morphAttributes.position?.length).toBe(1);

    const man = buildHumanoidWithMorphs();
    const origTex = new THREE.Texture({ width: 8, height: 8 } as unknown as HTMLImageElement);
    let origDisposed = false;
    origTex.addEventListener("dispose", () => {
      origDisposed = true;
    });
    (man.headMesh.material as THREE.MeshPhysicalMaterial).map = origTex;
    dressPerson(man.root, { mannequin: true });
    expect(man.headMesh.geometry.morphAttributes.position).toBeUndefined();
    expect(ensureFaceMorphs(man.root)).toBe(0);
    expect(origDisposed).toBe(true);
  });

  test("addGrin and metricSkin work seamlessly on lazily-parked actors", () => {
    const { root, headMesh } = buildHumanoidWithMorphs();
    headMesh.geometry.translate(0, -0.79, 0);
    dressPerson(root, { realism: false });
    expect(headMesh.geometry.morphAttributes.position).toBeUndefined();

    const metric = metricSkin(headMesh, root);
    setFace(root, { mouthPucker: 0.8 });
    expect(metric.morphed().some((v) => Math.abs(v) > 1e-4)).toBe(true);

    const grinActor = buildHumanoidWithMorphs();
    grinActor.headMesh.morphTargetDictionary = { zeroA: 0, zeroB: 1, mouthSmileLeft: 2 };
    dressPerson(grinActor.root, { realism: false });
    expect(grinActor.headMesh.geometry.morphAttributes.position).toBeUndefined();
    expect(addGrin(grinActor.root)).toBe(1);
    expect(grinActor.headMesh.morphTargetDictionary?.grin).toBeDefined();
  });

  test("Canvas2D repainters guard CompressedTexture, dispose chained owned canvases, keep paintClothes sharper uncapped by default, and honor opt-in maxSize", () => {
    const { root, bodyMesh, headMesh, hairMesh } = buildHumanoidWithMorphs();
    const comp = makeCompressedTex();
    (bodyMesh.material as THREE.MeshPhysicalMaterial).map = comp;
    (headMesh.material as THREE.MeshPhysicalMaterial).map = comp;
    (hairMesh.material as THREE.MeshPhysicalMaterial).map = comp;

    expect(() => capPersonTextures(root, 512)).not.toThrow();
    expect(() => stripOpaqueSpecularMap(root)).not.toThrow();
    expect(() => paintClothes(root, () => [255, 0, 0])).not.toThrow();
    expect(recolorAtlas(root, /_body$/, () => [255, 0, 0])).toBe(0);
    expect(matchSkinTone(root)).toBe(0);
    expect(frayRoots(root)).toBe(0);
    expect(darkenEyeIrises(root)).toBe(0);

    const bodyUv = bodyMesh.geometry.getAttribute("uv");
    for (let i = 0; i < bodyUv.count; i++) {
      bodyUv.setXY(i, bodyUv.getX(i) * 0.002, bodyUv.getY(i) * 0.002);
    }
    const glbTex = new THREE.Texture({ width: 2048, height: 2048 } as unknown as HTMLImageElement);
    let glbDisposed = false;
    glbTex.addEventListener("dispose", () => {
      glbDisposed = true;
    });
    (bodyMesh.material as THREE.MeshPhysicalMaterial).map = glbTex;

    const sizes: [number, number][] = [];
    const factory = (w: number, h: number) => {
      sizes.push([w, h]);
      const data = new Uint8ClampedArray(w * h * 4);
      const canvas: AtlasCanvasLike = {
        width: w,
        height: h,
        getContext: () => ({
          drawImage: () => {},
          getImageData: () => ({ data }),
          putImageData: () => {},
        }),
      };
      return canvas;
    };

    paintClothes(root, () => [100, 120, 140], { sharper: 2, createCanvas: factory });
    expect(sizes[0]).toEqual([4096, 4096]);
    const firstOwned = (bodyMesh.material as THREE.MeshStandardMaterial).map!;
    let firstDisposed = false;
    firstOwned.addEventListener("dispose", () => {
      firstDisposed = true;
    });

    paintClothes(root, () => [150, 100, 80], { sharper: 2, maxSize: 2048, createCanvas: factory });
    expect(sizes[1]).toEqual([2048, 2048]);
    expect(firstDisposed).toBe(true);
    expect(glbDisposed).toBe(true);

    const smallFactory = (w: number, h: number) => makeMockCanvas(w, h, [200, 140, 120, 255]).canvas;
    const origSmall = new THREE.Texture({ width: 8, height: 8 } as unknown as HTMLImageElement);
    (headMesh.material as THREE.MeshPhysicalMaterial).map = origSmall;
    (hairMesh.material as THREE.MeshPhysicalMaterial).map = origSmall;
    darkenEyeIrises(root, { createCanvas: smallFactory });
    const eyePass1 = (headMesh.material as THREE.MeshStandardMaterial).map!;
    let eyePass1Disposed = false;
    eyePass1.addEventListener("dispose", () => {
      eyePass1Disposed = true;
    });
    darkenEyeIrises(root, { createCanvas: smallFactory });
    expect(eyePass1Disposed).toBe(true);

    frayRoots(root, { createCanvas: smallFactory });
    const frayPass1 = (hairMesh.material as THREE.MeshStandardMaterial).map!;
    let frayPass1Disposed = false;
    frayPass1.addEventListener("dispose", () => {
      frayPass1Disposed = true;
    });
    frayRoots(root, { createCanvas: smallFactory });
    expect(frayPass1Disposed).toBe(true);
  });

  test("loadPerson and castPerson preserve maxTextureSize across 1st and 2nd calls without reverting to full-res, and detach cleared global KTX2Loader", async () => {
    const prevOffscreen = globalThis.OffscreenCanvas;
    class FakeOffscreenCanvas {
      width: number;
      height: number;
      constructor(w: number, h: number) {
        this.width = w;
        this.height = h;
      }
      getContext() {
        return {
          imageSmoothingQuality: "high",
          drawImage: () => {},
          getImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4) }),
        };
      }
    }
    Object.defineProperty(globalThis, "OffscreenCanvas", {
      value: FakeOffscreenCanvas,
      configurable: true,
      writable: true,
    });

    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => {
      const tex = new THREE.Texture({ width: 128, height: 128 } as unknown as HTMLImageElement);
      const mat = new THREE.MeshStandardMaterial({ name: "hero_body", map: tex });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(), mat);
      const scene = new THREE.Group();
      scene.add(mesh);
      return { scene } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>;
    });
    const ktx2Calls: unknown[] = [];
    const ktx2Spy = spyOn(GLTFLoader.prototype, "setKTX2Loader").mockImplementation(function (
      this: GLTFLoader,
      loader,
    ) {
      ktx2Calls.push(loader);
      return this;
    });

    const prevKtx2 = globalThis.__gohansKtx2Loader;
    try {
      const urlA = "http://localhost/max-tex-load.glb";
      const loaded1 = await loadPerson(urlA, { maxTextureSize: 64, realism: false });
      const loaded2 = await loadPerson(urlA, { maxTextureSize: 64, realism: false });
      const texL1 = ((loaded1.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).map!;
      const texL2 = ((loaded2.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).map!;
      expect((texL1.source.data as { width: number }).width).toBe(64);
      expect((texL2.source.data as { width: number }).width).toBe(64);
      expect(texL2.source).toBe(texL1.source);

      const urlB = "http://localhost/max-tex-cast.glb";
      const fullActor = await castPerson(urlB, { realism: false });
      const capActor1 = await castPerson(urlB, { maxTextureSize: 64, realism: false });
      const capActor2 = await castPerson(urlB, { maxTextureSize: 64, realism: false, eagerMorphs: true });
      const texFull = ((fullActor.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).map!;
      const texCap1 = ((capActor1.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).map!;
      const texCap2 = ((capActor2.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial).map!;
      expect((texFull.source.data as { width: number }).width).toBe(128);
      expect((texCap1.source.data as { width: number }).width).toBe(64);
      expect((texCap2.source.data as { width: number }).width).toBe(64);
      expect(texCap2.source).toBe(texCap1.source);

      const fakeLoader = { id: "loader-1" } as unknown as KTX2Loader;
      globalThis.__gohansKtx2Loader = fakeLoader;
      await loadPerson("http://localhost/ktx2-a.glb", { realism: false });
      expect(ktx2Calls.at(-1)).toBe(fakeLoader);

      delete globalThis.__gohansKtx2Loader;
      await loadPerson("http://localhost/ktx2-b.glb", { realism: false });
      expect(ktx2Calls.at(-1)).toBeNull();
    } finally {
      globalThis.__gohansKtx2Loader = prevKtx2;
      loadSpy.mockRestore();
      ktx2Spy.mockRestore();
      Object.defineProperty(globalThis, "OffscreenCanvas", {
        value: prevOffscreen,
        configurable: true,
        writable: true,
      });
    }
  });
});
