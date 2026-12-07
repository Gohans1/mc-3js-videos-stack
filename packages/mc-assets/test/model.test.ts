import { describe, expect, test } from "bun:test";
import { existsSync, promises as fsPromises, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import zlib from "node:zlib";

import { zipSync } from "fflate";
import * as THREE from "three";

import {
  blockModel,
  itemModel,
  modelBounds,
  type ModelJsonLike,
  type ModelRendererApi,
  texture,
} from "../src/model";

const GOHANS_PACK_ROOT = resolve(import.meta.dir, "../pack");

function mapResolver(entries: Record<string, ModelJsonLike>) {
  return (path: string) => entries[path] ?? null;
}

function makeFakeRenderer(opts?: {
  blockParts?: Array<Record<string, unknown>>;
  itemParts?: Array<Record<string, unknown> | string>;
  meshBoxes?: Array<{ from: [number, number, number]; to: [number, number, number] }>;
}) {
  let partIdx = 0;

  const renderer: ModelRendererApi = {
    async parseBlockstate(_assets, id) {
      return (opts?.blockParts ?? [{ type: "block", model: `${id}` }]) as never;
    },
    async parseItemDefinition(_assets, id) {
      return (opts?.itemParts ?? [{ type: "item", model: `${id}` }]) as never;
    },
    async resolveModelData(_assets, model) {
      return { resolved: true, input: model } as never;
    },
    async loadModel(_scene, _assets, model, args) {
      const box = opts?.meshBoxes?.[partIdx++] ?? { from: [0, 0, 0], to: [16, 16, 16] };
      const [w, h, d] = [0, 1, 2].map((i) => box.to[i]! - box.from[i]!);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial());
      mesh.position.set(
        box.from[0] + w! / 2 - 8,
        box.from[1] + h! / 2 - 8,
        box.from[2] + d! / 2 - 8,
      );
      const group = new THREE.Group();
      group.userData = { model, args };
      group.add(mesh);
      return group;
    },
  };
  return { renderer };
}

class MiniCanvas {
  width: number;
  height: number;
  data: Uint8ClampedArray;
  constructor(w: number, h: number) {
    this.width = w;
    this.height = h;
    this.data = new Uint8ClampedArray(w * h * 4);
  }
  getContext() {
    return {
      canvas: this,
      fillStyle: "#000000",
      globalCompositeOperation: "source-over",
      clearRect: () => this.data.fill(0),
      fillRect: () => {},
      drawImage: (src: MiniCanvas) => {
        if (src?.data) this.data.set(src.data.subarray(0, this.data.length));
      },
      getImageData: (x: number, y: number, w: number, h: number) => {
        const out = new Uint8ClampedArray(w * h * 4);
        for (let py = 0; py < h; py++)
          for (let px = 0; px < w; px++)
            out.set(
              this.data.subarray(
                ((y + py) * this.width + x + px) * 4,
                ((y + py) * this.width + x + px) * 4 + 4,
              ),
              (py * w + px) * 4,
            );
        return { data: out };
      },
    };
  }
}

