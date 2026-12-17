import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import {
  clearAssetCaches,
  loadModel,
  loadTexture,
  releaseModelCache,
  releaseTextureCache,
} from "../src/assets";
import { hdriSun, splitSun } from "../src/hdri-sun";
import { createInstancedBoxBatch } from "../src/set-kit";
import { buildVehicleRig } from "../src/vehicle-rig";

function makeAtlasTexture(size = 8): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const dark = x >= 2 && x <= 5 && y >= 2 && y <= 5;
      data[i] = dark ? 10 : 210;
      data[i + 1] = dark ? 12 : 80;
      data[i + 2] = dark ? 15 : 70;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size);
  tex.needsUpdate = true;
  return tex;
}

function makeWheelsGroup(tireMat: THREE.MeshStandardMaterial): THREE.Mesh[] {
  const coords: [string, number, number, number][] = [
    ["WheelFL", 0.85, 0.35, 1.4],
    ["WheelFR", -0.85, 0.35, 1.4],
    ["WheelRL", 0.85, 0.35, -1.4],
    ["WheelRR", -0.85, 0.35, -1.4],
  ];
  return coords.map(([name, x, y, z]) => {
    const geo = new THREE.CylinderGeometry(0.35, 0.35, 0.24, 12);
    geo.rotateZ(Math.PI / 2);
    const mesh = new THREE.Mesh(geo, tireMat);
    mesh.name = name;
    mesh.position.set(x, y, z);
    return mesh;
  });
}

function setConstantUv(geo: THREE.BufferGeometry, u: number, v: number): void {
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u, v);
}

function countDisposes(target: THREE.EventDispatcher): () => number {
  let count = 0;
  target.addEventListener("dispose", () => {
    count++;
  });
  return () => count;
}

