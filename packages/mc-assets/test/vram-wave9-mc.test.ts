import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { asVariant, buildVariants } from "../src/variants";

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

describe("Wave-9 mc-assets variants dispose fixes", () => {
  test("Bug 4: buildVariants exposes idempotent dispose() calling s.dispose(), freeing cubes() geometries/materials while sparing shared textures, and removing groups from parent", async () => {
    const sharedTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    sharedTex.userData = { shared: true };
    const sharedTexTracked = trackDispose(sharedTex);

    const createdScenes: Array<{
      id: string;
      group: THREE.Group;
      geo: THREE.BufferGeometry;
      mat: THREE.MeshBasicMaterial;
      disposeCount: number;
    }> = [];

    const loadedCubeParts: Array<{
      group: THREE.Group;
      geo: THREE.BufferGeometry;
      mat: THREE.MeshBasicMaterial;
    }> = [];

    const fakeRenderer = {
      prepareAssets: async (sources: unknown) => sources,
      createScene: async (_assets: unknown, blocks: Array<{ id: string }>) => {
        const group = new THREE.Group();
        const geo = new THREE.BoxGeometry(16, 16, 16);
        const mat = new THREE.MeshBasicMaterial({ map: sharedTex });
        group.add(new THREE.Mesh(geo, mat));
        const rec = {
          id: blocks[0]!.id,
          group,
          geo,
          mat,
          disposeCount: 0,
          dispose() {
            rec.disposeCount += 1;
            geo.dispose();
            mat.dispose();
            group.removeFromParent();
          },
        };
        createdScenes.push(rec);
        return rec;
      },
      parseBlockstate: async (_assets: unknown, id: string) => [{ model: id }],
      resolveModelData: async (_assets: unknown, ref: { model: string }) => ref,
      loadModel: async (scene: THREE.Object3D) => {
        const geo = new THREE.BoxGeometry(4, 2, 4);
        const mat = new THREE.MeshBasicMaterial({ map: sharedTex });
        const mesh = new THREE.Mesh(geo, mat);
        const g = new THREE.Group();
        g.add(mesh);
        scene.add(g);
        loadedCubeParts.push({ group: g, geo, mat });
        return g;
      },
    };

    const root = new THREE.Group();

    const list = [
      {
        id: "folder",
        title: "Folder",
        pos: [0, 0, 0],
        options: [
          { id: "folder_0", title: "Blue" },
          { id: "folder_1", title: "Red" },
        ],
      },
      {
        id: "pc",
        title: "PC",
        pos: [1, 0, 0],
        loose: { suffix: "_keys", pivot: [8, 0, 8] },
        options: [
          { id: "computer_beige", title: "Beige" },
          { id: "computer_black", title: "Black" },
        ],
      },
    ];

    const variants = await buildVariants(
      list,
      ["pack"],
      (g: THREE.Object3D) => root.add(g),
      (box: THREE.Box3) => () => ({ min: box.min.toArray(), max: box.max.toArray() }),
      fakeRenderer,
    );

    expect(variants).toHaveLength(2);
    expect(createdScenes).toHaveLength(4);
    expect(loadedCubeParts).toHaveLength(2);

    const [folderVar, pcVar] = variants as [
      ReturnType<typeof asVariant> & { dispose: () => void; loose: THREE.Group | null },
      ReturnType<typeof asVariant> & { dispose: () => void; loose: THREE.Group | null },
    ];

    expect(typeof folderVar.dispose).toBe("function");
    expect(typeof pcVar.dispose).toBe("function");
    expect(pcVar.loose).toBeInstanceOf(THREE.Group);
    expect(pcVar.loose!.parent).toBe(root);

    const sceneGeos = createdScenes.map((s) => trackDispose(s.geo));
    const sceneMats = createdScenes.map((s) => trackDispose(s.mat));
    const cubeGeos = loadedCubeParts.map((p) => trackDispose(p.geo));
    const cubeMats = loadedCubeParts.map((p) => trackDispose(p.mat));

    folderVar.dispose();
    folderVar.dispose();
    pcVar.dispose();
    pcVar.dispose();

    expect(root.children).toHaveLength(0);
    expect(pcVar.loose!.children).toHaveLength(0);
    expect(pcVar.loose!.parent).toBeNull();

    for (const s of createdScenes) expect(s.disposeCount).toBe(1);
    for (const g of sceneGeos) expect(g.count).toBe(1);
    for (const m of sceneMats) expect(m.count).toBe(1);
    for (const g of cubeGeos) expect(g.count).toBe(1);
    for (const m of cubeMats) expect(m.count).toBe(1);
    expect(sharedTexTracked.count).toBe(0);

    sharedTex.dispose();
  });

  test("Bug 4: asVariant exposes idempotent dispose() that disposes geometries/materials and detaches looks while sparing shared textures", () => {
    const parent = new THREE.Group();
    const tex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    tex.userData = { shared: true };
    const texTracked = trackDispose(tex);

    const g1 = new THREE.Group();
    const geo1 = new THREE.BoxGeometry(1, 1, 1);
    const mat1 = new THREE.MeshBasicMaterial({ map: tex });
    g1.add(new THREE.Mesh(geo1, mat1));

    const g2 = new THREE.Group();
    const geo2 = new THREE.BoxGeometry(1, 1, 1);
    const mat2 = new THREE.MeshBasicMaterial({ map: tex });
    g2.add(new THREE.Mesh(geo2, mat2));

    parent.add(g1, g2);

    const geo1Tracked = trackDispose(geo1);
    const geo2Tracked = trackDispose(geo2);
    const mat1Tracked = trackDispose(mat1);
    const mat2Tracked = trackDispose(mat2);

    const box = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
    const variant = asVariant(
      {
        id: "demo",
        title: "Demo",
        options: [
          { id: "a", title: "A" },
          { id: "b", title: "B" },
        ],
      },
      [g1, g2],
      box,
      () => [],
    ) as ReturnType<typeof asVariant> & { dispose: () => void };

    expect(typeof variant.dispose).toBe("function");
    variant.dispose();
    variant.dispose();

    expect(g1.parent).toBeNull();
    expect(g2.parent).toBeNull();
    expect(geo1Tracked.count).toBe(1);
    expect(geo2Tracked.count).toBe(1);
    expect(mat1Tracked.count).toBe(1);
    expect(mat2Tracked.count).toBe(1);
    expect(texTracked.count).toBe(0);

    tex.dispose();
  });

  test("Bug 4 polish: buildVariants disposes already-created handles and cubes when an option rejects partway through", async () => {
    const root = new THREE.Group();
    const created: Array<{ disposeCount: number; group: THREE.Group; geo: THREE.BufferGeometry; mat: THREE.MeshBasicMaterial }> = [];
    const cubesCreated: Array<{
      geoTracked: { count: number };
      matTracked: { count: number };
    }> = [];

    const fakeRenderer = {
      prepareAssets: async (sources: unknown) => sources,
      createScene: async (_assets: unknown, blocks: Array<{ id: string }>) => {
        if (blocks[0]!.id.endsWith(":bad")) {
          throw new Error("boom option");
        }
        const group = new THREE.Group();
        const geo = new THREE.BoxGeometry(16, 16, 16);
        const mat = new THREE.MeshBasicMaterial();
        group.add(new THREE.Mesh(geo, mat));
        const rec = {
          group,
          geo,
          mat,
          disposeCount: 0,
          dispose() {
            rec.disposeCount += 1;
            geo.dispose();
            mat.dispose();
            group.removeFromParent();
          },
        };
        created.push(rec);
        return rec;
      },
      parseBlockstate: async (_assets: unknown, id: string) => [{ model: id }],
      resolveModelData: async (_assets: unknown, ref: { model: string }) => ref,
      loadModel: async (scene: THREE.Object3D) => {
        const geo = new THREE.BoxGeometry(4, 2, 4);
        const mat = new THREE.MeshBasicMaterial();
        const g = new THREE.Group();
        g.add(new THREE.Mesh(geo, mat));
        scene.add(g);
        cubesCreated.push({ geoTracked: trackDispose(geo), matTracked: trackDispose(mat) });
        return g;
      },
    };

    const list = [
      {
        id: "pc",
        title: "PC",
        pos: [0, 0, 0],
        loose: { suffix: "_keys", pivot: [8, 0, 8] },
        options: [
          { id: "good", title: "Good" },
          { id: "bad", title: "Bad" },
        ],
      },
    ];

    await expect(
      buildVariants(
        list,
        ["pack"],
        (g: THREE.Object3D) => root.add(g),
        (box: THREE.Box3) => () => ({ min: box.min.toArray(), max: box.max.toArray() }),
        fakeRenderer,
      ),
    ).rejects.toThrow("boom option");

    expect(created).toHaveLength(1);
    expect(created[0]!.disposeCount).toBe(1);
    expect(cubesCreated).toHaveLength(1);
    expect(cubesCreated[0]!.geoTracked.count).toBe(1);
    expect(cubesCreated[0]!.matTracked.count).toBe(1);
    expect(root.children).toHaveLength(0);
  });
});