async function loadRealBmrCore() {
  const bmrRoot = resolve(import.meta.dir, "../node_modules/block-model-renderer");
  const core = (await import(join(bmrRoot, "src/core.js"))) as ModelRendererApi & {
    setPlatform: (p: Record<string, unknown>) => void;
    prepareAssets: (sources: unknown[], opts?: Record<string, unknown>) => Promise<unknown>;
    zipAssets: (buf: Uint8Array) => Promise<unknown>;
    overridesRole: (name: string) => { role: string; versionBefore?: string } | null;
  };
  const { decodePng, encodeStoredPng } = (await import(join(bmrRoot, "src/core/png.js"))) as {
    decodePng: (buf: Uint8Array) => Promise<{ data: Uint8Array; width: number; height: number }>;
    encodeStoredPng: (data: Uint8Array, w: number, h: number) => Uint8Array;
  };
  const assetsDir = join(bmrRoot, "assets");
  const makeFolder = (dir: string) => ({
    path: dir,
    read: (file: string) => fsPromises.readFile(join(dir, file)).catch(() => null),
    list: (sub: string) => fsPromises.readdir(join(dir, sub)).catch(() => []),
    filter: [],
  });
  core.setPlatform({
    THREE,
    Canvas: MiniCanvas,
    loadImage: async (d: unknown) => {
      if (d && typeof d === "object" && "width" in d && typeof d.width === "number") return d;
      const png = await decodePng(d as Uint8Array);
      const c = new MiniCanvas(png.width, png.height);
      c.data.set(png.data);
      return c;
    },
    loadTexture: async (img: unknown) =>
      Object.assign(new THREE.Texture(img as HTMLImageElement), {
        colorSpace: THREE.SRGBColorSpace,
      }),
    inflateRaw: (d: Uint8Array) => zlib.inflateRawSync(d),
    prepareEntry: async (e: unknown) =>
      core.zipAssets(typeof e === "string" ? await fsPromises.readFile(e) : (e as Uint8Array)),
    addBundledEntries: async (arr: Array<Record<string, unknown>>) => {
      for (const name of (await fsPromises.readdir(assetsDir)).toSorted()) {
        const role = core.overridesRole(name);
        if (role)
          arr.unshift({
            ...makeFolder(join(assetsDir, name)),
            bundledOverrides: true,
            overrideRole: role.role,
            ...(role.versionBefore ? { versionBefore: role.versionBefore } : {}),
          });
      }
      arr.push(makeFolder(join(assetsDir, "fallbacks")));
    },
    decodeToRaw: (d: Uint8Array) => decodePng(d),
    encodeRawToPng: (p: { data: Uint8Array; width: number; height: number }) =>
      encodeStoredPng(p.data, p.width, p.height),
    getImageSize: async (d: Uint8Array) => decodePng(d),
    webgl2: () => false,
    batchedMesh: false,
    maxTextureSize: () => 4096,
  });
  return { core, encodeStoredPng };
}