describe("Wave-8 Bug 1: buildVehicleRig windowMasks deduplication, no-overlap fast path & dispose", () => {
  test("deduplicates windowMasks/painted/glass materials across sub-meshes, skips non-overlapping & wheel-only parts, and disposes once", () => {
    const root = new THREE.Group();
    const atlas = makeAtlasTexture(8);
    let imageReads = 0;
    const rawImage = atlas.image;
    Object.defineProperty(atlas, "image", {
      configurable: true,
      get() {
        imageReads++;
        return rawImage;
      },
    });

    const bodyMat = new THREE.MeshStandardMaterial({ name: "Paint", map: atlas });
    const trimMat = new THREE.MeshStandardMaterial({ name: "PaintTrim", map: atlas });
    const tireMat = new THREE.MeshStandardMaterial({ name: "TireMat", color: 0x222222 });
    const tailMat = new THREE.MeshStandardMaterial({ name: "TailLamp", color: 0xaa1111 });

    const bodyMatDisposes = countDisposes(bodyMat);
    const atlasDisposes = countDisposes(atlas);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 2.0), bodyMat);
    cabin.name = "BodyCabin";
    cabin.position.set(0, 1.0, 0);

    const door = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.7, 1.2), bodyMat);
    door.name = "BodyDoor";
    door.position.set(0, 0.85, 0.2);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.5, 1.0), trimMat);
    trim.name = "BodyTrim";
    trim.position.set(0, 1.1, -0.3);

    const hoodGeo = new THREE.BoxGeometry(1.7, 0.4, 1.4);
    setConstantUv(hoodGeo, 0.05, 0.05);
    const hood = new THREE.Mesh(hoodGeo, bodyMat);
    hood.name = "BodyHood";
    hood.position.set(0, 0.75, 1.5);

    const wheelPaintGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.12, 8);
    wheelPaintGeo.rotateZ(Math.PI / 2);
    const wheelPaint = new THREE.Mesh(wheelPaintGeo, bodyMat);
    wheelPaint.name = "WheelCap";
    wheelPaint.position.set(0.85, 0.35, 1.4);

    const tail = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.2, 0.1), tailMat);
    tail.name = "TailMesh";
    tail.position.set(0, 0.75, -2.1);

    root.add(cabin, door, trim, hood, wheelPaint, tail, ...makeWheelsGroup(tireMat));

    const rig = buildVehicleRig(root, {
      name: "SharedAtlasCar",
      length: 4.5,
      tires: /^TireMat /,
      tail: /^TailLamp /,
      clearcoat: true,
      glass: { on: /^Paint/, boxes: [[0.25, 0.25, 0.75, 0.75]], darkThreshold: 40 },
    });

    expect(imageReads).toBe(1);

    const bodyMeshes: THREE.Mesh[] = [];
    rig.body.traverse((o) => {
      if (o instanceof THREE.Mesh) bodyMeshes.push(o);
    });

    const paintedMeshes = bodyMeshes.filter((m) => {
      const mat = m.material as THREE.MeshStandardMaterial;
      return !mat.transparent && mat.alphaMap !== null;
    });
    const glassMeshes = bodyMeshes.filter((m) => {
      const mat = m.material as THREE.MeshStandardMaterial;
      return mat.transparent && mat.alphaMap !== null;
    });
    const plainBodyMeshes = bodyMeshes.filter((m) => {
      const mat = m.material as THREE.MeshStandardMaterial;
      return !mat.transparent && mat.alphaMap === null && !rig.brakeLights.includes(mat);
    });

    expect(paintedMeshes.length).toBe(3);
    expect(glassMeshes.length).toBe(3);
    expect(plainBodyMeshes.length).toBe(1);

    const paintMats = new Set(paintedMeshes.map((m) => m.material as THREE.MeshStandardMaterial));
    const paintMasks = new Set(
      paintedMeshes.map((m) => (m.material as THREE.MeshStandardMaterial).alphaMap),
    );
    const glassMats = new Set(glassMeshes.map((m) => m.material as THREE.MeshPhysicalMaterial));
    const glassMasks = new Set(
      glassMeshes.map((m) => (m.material as THREE.MeshPhysicalMaterial).alphaMap),
    );

    expect(paintMasks.size).toBe(1);
    expect(glassMasks.size).toBe(1);
    expect(glassMats.size).toBe(1);
    expect(paintMats.size).toBe(2);
    expect(paintedMeshes[0]!.material).toBe(paintedMeshes[1]!.material);

    const hoodMat = plainBodyMeshes[0]!.material as THREE.MeshStandardMaterial;
    expect(hoodMat.alphaMap).toBeNull();
    expect(hoodMat.alphaTest).toBe(0);

    const trackedDisposes: (() => number)[] = [];
    for (const tex of [...paintMasks, ...glassMasks]) {
      trackedDisposes.push(countDisposes(tex!));
    }
    for (const mat of [...paintMats, ...glassMats, ...rig.brakeLights, hoodMat]) {
      trackedDisposes.push(countDisposes(mat));
    }

    expect(typeof rig.dispose).toBe("function");
    rig.dispose();
    rig.dispose();

    for (const getCount of trackedDisposes) {
      expect(getCount()).toBe(1);
    }
    expect(bodyMatDisposes()).toBe(0);
    expect(atlasDisposes()).toBe(0);

    bodyMat.dispose();
    trimMat.dispose();
    tireMat.dispose();
    tailMat.dispose();
    atlas.dispose();
  });

  test("skips windowMasks entirely when matching sub-meshes have no UV overlap with glass boxes", () => {
    const root = new THREE.Group();
    const atlas = makeAtlasTexture(8);
    let imageReads = 0;
    const rawImage = atlas.image;
    Object.defineProperty(atlas, "image", {
      configurable: true,
      get() {
        imageReads++;
        return rawImage;
      },
    });

    const bodyMat = new THREE.MeshStandardMaterial({ name: "Paint", map: atlas });
    const tireMat = new THREE.MeshStandardMaterial({ name: "TireMat", color: 0x222222 });
    const hoodGeo = new THREE.BoxGeometry(1.7, 0.8, 4.2);
    setConstantUv(hoodGeo, 0.05, 0.05);
    const hood = new THREE.Mesh(hoodGeo, bodyMat);
    hood.name = "NoGlassBody";
    hood.position.set(0, 0.85, 0);

    root.add(hood, ...makeWheelsGroup(tireMat));

    const rig = buildVehicleRig(root, {
      name: "NoGlassCar",
      length: 4.5,
      tires: /^TireMat /,
      glass: { on: /^Paint /, boxes: [[0.25, 0.25, 0.75, 0.75]], darkThreshold: 40 },
    });

    expect(imageReads).toBe(0);
    rig.body.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        expect((o.material as THREE.MeshStandardMaterial).alphaMap).toBeNull();
      }
    });
    rig.dispose();
    bodyMat.dispose();
    tireMat.dispose();
    atlas.dispose();
  });
});

