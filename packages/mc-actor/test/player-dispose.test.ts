import { afterEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { makePlayer } from "../src/player";

function trackDispose(res: THREE.EventDispatcher<{ dispose: unknown }>): { count: number } {
  const rec = { count: 0 };
  res.addEventListener("dispose", () => {
    rec.count += 1;
  });
  return rec;
}

function makeStubTemplate() {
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

  const geo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  const pos = geo.attributes.position!;
  const skinIndex = new Uint16Array(pos.count * 4);
  const skinWeight = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    skinIndex[i * 4] = 0;
    skinWeight[i * 4] = 1;
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
  mesh.name = "BodyMesh";
  mesh.add(head);
  mesh.bind(new THREE.Skeleton([head]));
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
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
      save() {},
      restore() {},
      clearRect() {},
      fillRect() {},
      drawImage() {},
      getImageData: (_x: number, _y: number, rw: number, rh: number) => ({
        data: data.subarray(0, rw * rh * 4),
        width: rw,
      }),
      putImageData() {},
    }),
  };
}

const prevDoc = (globalThis as { document?: unknown }).document;
afterEach(() => {
  (globalThis as { document?: unknown }).document = prevDoc;
});

describe("Wave-8 mc-actor player dispose", () => {
  test("makePlayer().dispose() is idempotent, frees skin/skeleton/materials/gameFace/geometries, and preserves held shared textures", async () => {
    (globalThis as { document?: unknown }).document = {
      createElement: () => makeStubCanvas(64, 64),
    };
    const { template, geo } = makeStubTemplate();
    const sharedHeldTex = new THREE.DataTexture(new Uint8Array([255, 0, 0, 255]), 1, 1);
    sharedHeldTex.userData = { shared: true, cached: true };
    const heldProp = new THREE.Mesh(
      new THREE.BoxGeometry(0.1, 0.1, 0.1),
      new THREE.MeshStandardMaterial({ map: sharedHeldTex }),
    );

    const player = await makePlayer(template, makeStubCanvas(64, 64), { face: "game" });
    const scene = new THREE.Scene();
    scene.add(player.g);
    player.holdProp("R", heldProp);

    const skinned = player.rig.getObjectByProperty("isSkinnedMesh", true) as THREE.SkinnedMesh;
    const skinMat = skinned.material as THREE.MeshStandardMaterial;
    const skinTex = skinMat.map!;
    const headFaceMeshes = player.bones.head.children.filter(
      (c): c is THREE.Mesh => c instanceof THREE.Mesh,
    );
    expect(headFaceMeshes.length).toBeGreaterThan(0);

    skinned.skeleton.computeBoneTexture();
    const skinTexDisposed = trackDispose(skinTex);
    const skinMatDisposed = trackDispose(skinMat);
    const skelDisposed = trackDispose(skinned.skeleton.boneTexture!);
    const rigGeoDisposed = trackDispose(geo);
    const faceGeoDisposed = trackDispose(headFaceMeshes[0]!.geometry);
    const faceMatDisposed = trackDispose(headFaceMeshes[0]!.material as THREE.Material);
    const heldTexDisposed = trackDispose(sharedHeldTex);

    player.dispose();
    player.dispose();

    expect(player.g.parent).toBeNull();
    expect(skinTexDisposed.count).toBe(1);
    expect(skinMatDisposed.count).toBe(1);
    expect(skelDisposed.count).toBe(1);
    expect(rigGeoDisposed.count).toBe(1);
    expect(faceGeoDisposed.count).toBe(1);
    expect(faceMatDisposed.count).toBe(1);
    expect(heldTexDisposed.count).toBe(0);

    heldProp.geometry.dispose();
    (heldProp.material as THREE.Material).dispose();
    sharedHeldTex.dispose();
  });
});
