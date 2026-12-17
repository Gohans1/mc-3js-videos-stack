import { describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import { castHerd } from "../src/kudu";
import { castLion, releaseLionTextures } from "../src/lion";
import { loadGltfAsset, releaseGltfAssets } from "../src/noise";
import {
  disposePersonClone,
  dressPerson,
  ensureFaceMorphs,
  markSharedCacheAssets,
} from "../src/person";
import { dropHems, taperLegs } from "../src/wardrobe";

function trackDispose(target: { addEventListener: (type: "dispose", fn: () => void) => void }) {
  const state = { count: 0 };
  target.addEventListener("dispose", () => { state.count++; });
  return state;
}

function makeBone(name: string, pos: [number, number, number], parent?: THREE.Object3D): THREE.Bone {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...pos);
  parent?.add(b);
  return b;
}

function makeSolidTex(r = 200, g = 150, b = 110, a = 255): THREE.DataTexture {
  const data = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
  }
  const tex = new THREE.DataTexture(data, 16, 16, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

function skinGeo(geo: THREE.BufferGeometry, boneIdx: number): THREE.BufferGeometry {
  const count = geo.getAttribute("position").count;
  const si = new Uint16Array(count * 4);
  const sw = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) { si[i * 4] = boneIdx; sw[i * 4] = 1; }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  return geo;
}

function collectBones(root: THREE.Object3D): THREE.Bone[] {
  const bones: THREE.Bone[] = [];
  root.traverse((o) => { if (o instanceof THREE.Bone) bones.push(o); });
  return bones;
}

function makeAnimalTemplate() {
  const root = new THREE.Group();
  const pelvis = makeBone("RigPelvis_02", [0, 1.1, 0], root);
  const neck = makeBone("RigNeck3_021", [0, 0.3, 0.6], pelvis);
  makeBone("RigLEar1_026", [0.1, 0.2, 0.1], neck);
  makeBone("RigREar1_028", [-0.1, 0.2, 0.1], neck);
  makeBone("RigTail1_035", [0, 0.05, -0.5], pelvis);
  root.updateMatrixWorld(true);
  const skel = new THREE.Skeleton(collectBones(root));
  skel.calculateInverses();
  const tex = makeSolidTex();
  const body = new THREE.SkinnedMesh(
    skinGeo(new THREE.BoxGeometry(0.4, 0.6, 1.0), 0).translate(0, 1.1, 0),
    new THREE.MeshPhysicalMaterial({ name: "Body", map: tex }),
  );
  body.bind(skel);
  root.add(body);
  const sprint = new THREE.AnimationClip("Sprint", 1, [
    new THREE.VectorKeyframeTrack("RigRoot.position", [0, 1], [0, 0, 0, 0, 0, 5.6]),
    new THREE.QuaternionKeyframeTrack("RigPelvis_02.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
  ]);
  return { scene: root, animations: [sprint], bodyGeo: body.geometry, tex };
}

function makeMockLion(includeHead = true): THREE.Group {
  const model = new THREE.Group();
  const pelvis = makeBone("pelvis_01", [0, 0.85, -0.45], model);
  const chest = makeBone("chest_02", [0, 0.08, 0.95], pelvis);
  const head = makeBone("head_05", [0, 0.04, 0.2], makeBone("neck_03", [0, 0.06, 0.18], makeBone("neck_02", [0, 0.08, 0.2], makeBone("neck_01", [0, 0.1, 0.25], chest))));
  makeBone("muzzle_snarl", [0, 0.02, 0.18], head);
  model.updateMatrixWorld(true);
  const skel = new THREE.Skeleton(collectBones(model));
  skel.calculateInverses();
  const mk = (name: string, w: number, h: number, d: number, off: [number, number, number]) => {
    const m = new THREE.SkinnedMesh(skinGeo(new THREE.BoxGeometry(w, h, d, 2, 2, 2), 0).translate(...off), new THREE.MeshPhysicalMaterial({ name }));
    m.bind(skel);
    return m;
  };
  if (includeHead) model.add(mk("male_lion_head", 0.3, 0.3, 0.4, [0, 1.1, 1.1]));
  model.add(mk("male_lion_body", 0.5, 0.6, 1.2, [0, 0.7, 0.1]));
  return model;
}

function makeBodyMorphRig() {
  const root = new THREE.Group();
  const hips = makeBone("mixamorigHips", [0, 0.95, 0], root);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.26, 0], hips);
  for (const [side, sx] of [["Left", 1], ["Right", -1]] as const) {
    const leg = makeBone(`mixamorig${side}Leg`, [0, -0.44, 0], makeBone(`mixamorig${side}UpLeg`, [0.1 * sx, -0.05, 0], hips));
    makeBone(`mixamorig${side}Foot`, [0, -0.42, 0], leg);
  }
  root.updateMatrixWorld(true);
  const bones = collectBones(root);
  const skel = new THREE.Skeleton(bones);
  skel.calculateInverses();
  const geo = skinGeo(new THREE.BoxGeometry(0.36, 1.3, 0.24, 4, 8, 4), bones.indexOf(spine1)).translate(0, 0.72, 0);
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = [new THREE.BufferAttribute(new Float32Array(geo.getAttribute("position").count * 3).fill(0.004), 3)];
  const body = new THREE.SkinnedMesh(geo, new THREE.MeshPhysicalMaterial({ name: "m01_body" }));
  body.name = "BodyMesh";
  body.morphTargetDictionary = { breath: 0 };
  body.morphTargetInfluences = [0];
  body.bind(skel);
  root.add(body);
  return { root, body };
}