describe("Wave-8 Bug 2: assets.ts shared flags, cache release APIs & generation counter", () => {
  test("marks cached loadModel geometries/textures shared, skips cache:false and dequantized clones, and releases cleanly", async () => {
    const origGltf = GLTFLoader.prototype.loadAsync;
    let loadCalls = 0;
    const createdGeos: THREE.BufferGeometry[] = [];
    const createdTexs: THREE.Texture[] = [];
    const geoDisposes: (() => number)[] = [];
    const texDisposes: (() => number)[] = [];

    GLTFLoader.prototype.loadAsync = async () => {
      loadCalls++;
      const geo = new THREE.BoxGeometry(1, 1, 1);
      const tex = new THREE.DataTexture(new Uint8Array([180, 120, 90, 255]), 1, 1);
      tex.needsUpdate = true;
      createdGeos.push(geo);
      createdTexs.push(tex);
      geoDisposes.push(countDisposes(geo));
      texDisposes.push(countDisposes(tex));
      const g = new THREE.Group();
      g.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.02, map: tex })));
      return { scene: g, animations: [] } as never;
    };

    try {
      const url = "https://example.invalid/wave8-shared-model.glb";
      const cached = await loadModel(url);
      const cachedSanitized = await loadModel(url, { sanitize: true });
      const dequantized = await loadModel(url, { dequantize: true });
      const uncached = await loadModel(url, { cache: false });

      expect(loadCalls).toBe(2);

      const cachedMesh = cached.children[0] as THREE.Mesh;
      const cachedMat = cachedMesh.material as THREE.MeshStandardMaterial;
      expect(cachedMesh.geometry.userData.shared).toBe(true);
      expect(cachedMat.map?.userData.shared).toBe(true);
      expect(cachedMat.userData.shared).not.toBe(true);

      const sanMesh = cachedSanitized.children[0] as THREE.Mesh;
      const sanMat = sanMesh.material as THREE.MeshStandardMaterial;
      expect(sanMesh.geometry.userData.shared).toBe(true);
      expect(sanMat.map?.userData.shared).toBe(true);
      expect(sanMat.userData.shared).not.toBe(true);

      const deqMesh = dequantized.children[0] as THREE.Mesh;
      expect(deqMesh.geometry).not.toBe(cachedMesh.geometry);
      expect(deqMesh.geometry.userData.shared).not.toBe(true);

      const uncachedMesh = uncached.children[0] as THREE.Mesh;
      const uncachedMat = uncachedMesh.material as THREE.MeshStandardMaterial;
      expect(uncachedMesh.geometry.userData.shared).not.toBe(true);
      expect(uncachedMat.map?.userData.shared).not.toBe(true);

      releaseModelCache();

      expect(geoDisposes[0]!()).toBe(1);
      expect(texDisposes[0]!()).toBe(1);
      expect(geoDisposes[1]!()).toBe(0);
      expect(texDisposes[1]!()).toBe(0);

      await loadModel(url);
      expect(loadCalls).toBe(3);

      releaseModelCache();
      deqMesh.geometry.dispose();
      uncachedMesh.geometry.dispose();
      uncachedMat.map?.dispose();
      uncachedMat.dispose();
    } finally {
      GLTFLoader.prototype.loadAsync = origGltf;
    }
  });

  test("generation counter prevents in-flight model/texture loads from repopulating cleared caches", async () => {
    const origGltf = GLTFLoader.prototype.loadAsync;
    const origTexLoad = THREE.TextureLoader.prototype.loadAsync;
    let gltfCalls = 0;
    let texCalls = 0;
    let resolveFirstGltf!: () => void;
    let resolveFirstTex!: () => void;

    GLTFLoader.prototype.loadAsync = async () => {
      const n = ++gltfCalls;
      if (n === 1) {
        await new Promise<void>((r) => {
          resolveFirstGltf = r;
        });
      }
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()));
      return { scene: g, animations: [] } as never;
    };

    const baseTextures: THREE.DataTexture[] = [];
    THREE.TextureLoader.prototype.loadAsync = async () => {
      const n = ++texCalls;
      if (n === 1) {
        await new Promise<void>((r) => {
          resolveFirstTex = r;
        });
      }
      const t = new THREE.DataTexture(new Uint8Array([100, 100, 100, 255]), 1, 1);
      t.needsUpdate = true;
      baseTextures.push(t);
      return t;
    };

    try {
      const mUrl = "https://example.invalid/wave8-inflight.glb";
      const tUrl = "https://example.invalid/wave8-inflight.png";
      const pendingModel = loadModel(mUrl);
      const pendingTex = loadTexture(tUrl);

      clearAssetCaches();

      resolveFirstGltf();
      resolveFirstTex();
      await pendingModel;
      const staleTex = await pendingTex;
      staleTex.dispose();

      await loadModel(mUrl);
      const freshTex = await loadTexture(tUrl);
      expect(gltfCalls).toBe(2);
      expect(texCalls).toBe(2);

      const secondBaseDisposes = countDisposes(baseTextures[1]!);
      releaseTextureCache();
      expect(secondBaseDisposes()).toBe(1);

      await loadTexture(tUrl);
      expect(texCalls).toBe(3);

      freshTex.dispose();
      clearAssetCaches();
    } finally {
      GLTFLoader.prototype.loadAsync = origGltf;
      THREE.TextureLoader.prototype.loadAsync = origTexLoad;
    }
  });
});

