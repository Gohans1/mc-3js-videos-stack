import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { buildCrowd } from "../src/crowd";
import { scatterFurCoat } from "../src/fur";
import { groomHair } from "../src/hair";
import { castPerson, motionLibrary, type Performer, releaseMotionLibraries } from "../src/perform";
import { dedupActorSkeletons, disposePersonClone, markSharedGeometry, motionFor } from "../src/person";
import { capturePortrait, takePortraits } from "../src/portraits";
import { createAnimalEyeball } from "../src/quadruped";
import type { AtlasCanvasLike } from "../src/skin";
import {
  drapeLap,
  dropHems,
  fatten,
  fitCollar,
  roundOffGeometry,
  subdividePhong,
  swapHead,
  taperLegs,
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
    active[0] = 0.02;
    active[1] = 0.03;
    targets.push(new THREE.BufferAttribute(active, 3));
  }
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = targets;
  return geo;
}

function makeMockCanvas(w: number, h: number): AtlasCanvasLike {
  const pixels = new Uint8ClampedArray(w * h * 4).fill(200);
  return {
    width: w,
    height: h,
    getContext: () => ({
      drawImage: () => {},
      getImageData: () => ({ data: pixels }),
      putImageData: () => {},
    }),
  };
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
  for (const [side, dir] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const sh = makeBone(`mixamorig${side}Shoulder`, [0.06 * dir, 0.08, 0], spine2);
    const arm = makeBone(`mixamorig${side}Arm`, [0.14 * dir, 0, 0], sh);
    const fore = makeBone(`mixamorig${side}ForeArm`, [0.24 * dir, 0, 0], arm);
    const hand = makeBone(`mixamorig${side}Hand`, [0.22 * dir, 0, 0], fore);
    for (const finger of ["Thumb", "Index", "Middle", "Ring", "Pinky"] as const) {
      const f1 = makeBone(`mixamorig${side}Hand${finger}1`, [0.04 * dir, 0, 0], hand);
      const f2 = makeBone(`mixamorig${side}Hand${finger}2`, [0.03 * dir, 0, 0], f1);
      makeBone(`mixamorig${side}Hand${finger}3`, [0.02 * dir, 0, 0], f2);
    }
    const up = makeBone(`mixamorig${side}UpLeg`, [0.1 * dir, -0.05, 0], hips);
    const leg = makeBone(`mixamorig${side}Leg`, [0, -0.45, 0], up);
    const foot = makeBone(`mixamorig${side}Foot`, [0, -0.45, 0], leg);
    makeBone(`mixamorig${side}ToeBase`, [0, -0.03, 0.12], foot);
  }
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

describe("VRAM sharing, skeletons, crowds, portraits, fur, and shaders", () => {
  test("dedupActorSkeletons merges identical skeletons, groomHair caches geometry & strips zero morphs, wardrobe strips zero morphs before subdivide/neckSleeve", () => {
    const actor = buildHumanoidWithMorphs();
    expect(actor.bodyMesh.skeleton).not.toBe(actor.headMesh.skeleton);
    actor.headMesh.skeleton.computeBoneTexture();
    let skelBDisposed = false;
    actor.headMesh.skeleton.boneTexture!.addEventListener("dispose", () => {
      skelBDisposed = true;
    });
    expect(dedupActorSkeletons(actor.root)).toBe(2);
    expect(actor.headMesh.skeleton).toBe(actor.bodyMesh.skeleton);
    expect(actor.hairMesh.skeleton).toBe(actor.bodyMesh.skeleton);
    expect(skelBDisposed).toBe(true);

    const sharedHairGeo = makeMorphGeo(false, 3);
    markSharedGeometry(sharedHairGeo);
    const hA = new THREE.Mesh(sharedHairGeo, new THREE.MeshStandardMaterial({ name: "m01_opacity" }));
    hA.morphTargetDictionary = { z0: 0, z1: 1, z2: 2 };
    hA.morphTargetInfluences = [0, 0, 0];
    const hB = new THREE.Mesh(sharedHairGeo, new THREE.MeshStandardMaterial({ name: "m01_opacity" }));
    hB.morphTargetDictionary = { z0: 0, z1: 1, z2: 2 };
    hB.morphTargetInfluences = [0, 0, 0];
    groomHair(hA);
    groomHair(hB);
    expect(hA.geometry).toBe(hB.geometry);
    expect(hA.geometry.morphAttributes.position).toBeUndefined();

    const subActor = buildHumanoidWithMorphs();
    subdividePhong(subActor.root, 1);
    expect(subActor.bodyMesh.geometry.morphAttributes.position).toBeUndefined();

    const roundActor = buildHumanoidWithMorphs();
    roundOffGeometry(roundActor.bodyMesh);
    expect(roundActor.bodyMesh.geometry.morphAttributes.position).toBeUndefined();

    const deformActor = buildHumanoidWithMorphs();
    fatten(deformActor.root, 0.5);
    expect(deformActor.bodyMesh.geometry.morphAttributes.position).toBeUndefined();
    const taperActor = buildHumanoidWithMorphs();
    taperLegs(taperActor.root);
    expect(taperActor.bodyMesh.geometry.morphAttributes.position).toBeUndefined();
    const hemActor = buildHumanoidWithMorphs();
    dropHems(hemActor.root, 0.2);
    expect(hemActor.bodyMesh.geometry.morphAttributes.position).toBeUndefined();
    const lapActor = buildHumanoidWithMorphs();
    drapeLap(lapActor.root);
    expect(lapActor.bodyMesh.geometry.morphAttributes.position).toBeUndefined();

    const neckBodyRig = buildHumanoidWithMorphs();
    const neckDonorRig = buildHumanoidWithMorphs();
    const nhPos = neckBodyRig.headMesh.geometry.getAttribute("position");
    const nhIdx = neckBodyRig.headMesh.geometry.index!;
    const a0 = nhIdx.getX(0);
    const b0 = nhIdx.getX(1);
    const c0 = nhIdx.getX(2);
    nhPos.setXYZ(a0, 0, 1.3, 0.05);
    nhPos.setXYZ(b0, 0.05, 1.3, 0.05);
    nhPos.setXYZ(c0, 0, 1.35, 0.05);
    const nhUv = neckBodyRig.headMesh.geometry.getAttribute("uv");
    nhUv.setXY(a0, 0.2, 0.2);
    nhUv.setXY(b0, 0.25, 0.2);
    nhUv.setXY(c0, 0.2, 0.25);
    swapHead(neckBodyRig.root, neckDonorRig.root, { keepNeck: true });
    const neckSleeve = neckBodyRig.root.getObjectByName("Neck") as THREE.SkinnedMesh;
    expect(neckSleeve).toBeDefined();
    expect(neckSleeve.geometry.morphAttributes.position).toBeUndefined();
    expect(neckSleeve.geometry.getAttribute("position").count).toBeLessThan(nhPos.count);

    const bodyRig = buildHumanoidWithMorphs();
    const donorRig = buildHumanoidWithMorphs();
    const oldHeadSkel = bodyRig.headMesh.skeleton;
    oldHeadSkel.computeBoneTexture();
    let oldSkelDisposed = false;
    oldHeadSkel.boneTexture!.addEventListener("dispose", () => {
      oldSkelDisposed = true;
    });
    const swapped = swapHead(bodyRig.root, donorRig.root, { keepNeck: false });
    expect(oldSkelDisposed).toBe(true);
    expect(swapped[0]!.skeleton).toBe(bodyRig.bodyMesh.skeleton);

    const c1 = fitCollar(bodyRig.root);
    const c2 = fitCollar(donorRig.root);
    const m1 = (c1.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const m2 = (c2.children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(m1.bumpMap).not.toBeNull();
    expect(m1.bumpMap).toBe(m2.bumpMap);
  });

  test("buildCrowd casts once per gait, strips morphs, and shares geometry/material across paces", async () => {
    let castCalls = 0;
    const walkClip = new THREE.AnimationClip("walk", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 1, 0, 0, 1, 1.2]),
      new THREE.QuaternionKeyframeTrack("mixamorigHips.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]);
    const crowd = await buildCrowd(
      {
        gaits: [{ file: "walker.glb", act: "walk", stride: 1.2 }],
        paces: [0.9, 1.0, 1.1],
        lasts: 2,
        areas: [{ tries: 200, x0: -3, x1: 3, z0: -3, z1: 3, headings: [0] }],
        maxWalkers: 3,
      },
      async () => {
        castCalls++;
        return buildHumanoidWithMorphs().root as Performer;
      },
      { walk: { motion: walkClip } },
    );
    expect(castCalls).toBe(1);
    expect(crowd.copies.children.length).toBe(3);

    const meshSets = crowd.copies.children.map((copy) => {
      const list: THREE.SkinnedMesh[] = [];
      copy.traverse((o) => {
        if (o instanceof THREE.SkinnedMesh) list.push(o);
      });
      return list;
    });
    for (const set of meshSets) {
      for (const m of set) {
        expect(m.geometry.morphAttributes.position).toBeUndefined();
      }
    }
    expect(meshSets[1]![0]!.geometry).toBe(meshSets[0]![0]!.geometry);
    expect(meshSets[1]![0]!.material).toBe(meshSets[0]![0]!.material);
    crowd.dispose();
  });

  test("capturePortrait resolves MSAA into lightweight target, disposes on error, and takePortraits uses HalfFloatType", () => {
    const actor = buildHumanoidWithMorphs().root;
    const targetsCreated: THREE.WebGLRenderTarget[] = [];
    const disposedTargets: THREE.WebGLRenderTarget[] = [];
    let activeRT: THREE.WebGLRenderTarget | null = null;
    let copyCalled = false;
    let failRender = false;

    const fakeRenderer = {
      shadowMap: { enabled: true },
      getRenderTarget: () => activeRT,
      setRenderTarget: (rt: THREE.WebGLRenderTarget | null) => {
        activeRT = rt;
        if (rt && !targetsCreated.includes(rt)) {
          targetsCreated.push(rt);
          rt.addEventListener("dispose", () => disposedTargets.push(rt));
        }
      },
      initRenderTarget: (rt: THREE.WebGLRenderTarget) => {
        if (!targetsCreated.includes(rt)) {
          targetsCreated.push(rt);
          rt.addEventListener("dispose", () => disposedTargets.push(rt));
        }
      },
      copyTextureToTexture: () => {
        copyCalled = true;
      },
      clear: () => {},
      render: () => {
        if (failRender) throw new Error("boom");
      },
      readRenderTargetPixels: (
        rt: THREE.WebGLRenderTarget,
        _x: number,
        _y: number,
        w: number,
        h: number,
        buf: Uint16Array,
      ) => {
        expect(rt.texture.type).toBe(THREE.HalfFloatType);
        expect(buf).toBeInstanceOf(Uint16Array);
        const half = THREE.DataUtils.toHalfFloat(0.5);
        for (let i = 0; i < w * h * 4; i += 4) {
          buf[i] = half;
          buf[i + 1] = half;
          buf[i + 2] = half;
          buf[i + 3] = THREE.DataUtils.toHalfFloat(1);
        }
      },
    } as unknown as THREE.WebGLRenderer;

    const shot = capturePortrait(fakeRenderer, actor, { width: 64, height: 64, samples: 4 });
    expect(copyCalled).toBe(true);
    expect(shot.renderTarget.samples).toBe(0);
    expect(shot.renderTarget.depthBuffer).toBe(false);
    expect(shot.renderTarget.stencilBuffer).toBe(false);
    const msaaTarget = targetsCreated.find((rt) => rt.samples === 4);
    expect(msaaTarget).toBeDefined();
    expect(disposedTargets).toContain(msaaTarget!);
    shot.dispose();

    const portraits = takePortraits(
      fakeRenderer,
      { hero: actor },
      { size: 16, samples: 4, useRoomEnvironment: false, createCanvas: (w, h) => makeMockCanvas(w, h) },
    );
    expect(portraits.hero).toBeDefined();

    failRender = true;
    const beforeDisposed = disposedTargets.length;
    expect(() => capturePortrait(fakeRenderer, actor, { width: 32, height: 32, samples: 4 })).toThrow("boom");
    expect(disposedTargets.length).toBeGreaterThan(beforeDisposed);
  });

  test("loadMotions strips meshes keeping bones, motionFor memoizes clips, releaseMotionLibraries clears cache, and disposePersonClone frees clone skeletons", async () => {
    const tri = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
    const gltf = {
      asset: { version: "2.0" },
      scene: 0,
      scenes: [{ nodes: [0, 1] }],
      nodes: [{ name: "mixamorigHips" }, { name: "HeavyMannequin", mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
      bufferViews: [{ buffer: 0, byteLength: tri.length }],
      buffers: [{ byteLength: tri.length, uri: `data:application/octet-stream;base64,${tri.toString("base64")}` }],
    };
    let hits = 0;
    const server = Bun.serve({
      port: 0,
      fetch() {
        hits++;
        return Response.json(gltf);
      },
    });
    const hadPE = "ProgressEvent" in globalThis;
    if (!hadPE) Reflect.set(globalThis, "ProgressEvent", class extends Event {});
    try {
      const url = `${server.url}motion.glb`;
      const lib = await motionLibrary(url);
      let meshCount = 0;
      lib.source.traverse((o) => {
        if (o instanceof THREE.Mesh) meshCount++;
      });
      expect(meshCount).toBe(0);
      expect(lib.source.getObjectByName("mixamorigHips")).toBeDefined();

      releaseMotionLibraries();
      await motionLibrary(url);
      expect(hits).toBe(2);

      const castHitsBefore = hits;
      const pUrl = `${server.url}person.glb`;
      const a = await castPerson(pUrl, { hair: undefined, leanFace: true });
      const b = await castPerson(pUrl, { leanFace: true, hair: undefined });
      const c = await castPerson(pUrl, { mannequin: true });
      expect(hits - castHitsBefore).toBe(1);
      expect(a).not.toBe(b);
      expect(c).toBeDefined();

      const cloneActor = buildHumanoidWithMorphs();
      cloneActor.bodyMesh.skeleton.computeBoneTexture();
      let skelDisposed = false;
      cloneActor.bodyMesh.skeleton.boneTexture!.addEventListener("dispose", () => {
        skelDisposed = true;
      });
      disposePersonClone(cloneActor.root);
      expect(skelDisposed).toBe(true);

      const srcRig = buildHumanoidWithMorphs();
      const dstRig = buildHumanoidWithMorphs();
      const srcClip = new THREE.AnimationClip("nod", 0.5, [
        new THREE.QuaternionKeyframeTrack(
          "mixamorigHead.quaternion",
          [0, 0.5],
          [0, 0, 0, 1, 0.1, 0, 0, Math.sqrt(1 - 0.01)],
        ),
      ]);
      const retA = motionFor(dstRig.root, srcClip, srcRig.root, "mixamo", 10);
      const retB = motionFor(dstRig.root, srcClip, srcRig.root, "mixamo", 10);
      expect(retA).not.toBe(retB);
      expect(Array.from(retA.tracks[0]!.values)).toEqual(Array.from(retB.tracks[0]!.values));
      retA.tracks[0]!.values[0] = 999;
      const retC = motionFor(dstRig.root, srcClip, srcRig.root, "mixamo", 10);
      expect(retC.tracks[0]!.values[0]).not.toBe(999);
    } finally {
      releaseMotionLibraries();
      if (!hadPE) Reflect.deleteProperty(globalThis, "ProgressEvent");
      server.stop(true);
    }
  });

  test("quadruped iris texture is cached by (irisHex, pupil) and fur trims sparse buffers to groom.length", () => {
    const eyeL = createAnimalEyeball(0.02, "#c98f2a", { pupil: 0.42, createCanvas: () => null });
    const eyeR = createAnimalEyeball(0.02, "#c98f2a", { pupil: 0.42, createCanvas: () => null });
    const eyeBlue = createAnimalEyeball(0.02, "#3a78c9", { pupil: 0.42, createCanvas: () => null });
    expect((eyeL.material as THREE.MeshPhysicalMaterial).map).toBe(
      (eyeR.material as THREE.MeshPhysicalMaterial).map,
    );
    expect((eyeL.material as THREE.MeshPhysicalMaterial).map).not.toBe(
      (eyeBlue.material as THREE.MeshPhysicalMaterial).map,
    );

    const rig = buildHumanoidWithMorphs();
    let calls = 0;
    const coat = scatterFurCoat(rig.bodyMesh, {
      name: "SparseTrimFur",
      count: 100,
      seed: 7,
      tries: 1,
      follows: true,
      into: rig.root,
      tuft(_skin, out) {
        if (calls++ % 5 !== 0) return false;
        out.length = 0.02;
        out.flow.set(0, -1, 0.2);
        out.width = 0.001;
        return true;
      },
    });
    const actual = coat.geometry.instanceCount;
    expect(actual).toBeGreaterThan(0);
    expect(actual).toBeLessThan(100);
    const aRoot = coat.geometry.getAttribute("aRoot") as THREE.InstancedBufferAttribute;
    const aMove = coat.geometry.getAttribute("aMove") as THREE.InstancedBufferAttribute;
    expect(aRoot.count).toBe(actual);
    expect(aMove.count).toBe(actual);
    coat.coat.dispose();
  });
});
