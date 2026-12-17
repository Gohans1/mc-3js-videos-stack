import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { blockModel, itemModel, type ModelRendererApi } from "../src/model";
import { createRecipeInsert } from "../src/recipes";
import { asVariant, buildVariants } from "../src/variants";

function makeTex(opts: { cached?: boolean; shared?: boolean } = {}): THREE.DataTexture {
  const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  if (opts.cached) tex.userData.cached = true;
  if (opts.shared) tex.userData.shared = true;
  tex.needsUpdate = true;
  return tex;
}

function withDisposeSpies<T>(
  run: (ctx: {
    disposedGeos: Map<THREE.BufferGeometry, number>;
    disposedMats: Map<THREE.Material, number>;
    disposedTexs: Map<THREE.Texture, number>;
  }) => Promise<T> | T,
): Promise<T> {
  const prevGeo = THREE.BufferGeometry.prototype.dispose;
  const prevMat = THREE.Material.prototype.dispose;
  const prevTex = THREE.Texture.prototype.dispose;
  const disposedGeos = new Map<THREE.BufferGeometry, number>();
  const disposedMats = new Map<THREE.Material, number>();
  const disposedTexs = new Map<THREE.Texture, number>();

  THREE.BufferGeometry.prototype.dispose = function () {
    disposedGeos.set(this, (disposedGeos.get(this) ?? 0) + 1);
    return prevGeo.call(this);
  };
  THREE.Material.prototype.dispose = function () {
    disposedMats.set(this, (disposedMats.get(this) ?? 0) + 1);
    return prevMat.call(this);
  };
  THREE.Texture.prototype.dispose = function () {
    disposedTexs.set(this, (disposedTexs.get(this) ?? 0) + 1);
    return prevTex.call(this);
  };

  return Promise.resolve(run({ disposedGeos, disposedMats, disposedTexs })).finally(() => {
    THREE.BufferGeometry.prototype.dispose = prevGeo;
    THREE.Material.prototype.dispose = prevMat;
    THREE.Texture.prototype.dispose = prevTex;
  });
}