describe("Wave-8 Bug 3: hdriSun skips Float32 copy & strip loop with bit-identical output", () => {
  test("does not clone or mutate image.data and matches splitSun().sun bit-for-bit", () => {
    const width = 64;
    const height = 32;
    const data = new Float32Array(width * height * 4).fill(0.25);
    const sunPixel = (8 * width + 20) * 4;
    data[sunPixel] = 4000;
    data[sunPixel + 1] = 3500;
    data[sunPixel + 2] = 2800;
    const snapshot = data.slice();

    let sliceCalls = 0;
    const origSlice = data.slice.bind(data);
    data.slice = ((...args: Parameters<Float32Array["slice"]>) => {
      sliceCalls++;
      return origSlice(...args);
    }) as Float32Array["slice"];

    const got = hdriSun({ data, width, height });
    expect(sliceCalls).toBe(0);
    expect(Array.from(data)).toEqual(Array.from(snapshot));

    const expected = splitSun({ data: snapshot.slice(), width, height }).sun;
    expect(got).toEqual(expected);

    const overcast = new Float32Array(width * height * 4).fill(0.3);
    expect(hdriSun({ data: overcast, width, height })).toEqual(
      splitSun({ data: overcast.slice(), width, height }).sun,
    );
  });
});

describe("Wave-8 Bug 4: createInstancedBoxBatch.dispose disposes InstancedMesh VBOs and clears buckets", () => {
  test("disposes every built InstancedMesh once, spares caller materials, and clears buckets", () => {
    const matA = new THREE.MeshStandardMaterial({ color: 0xcccccc });
    const matB = new THREE.MeshStandardMaterial({ color: 0x666666 });
    const callerMatADisposes = countDisposes(matA);
    const callerMatBDisposes = countDisposes(matB);

    const batch = createInstancedBoxBatch({ worldMetreUv: true });
    batch.add([0, 0, 0], [2, 1, 1], matA);
    batch.add([3, 0, 0], [1, 2, 1], matA);
    batch.add([0, 0, 4], [1, 1, 2], matB);

    const built = batch.build();
    expect(built.children.length).toBe(2);

    const meshA = built.children[0] as THREE.InstancedMesh;
    const meshB = built.children[1] as THREE.InstancedMesh;
    const meshADisposes = countDisposes(meshA);
    const meshBDisposes = countDisposes(meshB);
    const geoDisposes = countDisposes(meshA.geometry);
    const clonedMatADisposes = countDisposes(meshA.material as THREE.Material);
    const clonedMatBDisposes = countDisposes(meshB.material as THREE.Material);

    batch.dispose();
    batch.dispose();

    expect(meshADisposes()).toBe(1);
    expect(meshBDisposes()).toBe(1);
    expect(geoDisposes()).toBe(1);
    expect(clonedMatADisposes()).toBe(1);
    expect(clonedMatBDisposes()).toBe(1);
    expect(callerMatADisposes()).toBe(0);
    expect(callerMatBDisposes()).toBe(0);

    const afterClear = batch.build();
    expect(afterClear.children.length).toBe(0);
    batch.dispose();

    matA.dispose();
    matB.dispose();
  });
});
