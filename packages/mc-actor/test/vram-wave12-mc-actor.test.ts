import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import { loadClip, loadSource, releaseSources } from "../src/clips";
import { makePlayer } from "../src/player";
import { wearToonFace } from "../src/toon-face";

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

function makeStubTemplate(opts: { omitBone?: string } = {}) {
  const template = new THREE.Group();
  const bone = (name: string, x: number, y: number, z: number) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    return b;
  };
  const root = bone("center", 0, 0.75, 0);
  const body = bone("Body", 0, 0, 0);
  const chest = bone("Chest", 0, 0.35, 0);
  const head = bone("Head", 0, 0.35, 0);
  const uaL = bone("ArmLeftUpper", 0.3, 0.3, 0);
  const laL = bone("ArmLeftLower", 0, -0.35, 0);
  const uaR = bone("ArmRightUpper", -0.3, 0.3, 0);
  const laR = bone("ArmRightLower", 0, -0.35, 0);
  const ulL = bone("LegLeftUpper", 0.12, -0.05, 0);
  const llL = bone("LegLeftLower", 0, -0.35, 0);
  const ulR = bone("LegRightUpper", -0.12, -0.05, 0);
  const llR = bone("LegRightLower", 0, -0.35, 0);
  template.add(root);
  root.add(body, ulL, ulR);
  body.add(chest);
  chest.add(head, uaL, uaR);
  uaL.add(laL);
  uaR.add(laR);
  ulL.add(llL);
  ulR.add(llR);
  if (opts.omitBone) {
    template.getObjectByName(opts.omitBone)?.removeFromParent();
  }

  const allBones = [root, body, chest, head, uaL, laL, uaR, laR, ulL, llL, ulR, llR];
  const geo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  const pos = geo.attributes.position!;
  const skinIndex = new Uint16Array(pos.count * 4);
  const skinWeight = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    skinIndex[i * 4] = i % allBones.length;
    skinWeight[i * 4] = 1;
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  mesh.name = "BodyMesh";
  mesh.bind(new THREE.Skeleton(allBones));
  template.add(mesh);
  return { template, geo };
}

function makeStubCanvas(w = 64, h = 64) {
  const data = new Uint8ClampedArray(w * h * 4);
  return {
    width: w,
    height: h,
    getContext: () => ({
      canvas: { width: w, height: h },
      fillStyle: "#000000",
      strokeStyle: "#000000",
      lineWidth: 1,
      lineCap: "round",
      lineJoin: "round",
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
      save() {},
      restore() {},
      setTransform() {},
      scale() {},
      translate() {},
      rotate() {},
      clearRect() {},
      fillRect() {},
      strokeRect() {},
      roundRect() {},
      drawImage() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      bezierCurveTo() {},
      arc() {},
      ellipse() {},
      fill() {},
      stroke() {},
      clip() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      getImageData: (_x: number, _y: number, rw: number, rh: number) => ({
        data: data.subarray(0, rw * rh * 4),
        width: rw,
      }),
      putImageData() {},
    }),
  };
}

function makeUal2SceneWithMesh() {
  const scene = new THREE.Group();
  const boneNames = [
    "pelvis",
    "spine_02",
    "neck_01",
    "Head",
    "upperarm_l",
    "lowerarm_l",
    "hand_l",
    "upperarm_r",
    "lowerarm_r",
    "hand_r",
    "thigh_l",
    "calf_l",
    "foot_l",
    "ball_l",
    "thigh_r",
    "calf_r",
    "foot_r",
    "ball_r",
  ];
  const bones: THREE.Bone[] = [];
  let prev: THREE.Object3D = scene;
  for (let i = 0; i < boneNames.length; i++) {
    const b = new THREE.Bone();
    b.name = boneNames[i]!;
    b.position.set(0, 0.1, 0);
    prev.add(b);
    bones.push(b);
    prev = b;
  }
  const closed = { count: 0 };
  const tex = new THREE.Texture({
    width: 8,
    height: 8,
    close: () => {
      closed.count++;
    },
  } as unknown as ImageBitmap);
  const mat = new THREE.MeshStandardMaterial({ name: "MannequinMat", map: tex });
  const geo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  const skel = new THREE.Skeleton(bones);
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.name = "MannequinMesh";
  mesh.bind(skel);
  scene.add(mesh);

  const clip = new THREE.AnimationClip("TestWalk", 0.5, [
    new THREE.QuaternionKeyframeTrack("pelvis.quaternion", [0, 0.5], [0, 0, 0, 1, 0, 0, 0, 1]),
  ]);
  return { scene, clip, geo, mat, tex, skel, closed };
}