describe("Wave-11 mc-assets uncached texture & partial-failure fixes", () => {
  test("Bug 3a: createRecipeInsert disposes uncached slot and ShaderMaterial uniform textures once while sparing cached/shared", async () => {
    await withDisposeSpies(async ({ disposedGeos, disposedMats, disposedTexs }) => {
      const uncachedMap = makeTex();
      const uncachedNormal = makeTex();
      const uncachedShaderTex = makeTex();
      const uncachedArrayTexA = makeTex();
      const uncachedArrayTexB = makeTex();
      const cachedTex = makeTex({ cached: true });
      const sharedTex = makeTex({ shared: true });

      const createdGeos: THREE.BufferGeometry[] = [];
      const createdMats: THREE.Material[] = [];

      let call = 0;
      const renderer: ModelRendererApi = {
        parseBlockstate: async () => [],
        parseItemDefinition: async (_assets, id) => [id],
        resolveModelData: async () => ({}),
        loadModel: async () => {
          call += 1;
          const geo = new THREE.BoxGeometry(1, 1, 1);
          createdGeos.push(geo);
          if (call === 1) {
            const mat = new THREE.MeshStandardMaterial({
              map: uncachedMap,
              normalMap: uncachedNormal,
              roughnessMap: cachedTex,
              aoMap: sharedTex,
            });
            createdMats.push(mat);
            return new THREE.Group().add(new THREE.Mesh(geo, mat));
          }
          const shaderMat = new THREE.ShaderMaterial({
            uniforms: {
              map: { value: uncachedShaderTex },
              frames: { value: [uncachedArrayTexA, uncachedArrayTexB, cachedTex] },
              dup: { value: uncachedMap },
              shared: { value: sharedTex },
            },
          });
          createdMats.push(shaderMat);
          return new THREE.Group().add(new THREE.Mesh(geo, shaderMat));
        },
      };

      const insert = await createRecipeInsert(
        [],
        {
          id: "minecraft:stick_from_plank",
          type: "crafting_shapeless",
          width: 1,
          height: 1,
          cells: [{ x: 0, y: 0, choices: ["minecraft:oak_planks"] }],
          result: { id: "minecraft:stick", count: 4 },
        },
        { renderer },
      );

      insert.dispose();
      insert.dispose();

      for (const g of createdGeos) expect(disposedGeos.get(g)).toBe(1);
      for (const m of createdMats) expect(disposedMats.get(m)).toBe(1);
      expect(disposedTexs.get(uncachedMap)).toBe(1);
      expect(disposedTexs.get(uncachedNormal)).toBe(1);
      expect(disposedTexs.get(uncachedShaderTex)).toBe(1);
      expect(disposedTexs.get(uncachedArrayTexA)).toBe(1);
      expect(disposedTexs.get(uncachedArrayTexB)).toBe(1);
      expect(disposedTexs.has(cachedTex)).toBe(false);
      expect(disposedTexs.has(sharedTex)).toBe(false);

      cachedTex.dispose();
      sharedTex.dispose();
    });
  });

  test("Bug 3a: createRecipeInsert disposes already-loaded uncached textures when output model rejects", async () => {
    await withDisposeSpies(async ({ disposedGeos, disposedMats, disposedTexs }) => {
      const ingredientTex = makeTex();
      const ingredientGeo = new THREE.BoxGeometry(1, 1, 1);
      const ingredientMat = new THREE.MeshBasicMaterial({ map: ingredientTex });

      let count = 0;
      const renderer: ModelRendererApi = {
        parseBlockstate: async () => [],
        parseItemDefinition: async (_assets, id) => [id],
        resolveModelData: async () => ({}),
        loadModel: async () => {
          count += 1;
          if (count === 2) throw new Error("output load failed");
          return new THREE.Group().add(new THREE.Mesh(ingredientGeo, ingredientMat));
        },
      };

      await expect(
        createRecipeInsert(
          [],
          {
            id: "minecraft:fail_recipe",
            type: "crafting_shapeless",
            width: 1,
            height: 1,
            cells: [{ x: 0, y: 0, choices: ["minecraft:oak_planks"] }],
            result: { id: "minecraft:stick", count: 1 },
          },
          { renderer },
        ),
      ).rejects.toThrow("output load failed");

      expect(disposedGeos.get(ingredientGeo)).toBe(1);
      expect(disposedMats.get(ingredientMat)).toBe(1);
      expect(disposedTexs.get(ingredientTex)).toBe(1);
    });
  });

  test("Bug 3b: buildVariants and asVariant dispose uncached slot and uniform textures while sparing cached/shared textures", async () => {
    await withDisposeSpies(async ({ disposedGeos, disposedMats, disposedTexs }) => {
      const cubeUncachedTex = makeTex();
      const cubeUniformTex = makeTex();
      const cubeUniformArrTex = makeTex();
      const cachedTex = makeTex({ cached: true });
      const sharedTex = makeTex({ shared: true });

      const cubeGeo = new THREE.BoxGeometry(4, 2, 4);
      const cubeMat = new THREE.MeshStandardMaterial({ map: cubeUncachedTex, alphaMap: cachedTex });
      const cubeShaderMat = new THREE.ShaderMaterial({
        uniforms: {
          map: { value: cubeUniformTex },
          atlas: { value: [cubeUniformArrTex, sharedTex] },
        },
      });

      const fakeRenderer = {
        prepareAssets: async (sources: unknown) => sources,
        createScene: async () => {
          const group = new THREE.Group();
          const geo = new THREE.BoxGeometry(16, 16, 16);
          const mat = new THREE.MeshBasicMaterial({ map: sharedTex });
          group.add(new THREE.Mesh(geo, mat));
          return {
            group,
            dispose() {
              geo.dispose();
              mat.dispose();
              group.removeFromParent();
            },
          };
        },
        parseBlockstate: async (_assets: unknown, id: string) => [{ model: id }],
        resolveModelData: async (_assets: unknown, ref: { model: string }) => ref,
        loadModel: async (scene: THREE.Object3D) => {
          const g = new THREE.Group();
          g.add(new THREE.Mesh(cubeGeo, [cubeMat, cubeShaderMat]));
          scene.add(g);
          return g;
        },
      };

      const root = new THREE.Group();
      const [variant] = (await buildVariants(
        [
          {
            id: "pc",
            title: "PC",
            pos: [0, 0, 0],
            loose: { suffix: "_keys", pivot: [8, 0, 8] },
            options: [{ id: "pc_beige", title: "Beige" }],
          },
        ],
        ["pack"],
        (g: THREE.Object3D) => root.add(g),
        (box: THREE.Box3) => () => ({ min: box.min.toArray(), max: box.max.toArray() }),
        fakeRenderer,
      )) as [ReturnType<typeof asVariant> & { dispose: () => void }];

      variant.dispose();
      variant.dispose();

      expect(disposedGeos.get(cubeGeo)).toBe(1);
      expect(disposedMats.get(cubeMat)).toBe(1);
      expect(disposedMats.get(cubeShaderMat)).toBe(1);
      expect(disposedTexs.get(cubeUncachedTex)).toBe(1);
      expect(disposedTexs.get(cubeUniformTex)).toBe(1);
      expect(disposedTexs.get(cubeUniformArrTex)).toBe(1);
      expect(disposedTexs.has(cachedTex)).toBe(false);
      expect(disposedTexs.has(sharedTex)).toBe(false);

      const lookUncachedTex = makeTex();
      const lookGeo = new THREE.BoxGeometry(1, 1, 1);
      const lookMat = new THREE.MeshBasicMaterial({ map: lookUncachedTex, alphaMap: sharedTex });
      const lookGroup = new THREE.Group().add(new THREE.Mesh(lookGeo, lookMat));
      const directVariant = asVariant(
        { id: "direct", title: "Direct", options: [{ id: "a", title: "A" }] },
        [lookGroup],
        new THREE.Box3(),
        () => [],
      ) as ReturnType<typeof asVariant> & { dispose: () => void };

      directVariant.dispose();

      expect(disposedGeos.get(lookGeo)).toBe(1);
      expect(disposedMats.get(lookMat)).toBe(1);
      expect(disposedTexs.get(lookUncachedTex)).toBe(1);
      expect(disposedTexs.has(sharedTex)).toBe(false);

      cachedTex.dispose();
      sharedTex.dispose();
    });
  });

  test("Bug 5: blockModel and itemModel dispose earlier parts including uncached textures when a later part rejects", async () => {
    await withDisposeSpies(async ({ disposedGeos, disposedMats, disposedTexs }) => {
      const part0BlockTex = makeTex();
      const part0BlockGeo = new THREE.BoxGeometry(4, 4, 4);
      const part0BlockMat = new THREE.MeshStandardMaterial({ map: part0BlockTex });
      const sharedTex = makeTex({ shared: true });

      const blockRenderer: ModelRendererApi = {
        parseBlockstate: async () => [{ model: "part0" }, { model: "part1" }] as never,
        resolveModelData: async (_assets, ref) => {
          if ((ref as { model: string }).model === "part1") {
            throw new Error("part1 resolve failed");
          }
          return ref as never;
        },
        loadModel: async () => new THREE.Group().add(new THREE.Mesh(part0BlockGeo, part0BlockMat)),
      };

      await expect(blockModel([], "stone", {}, { renderer: blockRenderer })).rejects.toThrow(
        "part1 resolve failed",
      );
      expect(disposedGeos.get(part0BlockGeo)).toBe(1);
      expect(disposedMats.get(part0BlockMat)).toBe(1);
      expect(disposedTexs.get(part0BlockTex)).toBe(1);

      const part0ItemTex = makeTex();
      const part0ItemGeo = new THREE.BoxGeometry(2, 2, 2);
      const part0ItemMat = new THREE.ShaderMaterial({
        uniforms: { map: { value: part0ItemTex }, glint: { value: sharedTex } },
      });

      let itemCalls = 0;
      const itemRenderer: ModelRendererApi = {
        parseBlockstate: async () => [],
        parseItemDefinition: async () => [{ model: "layer0" }, { model: "layer1" }] as never,
        resolveModelData: async (_assets, ref) => ref as never,
        loadModel: async () => {
          itemCalls += 1;
          if (itemCalls === 2) throw new Error("layer1 loadModel failed");
          return new THREE.Group().add(new THREE.Mesh(part0ItemGeo, part0ItemMat));
        },
      };

      await expect(itemModel([], "diamond_sword", 0.5, { renderer: itemRenderer })).rejects.toThrow(
        "layer1 loadModel failed",
      );
      expect(disposedGeos.get(part0ItemGeo)).toBe(1);
      expect(disposedMats.get(part0ItemMat)).toBe(1);
      expect(disposedTexs.get(part0ItemTex)).toBe(1);
      expect(disposedTexs.has(sharedTex)).toBe(false);

      sharedTex.dispose();
    });
  });
});