async function flushMicrotasks() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

describe("Wave-8 R1 review fixes: in-flight eviction safety & hydrated morphFree cleanup", () => {
  test("mid-flight releaseGltfAssets during concurrent loadGltfAsset keeps live clones intact and disposes template on last clone dispose", async () => {
    const tpl = makeAnimalTemplate();
    const geoState = trackDispose(tpl.bodyGeo);
    const texState = trackDispose(tpl.tex);
    let resolveLoad!: (v: Awaited<ReturnType<GLTFLoader["loadAsync"]>>) => void;
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(
      () => new Promise((r) => { resolveLoad = r; }),
    );
    try {
      const url = "http://localhost/wave8-r1-inflight-load.glb";
      const p1 = loadGltfAsset(url, "A");
      const p2 = loadGltfAsset(url, "B");
      expect(releaseGltfAssets()).toBe(1);
      resolveLoad({ scene: tpl.scene, animations: tpl.animations } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);
      const [c1, c2] = await Promise.all([p1, p2]);
      await flushMicrotasks();
      expect([geoState.count, texState.count]).toEqual([0, 0]);
      disposePersonClone(c1);
      expect([geoState.count, texState.count]).toEqual([0, 0]);
      disposePersonClone(c2);
      expect([geoState.count, texState.count]).toEqual([1, 1]);
    } finally {
      releaseGltfAssets();
      loadSpy.mockRestore();
    }
  });

  test("warm-cache hit + sync releaseGltfAssets and post-resolve microtask eviction keep live clones intact until dispose", async () => {
    const warmTpl = makeAnimalTemplate();
    const warmGeoState = trackDispose(warmTpl.bodyGeo);
    const warmTexState = trackDispose(warmTpl.tex);
    const coldTpl = makeAnimalTemplate();
    const coldGeoState = trackDispose(coldTpl.bodyGeo);
    const coldTexState = trackDispose(coldTpl.tex);
    let resolveCold!: (v: Awaited<ReturnType<GLTFLoader["loadAsync"]>>) => void;
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation((url: string) => {
      if (url.endsWith("warm.glb")) {
        return Promise.resolve({
          scene: warmTpl.scene,
          animations: warmTpl.animations,
        } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);
      }
      return new Promise((r) => { resolveCold = r; });
    });
    try {
      const warmUrl = "http://localhost/wave8-r2-warm.glb";
      const seedClone = await loadGltfAsset(warmUrl, "Seed");
      disposePersonClone(seedClone);

      const pWarm1 = loadGltfAsset(warmUrl, "Warm1");
      const pWarm2 = loadGltfAsset(warmUrl, "Warm2");
      expect(releaseGltfAssets()).toBe(1);
      const [w1, w2] = await Promise.all([pWarm1, pWarm2]);
      await flushMicrotasks();
      expect([warmGeoState.count, warmTexState.count]).toEqual([0, 0]);
      disposePersonClone(w1);
      expect([warmGeoState.count, warmTexState.count]).toEqual([0, 0]);
      disposePersonClone(w2);
      expect([warmGeoState.count, warmTexState.count]).toEqual([1, 1]);

      const coldUrl = "http://localhost/wave8-r2-microtask.glb";
      const pCold = loadGltfAsset(coldUrl, "Cold");
      resolveCold({
        scene: coldTpl.scene,
        animations: coldTpl.animations,
      } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);
      queueMicrotask(() => { releaseGltfAssets(); });
      const cCold = await pCold;
      await flushMicrotasks();
      expect([coldGeoState.count, coldTexState.count]).toEqual([0, 0]);
      disposePersonClone(cCold);
      expect([coldGeoState.count, coldTexState.count]).toEqual([1, 1]);
    } finally {
      releaseGltfAssets();
      loadSpy.mockRestore();
    }
  });

  test("mid-flight releaseGltfAssets during castHerd preserves herd geometries/textures across finally and frees on last kudu dispose", async () => {
    const tpl = makeAnimalTemplate();
    const geoState = trackDispose(tpl.bodyGeo);
    const texState = trackDispose(tpl.tex);
    let resolveLoad!: (v: Awaited<ReturnType<GLTFLoader["loadAsync"]>>) => void;
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(
      () => new Promise((r) => { resolveLoad = r; }),
    );
    try {
      const url = "http://localhost/wave8-r1-inflight-herd.glb";
      const herdPromise = castHerd(2, [0], { modelUrl: url });
      expect(releaseGltfAssets()).toBe(1);
      resolveLoad({ scene: tpl.scene, animations: tpl.animations } as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);
      const herd = await herdPromise;
      await flushMicrotasks();
      expect([geoState.count, texState.count]).toEqual([0, 0]);
      herd[0]!.dispose();
      expect([geoState.count, texState.count]).toEqual([0, 0]);
      herd[1]!.dispose();
      expect([geoState.count, texState.count]).toEqual([1, 1]);
    } finally {
      releaseGltfAssets();
      loadSpy.mockRestore();
    }
  });

  test("mid-flight releaseLionTextures during concurrent castLion avoids UAF, disposes on last lion dispose, and disposes grow on early setup throw", async () => {
    const base = "http://localhost/wave8-r1-lion-inflight";
    let resolveHead!: (t: THREE.Texture) => void;
    const headTex = makeSolidTex(200, 150, 100);
    const bodyTex = makeSolidTex(190, 140, 90);
    const headState = trackDispose(headTex);
    const bodyState = trackDispose(bodyTex);
    const texSpy = spyOn(THREE.TextureLoader.prototype, "loadAsync").mockImplementation((url: string) => {
      if (url.endsWith("head.jpg")) return new Promise((r) => { resolveHead = r; });
      if (url.endsWith("body.jpg")) return Promise.resolve(bodyTex);
      return Promise.resolve(makeSolidTex(255, 255, 255));
    });
    try {
      const opts = { mane: 8, nape: 8, body: 8, face: 8, textureBase: base, loadModel: async () => makeMockLion(true) };
      const pA = castLion("LionA", opts);
      const pB = castLion("LionB", opts);
      await flushMicrotasks();
      expect(releaseLionTextures()).toBe(2);
      resolveHead(headTex);
      const [lionA, lionB] = await Promise.all([pA, pB]);
      await flushMicrotasks();
      expect([headState.count, bodyState.count]).toEqual([0, 0]);
      lionA.dispose();
      expect([headState.count, bodyState.count]).toEqual([0, 0]);
      lionB.dispose();
      expect([headState.count, bodyState.count]).toEqual([1, 1]);

      const errGrow = makeSolidTex(255, 255, 255);
      const errGrowState = trackDispose(errGrow);
      texSpy.mockImplementation((url: string) =>
        Promise.resolve(url.endsWith("head-fur.png") ? errGrow : makeSolidTex(180, 130, 80)),
      );
      await expect(
        castLion("BrokenLion", {
          mane: 8, nape: 8, body: 8, face: 8,
          textureBase: `${base}-broken`,
          loadModel: async () => makeMockLion(false),
        }),
      ).rejects.toThrow();
      expect(errGrowState.count).toBe(1);
    } finally {
      releaseLionTextures();
      texSpy.mockRestore();
    }
  });

  test("disposeSupersededGeometries disposes superseded unshared morphFree wrapper after ensureFaceMorphs hydration", () => {
    const { root, body } = makeBodyMorphRig();
    markSharedCacheAssets(root);
    dressPerson(root, { realism: false, leanFace: false });

    taperLegs(root);
    const morphFree1 = body.geometry;
    const morphFree1State = trackDispose(morphFree1);

    ensureFaceMorphs(root);
    const full1 = body.geometry;
    expect(full1).not.toBe(morphFree1);
    const full1State = trackDispose(full1);

    dropHems(root, 0.25);
    expect([full1State.count, morphFree1State.count]).toEqual([1, 1]);
    expect(body.geometry.getAttribute("position")).toBeDefined();
    disposePersonClone(root);
  });
});