describe("modelBounds", () => {
  test("computes bounds with parent inheritance, child overrides, AABB rotations, rescale, cycles, and async disk resolution", async () => {
    const resolveJson = mapResolver({
      "assets/mod/models/block/fancy_table.json": {
        parent: "mod:block/base_table",
        textures: { top: "mod:block/oak" },
      },
      "assets/mod/models/block/base_table.json": { parent: "block/cube_slab" },
      "assets/minecraft/models/block/cube_slab.json": {
        elements: [
          { from: [0, 12, 0], to: [16, 16, 16] },
          { from: [2, 0, 2], to: [4, 12, 4] },
        ],
      },
      "assets/mod/models/block/override_table.json": {
        parent: "mod:block/base_table",
        elements: [{ from: [4, 0, 4], to: [12, 8, 12] }],
      },
      "assets/mod/models/block/empty_override.json": {
        parent: "mod:block/base_table",
        elements: [],
      },
      "assets/minecraft/models/block/cross_plant.json": {
        elements: [
          {
            from: [0, 0, 8],
            to: [16, 16, 8],
            rotation: { origin: [8, 8, 8], axis: "y", angle: 135, rescale: true },
          },
        ],
      },
      "assets/minecraft/models/block/asym_multi.json": {
        elements: [
          {
            from: [2, 3, 5],
            to: [14, 9, 11],
            rotation: { origin: [6, 7, 8], x: 30, y: 45, z: 60 },
          },
        ],
      },
      "assets/minecraft/models/block/asym_box.json": {
        elements: [{ from: [0, 0, 0], to: [16, 6, 4] }],
      },
      "assets/mod/models/block/loop_a.json": { parent: "mod:block/loop_b" },
      "assets/mod/models/block/loop_b.json": { parent: "mod:block/loop_a" },
      "assets/minecraft/models/item/apple.json": { parent: "minecraft:item/generated" },
      "assets/minecraft/models/item/generated.json": { parent: "builtin/generated" },
    });

    const b = (min: number[], max: number[], size: number[]) => ({ min, max, size });
    const mb = (id: string, p?: Record<string, number>) => modelBounds(resolveJson, id, p);
    expect(mb("mod:block/fancy_table")).toEqual(b([0, 0, 0], [1, 1, 1], [1, 1, 1]));
    expect(mb("mod:block/override_table")).toEqual(
      b([0.25, 0, 0.25], [0.75, 0.5, 0.75], [0.5, 0.5, 0.5]),
    );
    for (const id of ["mod:block/empty_override", "mod:block/loop_a", "minecraft:item/apple"])
      expect(mb(id)).toBeNull();

    const plant = mb("minecraft:block/cross_plant")!;
    const pRect = [plant.min[0], plant.max[0], plant.min[2], plant.max[2]].map(
      (v) => +v.toFixed(6),
    );
    expect(pRect).toEqual([0, 1, 0, 1]);

    const boxFrom = ([x0, x1, y0, y1, z0, z1]: number[], o: THREE.Vector3, e: THREE.Euler) => {
      const box = new THREE.Box3(),
        m = new THREE.Matrix4().makeRotationFromEuler(e);
      for (const x of [x0, x1])
        for (const y of [y0, y1])
          for (const z of [z0, z1])
            box.expandByPoint(new THREE.Vector3(x - o.x, y - o.y, z - o.z).applyMatrix4(m).add(o));
      return box;
    };
    const rad = THREE.MathUtils.degToRad;
    const asym = mb("minecraft:block/asym_multi")!;
    const e1 = new THREE.Euler(rad(30), rad(45), rad(60), "ZYX");
    const refBox = boxFrom([2, 14, 3, 9, 5, 11], new THREE.Vector3(6, 7, 8), e1);
    expect(asym.min[0]).toBeCloseTo(refBox.min.x / 16, 6);
    expect(asym.max[2]).toBeCloseTo(refBox.max.z / 16, 6);

    const bsRot = mb("minecraft:block/asym_box", { x: 90, y: 90 })!;
    const e2 = new THREE.Euler(rad(-90), rad(-90), 0, "ZYX");
    const bsBox = boxFrom([0, 16, 0, 6, 0, 4], new THREE.Vector3(8, 8, 8), e2);
    expect(bsRot.min[1]).toBeCloseTo(bsBox.min.y / 16, 6);
    expect(bsRot.max[2]).toBeCloseTo(bsBox.max.z / 16, 6);
    expect(mb("minecraft:block/asym_box", { x: Number.NaN, y: Infinity })).toEqual(
      b([0, 0, 0], [1, 6 / 16, 4 / 16], [1, 6 / 16, 4 / 16]),
    );

    const diskResolver = (path: string) => {
      const full = join(GOHANS_PACK_ROOT, path);
      return existsSync(full) ? (JSON.parse(readFileSync(full, "utf8")) as ModelJsonLike) : null;
    };
    const syncBounds = modelBounds(diskResolver, "gohans:block/computer_beige");
    expect(syncBounds).not.toBeNull();
    const asyncBounds = await modelBounds(
      async (p) => diskResolver(p),
      "gohans:block/computer_beige",
    );
    expect(asyncBounds).toEqual(syncBounds);
  });
});

describe("texture", () => {
  test("reads a texture through the asset stack as a pixel-sharp sRGB texture, and names a missing one", async () => {
    const read: string[] = [];
    const image = { width: 16, height: 16 };
    const renderer = {
      async readTexture(path: string) {
        read.push(path);
        return path.includes("missing") ? null : { image };
      },
    } as unknown as ModelRendererApi;
    const t = await texture([], "block/iron_block", { renderer });
    expect([t.image, t.magFilter, t.colorSpace, t.wrapS]).toEqual([
      image,
      THREE.NearestFilter,
      THREE.SRGBColorSpace,
      THREE.RepeatWrapping,
    ]);
    await texture([], "mymod:item/mug", { renderer });
    expect(read).toEqual([
      "assets/minecraft/textures/block/iron_block.png",
      "assets/mymod/textures/item/mug.png",
    ]);
    const missRe = "assets/minecraft/textures/block/missing_thing.png";
    await expect(texture([], "block/missing_thing", { renderer })).rejects.toThrow(missRe);
  });
});

