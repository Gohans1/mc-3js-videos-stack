import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";

import { clearAssetCaches, setSurfaceTextureLoader } from "../src/assets";
import { createFlyingCrow } from "../src/birds";
import { axisSteps, createLayeredTerrain } from "../src/nature";

function makeSolidDataTexture(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

function fetchUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

describe("tropical & coastal asset loading and disposal in film-stage", () => {
  test("loadTerrainLayerFolder fast-paths shared ARM, preserves flipY=false in packArmFromMaps, and disposes on partial reject", async () => {
    const tex = makeSolidDataTexture(160, 140, 110);
    const fallbackLayer = { tile: 2, textures: { diffuse: tex, normal: tex, arm: tex } };
    const origFetch = globalThis.fetch;

    const make2RowTex = (
      top: [number, number, number],
      bot: [number, number, number],
      flipY: boolean,
    ) => {
      const data = new Uint8Array([...top, 255, ...bot, 255]);
      const t = new THREE.DataTexture(data, 1, 2, THREE.RGBAFormat);
      t.flipY = flipY;
      t.needsUpdate = true;
      return t;
    };

    try {
      clearAssetCaches();
      let armCalls = 0;
      const armSrc = make2RowTex([220, 140, 0], [180, 90, 0], false);
      const diffSrc = make2RowTex([100, 100, 100], [100, 100, 100], false);
      const normSrc = make2RowTex([128, 128, 255], [128, 128, 255], false);

      setSurfaceTextureLoader({
        loadAsync: async (url: string) => {
          if (url.endsWith("shared_arm.ktx2")) {
            armCalls++;
            return armSrc;
          }
          if (url.endsWith("shared_diff.ktx2")) return diffSrc;
          if (url.endsWith("shared_norm.ktx2")) return normSrc;
          throw new Error(`unexpected texture ${url}`);
        },
      } as unknown as KTX2Loader);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = fetchUrl(input);
        if (u.endsWith("/shared_layer/surface.json")) {
          return Response.json({
            map: "shared_diff.ktx2",
            normalMap: "shared_norm.ktx2",
            aoMap: "shared_arm.ktx2",
            roughnessMap: "shared_arm.ktx2",
          });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      const fastTerrain = await createLayeredTerrain({
        xs: axisSteps(-1, 1, [[-1, 1]], 1),
        zs: axisSteps(-1, 1, [[-1, 1]], 1),
        heightAt: () => 0,
        layers: [
          { folder: "https://example.invalid/shared_layer", tile: 2 },
          fallbackLayer,
          fallbackLayer,
        ],
      });
      expect(armCalls).toBe(1);
      const fastArm = fastTerrain.uniforms.tDryA!.value as THREE.Texture;
      expect(fastArm).not.toBeInstanceOf(THREE.CanvasTexture);
      expect(fastArm.source).toBe(armSrc.source);
      expect(fastArm.flipY).toBe(false);
      fastTerrain.dispose();
      armSrc.dispose();
      diffSrc.dispose();
      normSrc.dispose();

      clearAssetCaches();
      const aoFlipFalse = make2RowTex([210, 0, 0], [40, 0, 0], false);
      const roughFlipTrue = make2RowTex([0, 99, 0], [0, 211, 0], true);
      const roughFlipFalse = make2RowTex([0, 111, 0], [0, 222, 0], false);
      setSurfaceTextureLoader({
        loadAsync: async (url: string) => {
          if (url.endsWith("pack_diff.ktx2")) return diffSrc;
          if (url.endsWith("pack_norm.ktx2")) return normSrc;
          if (url.endsWith("pack_ao_f.ktx2")) return aoFlipFalse;
          if (url.endsWith("pack_rough_f.ktx2")) return roughFlipFalse;
          if (url.endsWith("pack_rough_t.ktx2")) return roughFlipTrue;
          throw new Error(`unexpected texture ${url}`);
        },
      } as unknown as KTX2Loader);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = fetchUrl(input);
        if (u.endsWith("/pack_false/surface.json")) {
          return Response.json({
            map: "pack_diff.ktx2",
            normalMap: "pack_norm.ktx2",
            aoMap: "pack_ao_f.ktx2",
            roughnessMap: "pack_rough_f.ktx2",
          });
        }
        if (u.endsWith("/pack_mixed/surface.json")) {
          return Response.json({
            map: "pack_diff.ktx2",
            normalMap: "pack_norm.ktx2",
            aoMap: "pack_ao_f.ktx2",
            roughnessMap: "pack_rough_t.ktx2",
          });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      const packedFalseTerrain = await createLayeredTerrain({
        xs: axisSteps(-1, 1, [[-1, 1]], 1),
        zs: axisSteps(-1, 1, [[-1, 1]], 1),
        heightAt: () => 0,
        layers: [
          { folder: "https://example.invalid/pack_false", tile: 2 },
          fallbackLayer,
          fallbackLayer,
        ],
      });
      const packedFalse = packedFalseTerrain.uniforms.tDryA!.value as THREE.CanvasTexture;
      expect(packedFalse).toBeInstanceOf(THREE.CanvasTexture);
      expect(packedFalse.flipY).toBe(false);
      const falseCtx = (packedFalse.image as HTMLCanvasElement).getContext("2d")!;
      const falsePx = falseCtx.getImageData(0, 0, 1, 2).data;
      expect([falsePx[0], falsePx[1], falsePx[4], falsePx[5]]).toEqual([210, 111, 40, 222]);
      packedFalseTerrain.dispose();

      clearAssetCaches();
      const packedMixedTerrain = await createLayeredTerrain({
        xs: axisSteps(-1, 1, [[-1, 1]], 1),
        zs: axisSteps(-1, 1, [[-1, 1]], 1),
        heightAt: () => 0,
        layers: [
          { folder: "https://example.invalid/pack_mixed", tile: 2 },
          fallbackLayer,
          fallbackLayer,
        ],
      });
      const packedMixed = packedMixedTerrain.uniforms.tDryA!.value as THREE.CanvasTexture;
      expect(packedMixed.flipY).toBe(true);
      const mixedCtx = (packedMixed.image as HTMLCanvasElement).getContext("2d")!;
      const mixedPx = mixedCtx.getImageData(0, 0, 1, 2).data;
      expect([mixedPx[0], mixedPx[1], mixedPx[4], mixedPx[5]]).toEqual([40, 99, 210, 211]);
      packedMixedTerrain.dispose();

      clearAssetCaches();
      const loadedOnReject: THREE.Texture[] = [];
      let disposedOnReject = 0;
      const trackRejectSrc = (t: THREE.Texture) => {
        loadedOnReject.push(t);
        const origClone = t.clone.bind(t);
        t.clone = () => {
          const cloned = origClone();
          const origDispose = cloned.dispose.bind(cloned);
          cloned.dispose = () => {
            disposedOnReject++;
            origDispose();
          };
          return cloned;
        };
        return t;
      };
      const rejDiff = trackRejectSrc(make2RowTex([10, 10, 10], [10, 10, 10], false));
      const rejNorm = trackRejectSrc(make2RowTex([128, 128, 255], [128, 128, 255], false));
      const rejAo = trackRejectSrc(make2RowTex([200, 0, 0], [100, 0, 0], false));
      setSurfaceTextureLoader({
        loadAsync: async (url: string) => {
          if (url.endsWith("rej_diff.ktx2")) return rejDiff;
          if (url.endsWith("rej_norm.ktx2")) return rejNorm;
          if (url.endsWith("rej_ao.ktx2")) return rejAo;
          throw new Error("simulated roughness reject");
        },
      } as unknown as KTX2Loader);
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = fetchUrl(input);
        if (u.endsWith("/partial_reject/surface.json")) {
          return Response.json({
            map: "rej_diff.ktx2",
            normalMap: "rej_norm.ktx2",
            aoMap: "rej_ao.ktx2",
            roughnessMap: "rej_rough.ktx2",
          });
        }
        return new Response("not found", { status: 404 });
      }) as unknown as typeof fetch;

      await expect(
        createLayeredTerrain({
          xs: axisSteps(-1, 1, [[-1, 1]], 1),
          zs: axisSteps(-1, 1, [[-1, 1]], 1),
          heightAt: () => 0,
          layers: [
            { folder: "https://example.invalid/partial_reject", tile: 2 },
            fallbackLayer,
            fallbackLayer,
          ],
        }),
      ).rejects.toThrow();
      expect(loadedOnReject.length).toBe(3);
      expect(disposedOnReject).toBe(3);
      aoFlipFalse.dispose();
      roughFlipTrue.dispose();
      roughFlipFalse.dispose();
      rejDiff.dispose();
      rejNorm.dispose();
      rejAo.dispose();
    } finally {
      globalThis.fetch = origFetch;
      setSurfaceTextureLoader(null);
      clearAssetCaches();
      tex.dispose();
    }
  });

  test("createFlyingCrow disposes SkinnedMesh skeleton and calls mixer.uncacheRoot", async () => {
    const pos = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
    const joints = Buffer.from(new Uint16Array(12).buffer);
    const weights = Buffer.from(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]).buffer);
    const ibm = Buffer.from(new Float32Array(new THREE.Matrix4().identity().elements).buffer);
    const animTimes = Buffer.from(new Float32Array([0, 1]).buffer);
    const animTrans = Buffer.from(new Float32Array([0, 0, 0, 0, 0.2, 0]).buffer);
    const chunks = [pos, joints, weights, ibm, animTimes, animTrans];
    const bin = Buffer.concat(chunks);
    let offset = 0;
    const bufferViews = chunks.map((c) => {
      const view = { buffer: 0, byteOffset: offset, byteLength: c.length };
      offset += c.length;
      return view;
    });
    const gltf = {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0, 1] }],
      nodes: [{ name: "WingBone" }, { name: "CrowBody", mesh: 0, skin: 0 }],
      skins: [{ joints: [0], inverseBindMatrices: 3 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }],
      animations: [
        {
          name: "Flap",
          channels: [{ sampler: 0, target: { node: 0, path: "translation" } }],
          samplers: [{ input: 4, output: 5 }],
        },
      ],
      accessors: [
        {
          bufferView: 0,
          componentType: 5126,
          count: 3,
          type: "VEC3",
          min: [0, 0, 0],
          max: [1, 1, 0],
        },
        { bufferView: 1, componentType: 5123, count: 3, type: "VEC4" },
        { bufferView: 2, componentType: 5126, count: 3, type: "VEC4" },
        { bufferView: 3, componentType: 5126, count: 1, type: "MAT4" },
        { bufferView: 4, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] },
        { bufferView: 5, componentType: 5126, count: 2, type: "VEC3" },
      ],
      bufferViews,
      buffers: [
        {
          byteLength: bin.length,
          uri: `data:application/octet-stream;base64,${bin.toString("base64")}`,
        },
      ],
    };

    const server = Bun.serve({ port: 0, fetch: () => Response.json(gltf) });
    const hasProgressEvent = "ProgressEvent" in globalThis;
    if (!hasProgressEvent) Reflect.set(globalThis, "ProgressEvent", class extends Event {});
    const origUncacheRoot = THREE.AnimationMixer.prototype.uncacheRoot;
    const uncachedRoots: THREE.Object3D[] = [];
    THREE.AnimationMixer.prototype.uncacheRoot = function (root: THREE.Object3D) {
      uncachedRoots.push(root);
      return origUncacheRoot.call(this, root);
    };

    try {
      clearAssetCaches();
      const crow = await createFlyingCrow({ url: `${server.url}flying-crow.gltf` });
      expect(crow.clip).toBeDefined();
      const skeletons: THREE.Skeleton[] = [];
      crow.group.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh && o.skeleton) skeletons.push(o.skeleton);
      });
      expect(skeletons.length).toBe(1);
      let skeletonDisposed = 0;
      const skel = skeletons[0]!;
      const origSkelDispose = skel.dispose.bind(skel);
      skel.dispose = () => {
        skeletonDisposed++;
        origSkelDispose();
      };

      crow.flap(0.5);
      crow.dispose();
      crow.dispose();
      expect(skeletonDisposed).toBe(1);
      expect(uncachedRoots.length).toBe(1);
    } finally {
      THREE.AnimationMixer.prototype.uncacheRoot = origUncacheRoot;
      if (!hasProgressEvent) Reflect.deleteProperty(globalThis, "ProgressEvent");
      server.stop(true);
      clearAssetCaches();
    }
  });
});