const prevDoc = (globalThis as { document?: unknown }).document;
const prevFetch = globalThis.fetch;

afterEach(() => {
  (globalThis as { document?: unknown }).document = prevDoc;
  globalThis.fetch = prevFetch;
  mock.restore();
});

describe("Wave-12 mc-actor VRAM fixes", () => {
  test("Finding 4a: makePlayer rolls back liveMap, inner/outer materials, skeletons, and rigGeometryRefs on failure", async () => {
    (globalThis as { document?: unknown }).document = {
      createElement: () => makeStubCanvas(64, 64),
    };

    const origMatDispose = THREE.Material.prototype.dispose;
    const origTexDispose = THREE.Texture.prototype.dispose;
    const origSkelDispose = THREE.Skeleton.prototype.dispose;

    const matDisposed: THREE.Material[] = [];
    const texDisposed: THREE.Texture[] = [];
    const skelDisposed: THREE.Skeleton[] = [];
    const matSpy = spyOn(THREE.Material.prototype, "dispose").mockImplementation(function (
      this: THREE.Material,
    ) {
      matDisposed.push(this);
      return origMatDispose.call(this);
    });
    const texSpy = spyOn(THREE.Texture.prototype, "dispose").mockImplementation(function (
      this: THREE.Texture,
    ) {
      texDisposed.push(this);
      return origTexDispose.call(this);
    });
    const skelSpy = spyOn(THREE.Skeleton.prototype, "dispose").mockImplementation(function (
      this: THREE.Skeleton,
    ) {
      skelDisposed.push(this);
      return origSkelDispose.call(this);
    });

    const broken = makeStubTemplate({ omitBone: "LegRightLower" });
    const brokenGeoState = trackDispose(broken.geo);
    await expect(makePlayer(broken.template, makeStubCanvas(64, 64))).rejects.toThrow(/has no bone/);
    expect(matDisposed.length).toBeGreaterThanOrEqual(2);
    expect(texDisposed.length).toBeGreaterThanOrEqual(1);
    expect(skelDisposed.length).toBeGreaterThanOrEqual(1);
    expect(brokenGeoState.count).toBe(0);
    broken.geo.dispose();

    matDisposed.length = 0;
    texDisposed.length = 0;
    skelDisposed.length = 0;

    const shared = makeStubTemplate();
    const sharedGeoState = trackDispose(shared.geo);
    const peer = await makePlayer(shared.template, makeStubCanvas(64, 64), { face: "skin" });

    const origCenter = THREE.Box3.prototype.getCenter;
    let throwOnce = true;
    const boxSpy = spyOn(THREE.Box3.prototype, "getCenter").mockImplementation(function (
      this: THREE.Box3,
      target: THREE.Vector3,
    ) {
      if (throwOnce) {
        throwOnce = false;
        throw new Error("faceFrame failure");
      }
      return origCenter.call(this, target);
    });

    await expect(makePlayer(shared.template, makeStubCanvas(64, 64), { face: "skin" })).rejects.toThrow(
      /faceFrame failure/,
    );
    boxSpy.mockRestore();
    expect(matDisposed.length).toBeGreaterThanOrEqual(2);
    expect(texDisposed.length).toBeGreaterThanOrEqual(1);
    expect(skelDisposed.length).toBeGreaterThanOrEqual(1);
    expect(sharedGeoState.count).toBe(0);

    peer.dispose();
    expect(sharedGeoState.count).toBe(1);

    matSpy.mockRestore();
    texSpy.mockRestore();
    skelSpy.mockRestore();
  });

  test("Finding 4b: wearToonFace rolls back haloTexture, haloMaterial, texture, material, and PlaneGeometry on failure", async () => {
    (globalThis as { document?: unknown }).document = {
      createElement: () => makeStubCanvas(64, 64),
    };
    const { template } = makeStubTemplate();
    const player = await makePlayer(template, makeStubCanvas(64, 64), { face: "skin" });

    const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
    const origMatDispose = THREE.Material.prototype.dispose;
    const origTexDispose = THREE.Texture.prototype.dispose;
    const geoDisposed: THREE.BufferGeometry[] = [];
    const matDisposed: THREE.Material[] = [];
    const texDisposed: THREE.Texture[] = [];
    const geoSpy = spyOn(THREE.BufferGeometry.prototype, "dispose").mockImplementation(function (
      this: THREE.BufferGeometry,
    ) {
      geoDisposed.push(this);
      return origGeoDispose.call(this);
    });
    const matSpy = spyOn(THREE.Material.prototype, "dispose").mockImplementation(function (
      this: THREE.Material,
    ) {
      matDisposed.push(this);
      return origMatDispose.call(this);
    });
    const texSpy = spyOn(THREE.Texture.prototype, "dispose").mockImplementation(function (
      this: THREE.Texture,
    ) {
      texDisposed.push(this);
      return origTexDispose.call(this);
    });

    let overlayClears = 0;
    const badPlayer = {
      ...player,
      paintSkinOverlay(fn: unknown) {
        if (fn === null) overlayClears++;
      },
      faceFrame: {
        ...player.faceFrame,
        onVisible() {
          throw new Error("onVisible boom");
        },
      },
    } as unknown as Parameters<typeof wearToonFace>[0];

    expect(() => wearToonFace(badPlayer, { face: { extras: { anger: 1 } } })).toThrow(/onVisible boom/);
    expect(geoDisposed.some((g) => g instanceof THREE.PlaneGeometry)).toBe(true);
    expect(matDisposed.some((m) => m instanceof THREE.MeshStandardMaterial)).toBe(true);
    expect(matDisposed.some((m) => m instanceof THREE.SpriteMaterial)).toBe(true);
    expect(texDisposed.length).toBeGreaterThanOrEqual(2);
    expect(overlayClears).toBe(1);
    expect(player.bones.head.getObjectByName("toonFace")).toBeUndefined();
    expect(player.bones.head.getObjectByName("toonMarks")).toBeUndefined();

    geoSpy.mockRestore();
    matSpy.mockRestore();
    texSpy.mockRestore();
    player.dispose();
  });

  test("Finding 5: mc-actor clips strips default glTF meshes, preserves uncached keepMeshes scenes, and uncaches mixer in finally", async () => {
    releaseSources();
    (globalThis as { document?: unknown }).document = {
      createElement: () => makeStubCanvas(64, 64),
    };
    const mockCached = makeUal2SceneWithMesh();
    const mockKeep1 = makeUal2SceneWithMesh();
    const mockKeep2 = makeUal2SceneWithMesh();
    const geoState = trackDispose(mockCached.geo);
    const matState = trackDispose(mockCached.mat);
    const texState = trackDispose(mockCached.tex);
    const skelDisposeSpy = spyOn(mockCached.skel, "dispose");

    globalThis.fetch = (async () =>
      new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 })) as unknown as typeof fetch;

    const queue = [mockCached, mockKeep1, mockKeep2];
    const parseSpy = spyOn(GLTFLoader.prototype, "parseAsync").mockImplementation(async () => {
      const next = queue.shift() ?? makeUal2SceneWithMesh();
      return {
        scene: next.scene,
        animations: [next.clip],
      } as unknown as Awaited<ReturnType<GLTFLoader["parseAsync"]>>;
    });

    const src = await loadSource("ual2/TestWalk");
    expect(geoState.count).toBe(1);
    expect(matState.count).toBe(1);
    expect(texState.count).toBe(1);
    expect(mockCached.closed.count).toBe(1);
    expect(skelDisposeSpy.mock.calls.length).toBe(1);
    let meshCount = 0;
    src.root.traverse((o: THREE.Object3D) => {
      if ((o as THREE.Mesh).isMesh) meshCount++;
    });
    expect(meshCount).toBe(0);
    expect(src.root.getObjectByName("pelvis")).toBeDefined();

    const keep1GeoState = trackDispose(mockKeep1.geo);
    const keep1MatState = trackDispose(mockKeep1.mat);
    const keep1TexState = trackDispose(mockKeep1.tex);
    const keep2GeoState = trackDispose(mockKeep2.geo);

    const kept1 = await loadSource("ual2/TestWalk", { keepMeshes: true });
    let kept1Meshes = 0;
    kept1.root.traverse((o: THREE.Object3D) => {
      if ((o as THREE.Mesh).isMesh) kept1Meshes++;
    });
    expect(kept1Meshes).toBe(1);
    expect([keep1GeoState.count, keep1MatState.count, keep1TexState.count, mockKeep1.closed.count]).toEqual([
      0, 0, 0, 0,
    ]);

    const kept2 = await loadSource("ual2/TestWalk", { keepMeshes: true });
    expect(kept2.root).not.toBe(kept1.root);
    expect(mockKeep2.geo).not.toBe(mockKeep1.geo);

    mockKeep1.geo.dispose();
    mockKeep1.mat.dispose();
    mockKeep1.tex.dispose();
    mockKeep1.skel.dispose();
    expect(keep1GeoState.count).toBe(1);
    expect(keep2GeoState.count).toBe(0);

    const cachedAgain = await loadSource("ual2/TestWalk");
    let cachedAgainMeshes = 0;
    cachedAgain.root.traverse((o: THREE.Object3D) => {
      if ((o as THREE.Mesh).isMesh) cachedAgainMeshes++;
    });
    expect(cachedAgainMeshes).toBe(0);
    expect(parseSpy.mock.calls.length).toBe(3);

    mockKeep2.geo.dispose();
    mockKeep2.mat.dispose();
    mockKeep2.tex.dispose();
    mockKeep2.skel.dispose();

    const { template } = makeStubTemplate();
    const player = await makePlayer(template, makeStubCanvas(64, 64), { face: "skin" });

    const uncacheRoots: THREE.Object3D[] = [];
    const origUncache = THREE.AnimationMixer.prototype.uncacheRoot;
    const uncacheSpy = spyOn(THREE.AnimationMixer.prototype, "uncacheRoot").mockImplementation(
      function (this: THREE.AnimationMixer, r: THREE.Object3D) {
        uncacheRoots.push(r);
        return origUncache.call(this, r);
      },
    );
    const stopSpy = spyOn(THREE.AnimationMixer.prototype, "stopAllAction");
    const setTimeSpy = spyOn(THREE.AnimationMixer.prototype, "setTime").mockImplementation(() => {
      throw new Error("bakeClip setTime boom");
    });

    await expect(loadClip("ual2/TestWalk", player, 30)).rejects.toThrow(/bakeClip setTime boom/);
    expect(stopSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(uncacheRoots.length).toBeGreaterThanOrEqual(1);

    setTimeSpy.mockRestore();
    stopSpy.mockRestore();
    uncacheSpy.mockRestore();
    parseSpy.mockRestore();
    skelDisposeSpy.mockRestore();
    player.dispose();
    releaseSources();
  });
});