describe("blockModel and itemModel", () => {
  test("blockModel passes block placement context for light emission, assembles multiparts at 1/16 scale, and rejects empty id", async () => {
    const loadedData = (root: THREE.Object3D) => {
      const out: Array<{ model: unknown; args: unknown }> = [];
      root.traverse((o) => {
        if (o.userData?.model) out.push(o.userData as { model: unknown; args: unknown });
      });
      return out;
    };

    const { renderer } = makeFakeRenderer({
      blockParts: [
        { type: "block", model: "minecraft:block/oak_fence_post" },
        { type: "block", model: "minecraft:block/oak_fence_side", y: 90 },
      ],
      meshBoxes: [
        { from: [6, 0, 6], to: [10, 16, 10] },
        { from: [7, 6, 0], to: [9, 15, 6] },
      ],
    });

    const fence = await blockModel([], "block:minecraft:oak_fence", { north: true }, { renderer });
    expect(fence).toBeInstanceOf(THREE.Group);
    expect(fence.scale.toArray()).toEqual([1, 1, 1]);
    expect(loadedData(fence)).toHaveLength(2);
    expect(loadedData(fence)[0]?.args).toEqual({
      lighting: "scene",
      animate: false,
      display: {},
      block: { id: "minecraft:oak_fence", properties: { north: true } },
    });

    const box = new THREE.Box3().setFromObject(fence);
    expect(box.getSize(new THREE.Vector3()).y).toBeCloseTo(1, 5);
    expect([box.min.y, box.max.y].map((v) => +v.toFixed(5))).toEqual([-0.5, 0.5]);

    const meshes: THREE.Mesh[] = [];
    fence.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
    });
    expect(meshes).toHaveLength(2);
    expect(meshes.every((m) => m.castShadow && m.receiveShadow)).toBe(true);

    const { renderer: noShadowRenderer } = makeFakeRenderer();
    const unlit = await blockModel(
      [],
      "minecraft:stone",
      {},
      { shadows: false, renderer: noShadowRenderer },
    );
    unlit.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) expect([o.castShadow, o.receiveShadow]).toEqual([false, false]);
    });

    await expect(blockModel([], "", {}, { renderer: noShadowRenderer })).rejects.toThrow();
    await expect(
      blockModel([], "minecraft:", {}, { renderer: noShadowRenderer }),
    ).rejects.toThrow();
  });

  test("a model ID with an explicit namespace and an empty path never reaches the renderer", async () => {
    let calls = 0;
    const renderer = new Proxy(
      {},
      { get: () => () => (calls++, []) },
    ) as unknown as ModelRendererApi;
    for (const ns of ["", "minecraft", "mods", "gohans_1", "pack.with.dots"]) {
      for (const pad of ["", " ", "\t"]) {
        await expect(blockModel([], `${pad}block:${ns}:${pad}`, {}, { renderer })).rejects.toThrow(
          /valid block id/,
        );
        await expect(itemModel([], `${pad}item:${ns}:${pad}`, 0.5, { renderer })).rejects.toThrow(
          /valid item id/,
        );
      }
    }
    expect(calls).toBe(0);
  });

  test("itemModel handles composite items, falls back on missing sentinel, and resolves explicit '/' paths", async () => {
    const firstModel = (root: THREE.Object3D) => {
      let found: unknown;
      root.traverse((o) => {
        if (!found && o.userData?.model) found = o.userData.model;
      });
      return found;
    };
    const composite = makeFakeRenderer({
      itemParts: [
        { type: "item", model: "minecraft:item/potion_overlay", tints: ["#385dc6"] },
        { type: "item", model: "minecraft:item/potion" },
      ],
    });
    const potion = await itemModel([], "item:minecraft:potion", 0.5, {
      renderer: composite.renderer,
    });
    expect(potion.scale.toArray()).toEqual([1, 1, 1]);
    expect(new THREE.Box3().setFromObject(potion).getSize(new THREE.Vector3()).y).toBeCloseTo(
      0.5,
      5,
    );

    const legacy = makeFakeRenderer({
      itemParts: [{ type: "item", model: "block-model-renderer:missing" }],
    });
    const mug = await itemModel([], "mod:coffee_mug", undefined, { renderer: legacy.renderer });
    expect(firstModel(mug)).toEqual({
      resolved: true,
      input: { model: "mod:item/coffee_mug", type: "item" },
    });
    expect(new THREE.Box3().setFromObject(mug).getSize(new THREE.Vector3()).y).toBeCloseTo(0.42, 5);

    const apple = await itemModel([], "item/apple", 0.4, { renderer: makeFakeRenderer().renderer });
    expect(firstModel(apple)).toEqual({
      resolved: true,
      input: { model: "minecraft:item/apple", type: "item" },
    });

    await expect(itemModel([], "", 0.42, { renderer: legacy.renderer })).rejects.toThrow();
    await expect(itemModel([], "apple", 0, { renderer: legacy.renderer })).rejects.toThrow();
  });

  const vaultJarPath = process.env.MC_VAULT_ROOT
    ? join(process.env.MC_VAULT_ROOT, "jar/client_assets.zip")
    : null;

  test.skipIf(!vaultJarPath || !existsSync(vaultJarPath))(
    "real block-model-renderer core loads MC 1.21.11 emissive blocks, 1.21.4+ items, and legacy mod items",
    async () => {
      const { core, encodeStoredPng } = await loadRealBmrCore();
      const whitePx = encodeStoredPng(new Uint8Array([255, 255, 255, 255]), 1, 1);
      const enc = new TextEncoder();
      const faces = Object.fromEntries(
        ["up", "north", "south", "east", "west", "down"].map((d) => [d, { texture: "#all" }]),
      );
      const legacyModZip = zipSync({
        "assets/testmod/models/item/legacy_mug.json": enc.encode(
          JSON.stringify({
            elements: [{ from: [4, 0, 4], to: [12, 10, 12], faces }],
            textures: { all: "testmod:item/mug" },
          }),
        ),
        "assets/testmod/textures/item/mug.png": whitePx,
      });
      const sources = await core.prepareAssets([legacyModZip, vaultJarPath!], {
        cache: true,
        version: "1.21.11",
      });

      const hasEmission = (group: THREE.Object3D) => {
        let found = false;
        group.traverse((o) => {
          const m = (o as THREE.Mesh).material;
          for (const mat of (Array.isArray(m) ? m : [m]) as THREE.MeshStandardMaterial[])
            if (mat?.emissiveMap && mat.emissive?.getHex() !== 0) found = true;
        });
        return found;
      };
      const hasMissing = (group: THREE.Object3D) => {
        let missing = false;
        group.traverse((o) => {
          const m = o.userData?.model as
            | { model?: string; elements?: Array<{ faces?: Record<string, { texture?: string }> }> }
            | string;
          const badFace =
            typeof m === "object" &&
            m?.elements?.some((el) =>
              Object.values(el?.faces ?? {}).some((f) => f?.texture === "#missing"),
            );
          if ((typeof m === "string" ? m : m?.model)?.includes("missing") || badFace)
            missing = true;
        });
        return missing;
      };

      const loadBlk = (id: string, props: Record<string, unknown> = {}) =>
        blockModel(sources as never, id, props, { renderer: core });
      const loadItm = (id: string, scale = 0.42, extra: Record<string, unknown> = {}) =>
        itemModel(sources as never, id, scale, { renderer: core, ...extra });

      expect(hasMissing(await loadItm("minecraft:nonexistent_item_xyz"))).toBe(true);
      expect(hasEmission(await loadBlk("minecraft:lantern"))).toBe(true);
      expect(hasEmission(await loadBlk("minecraft:redstone_lamp", { lit: true }))).toBe(true);
      expect(hasEmission(await loadBlk("minecraft:redstone_lamp", { lit: false }))).toBe(false);

      for (const id of ["minecraft:oak_planks", "minecraft:apple", "minecraft:potion"]) {
        const g = await loadItm(id);
        expect(hasMissing(g), `${id} should not resolve to missing model`).toBe(false);
        const sz = new THREE.Box3().setFromObject(g).getSize(new THREE.Vector3());
        expect([sz.x > 0.1, sz.y > 0.1, sz.z > 0.01]).toEqual([true, true, true]);
      }

      const apple = await loadItm("minecraft:apple", 0.42, {
        components: { "minecraft:enchantment_glint_override": true },
      });
      let glint = false;
      apple.traverse((object) => {
        glint ||= object.userData.glint === true;
      });
      expect(glint).toBe(true);

      const mug = await loadItm("testmod:legacy_mug", 0.5);
      expect(hasMissing(mug)).toBe(false);
      const ms = new THREE.Box3().setFromObject(mug).getSize(new THREE.Vector3());
      expect(ms.toArray().map((v) => +v.toFixed(4))).toEqual([
        0.25,
        +((10 / 16) * 0.5).toFixed(4),
        0.25,
      ]);
    },
  );
});
