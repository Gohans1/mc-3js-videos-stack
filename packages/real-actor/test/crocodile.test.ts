import { afterEach, describe, expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

import {
  CROCODILE_NATIVE_TO_METRES as DROP_NATIVE_TO_METRES,
  CROCODILE_RIG_SEGMENTS as DROP_RIG_SEGMENTS,
  crocodileHookSpot as dropHookSpot,
} from "../../film-physics/src/crocodile-drop";
import {
  CROCODILE_ASSETS,
  CROCODILE_BELT_BONE,
  CROCODILE_BOUNDS,
  CROCODILE_CLIPS,
  CROCODILE_CRATER_BONES,
  CROCODILE_NATIVE_TO_METRES,
  CROCODILE_RIG_SEGMENTS,
  CROCODILE_TONES,
  loadCrocodile,
  releaseGltfAssets,
  WATER_UNDERWATER_LAYER,
} from "../src/crocodile";
import {
  createCrocodileFall,
  createCrocodileTravel,
  crocodileHookSpot,
  crocodileOnFeet,
  crocodileRecoveryOwn,
  type CrocodileFallTrack,
  dentReader,
  hermiteCurve,
  placeCrocodileCrater,
} from "../src/crocodile-fall";

function makeBone(name: string, pos: [number, number, number], parent?: THREE.Object3D): THREE.Bone {
  const bone = new THREE.Bone();
  bone.name = name;
  bone.position.set(...pos);
  parent?.add(bone);
  return bone;
}

function makeSolidTexture(r: number, g: number, b: number): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, 255, r, g, b, 255, r, g, b, 255, r, g, b, 255]);
  const tex = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.needsUpdate = true;
  return tex;
}

function buildTestCrocodileModel(opts: { omitEyelidTrack?: boolean } = {}): THREE.Group {
  const scene = new THREE.Group();
  const root = makeBone("Root", [0, 0, 0], scene);
  const sacrum = makeBone("Sacrum", [0, 0.1, -0.05], root);
  const d1 = makeBone("Dorsal_01", [0, 0.01, 0.05], sacrum);
  const d2 = makeBone("Dorsal_02", [0, 0.01, 0.05], d1);
  const d3 = makeBone("Dorsal_03", [0, 0.01, 0.05], d2);
  const c1 = makeBone("Cervical_01", [0, 0.01, 0.05], d3);
  const c2 = makeBone("Cervical_02", [0, 0.01, 0.05], c1);
  const skull = makeBone("Skull", [0, 0.01, 0.05], c2);
  makeBone("Mandible", [0, -0.02, 0.02], skull);
  makeBone("Eyelid_UpperL", [0.02, 0.02, 0.01], skull);
  makeBone("Eyelid_UpperR", [-0.02, 0.02, 0.01], skull);
  makeBone("Nictitating_MembraneL", [0.02, 0.01, 0.01], skull);
  makeBone("Nictitating_MembraneR", [-0.02, 0.01, 0.01], skull);
  makeBone("RibsL", [0.03, 0, 0], d2);
  makeBone("RibsR", [-0.03, 0, 0], d2);

  let tailParent: THREE.Object3D = sacrum;
  for (let i = 1; i <= 10; i++) {
    tailParent = makeBone(`Caudal_${String(i).padStart(2, "0")}`, [0, 0, -0.04], tailParent);
  }

  for (const side of ["L", "R"] as const) {
    const sx = side === "L" ? 0.05 : -0.05;
    const arm1 = makeBone(`Humerus${side}`, [sx, -0.02, 0], d3);
    const arm2 = makeBone(`Radius_Ulna${side}`, [0, -0.04, 0], arm1);
    makeBone(`Manus${side}`, [0, -0.03, 0.02], arm2);
    const leg1 = makeBone(`Femur${side}`, [sx, -0.02, 0], sacrum);
    const leg2 = makeBone(`Tibia_Fibula${side}`, [0, -0.04, 0], leg1);
    makeBone(`Pes${side}`, [0, -0.03, 0.02], leg2);
  }

  const bones: THREE.Bone[] = [];
  scene.traverse((o) => {
    if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone);
  });
  const skeleton = new THREE.Skeleton(bones);

  const geo = new THREE.BoxGeometry(0.1, 0.1, 0.2);
  const pos = geo.getAttribute("position");
  const si = new Uint16Array(pos.count * 4);
  const sw = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) sw[i * 4] = 1;
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));

  const bodyMat = new THREE.MeshStandardMaterial({
    name: "Nile_Crocodile_Body",
    map: makeSolidTexture(110, 120, 70),
  });
  const eyeMat = new THREE.MeshStandardMaterial({ name: "Nile_Crocodile_Eye" });
  const tongueMat = new THREE.MeshStandardMaterial({ name: "Nile_Crocodile_Tongue" });

  const bodyMesh = new THREE.SkinnedMesh(geo, bodyMat);
  bodyMesh.bind(skeleton);
  const eyeMesh = new THREE.SkinnedMesh(geo.clone(), eyeMat);
  eyeMesh.bind(skeleton);
  const tongueMesh = new THREE.SkinnedMesh(geo.clone(), tongueMat);
  tongueMesh.bind(skeleton);
  scene.add(bodyMesh, eyeMesh, tongueMesh);

  const openL = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0, 0)).toArray();
  const closedL = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0)).toArray();
  const sacrumQ = [0, 0, 0, 1];
  const makeTrack = (name: string, times: number[], values: number[]) =>
    new THREE.QuaternionKeyframeTrack(name, times, values);

  const walkTracks = [makeTrack("Nictitating_MembraneL.quaternion", [0, 1.3333], [...openL, ...openL])];
  if (!opts.omitEyelidTrack) {
    walkTracks.push(makeTrack("Nictitating_MembraneR.quaternion", [0, 1.3333], [...openL, ...openL]));
  }

  scene.animations = [
    new THREE.AnimationClip(CROCODILE_CLIPS.idle, 8, [
      makeTrack("Sacrum.quaternion", [0, 8], [...sacrumQ, ...sacrumQ]),
      makeTrack("Nictitating_MembraneL.quaternion", [0, 4, 8], [...openL, ...closedL, ...openL]),
      makeTrack("Nictitating_MembraneR.quaternion", [0, 4, 8], [...openL, ...closedL, ...openL]),
    ]),
    new THREE.AnimationClip(CROCODILE_CLIPS.walk, 1.3333, walkTracks),
    new THREE.AnimationClip(CROCODILE_CLIPS.swim, 1, [
      makeTrack("Sacrum.quaternion", [0, 1], [...sacrumQ, ...sacrumQ]),
    ]),
    new THREE.AnimationClip(CROCODILE_CLIPS.bask, 6, [
      makeTrack("Sacrum.quaternion", [0, 6], [...sacrumQ, ...sacrumQ]),
    ]),
    new THREE.AnimationClip(CROCODILE_CLIPS.lunge, 2, [
      makeTrack("Sacrum.quaternion", [0, 2], [...sacrumQ, ...sacrumQ]),
    ]),
    new THREE.AnimationClip(CROCODILE_CLIPS.thrash, 2, [
      makeTrack("Sacrum.quaternion", [0, 2], [...sacrumQ, ...sacrumQ]),
    ]),
  ];

  return scene;
}

function buildSyntheticTrack(): CrocodileFallTrack {
  const bodies: CrocodileFallTrack["bodies"] = {};
  const q0 = new THREE.Quaternion();
  const qTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0.5, -0.25, "YXZ"));
  for (const name of Object.keys(CROCODILE_RIG_SEGMENTS)) {
    const poses: number[] = [];
    for (let f = 0; f <= 3; f++) {
      const k = f / 3;
      const q = q0.clone().slerp(qTilt, k);
      poses.push(-3.5, 4 - k * 3, -9.4, q.x, q.y, q.z, q.w);
    }
    bodies[name] = { joint: [0, 0.4, -0.2], poses };
  }
  return {
    hz: 1,
    impact: 2,
    release: 0.95,
    end: 3,
    ground: 0.5,
    bodies,
    belts: {
      hz: 1,
      list: [
        {
          name: "front",
          off: 0.965,
          nodes: 2,
          frames: [0, 10, 0, 1, 10, 0, 0, 8, 0, 1, 8, 0],
        },
      ],
    },
    dent: {
      cell: 1,
      side: 3,
      x: -4.5,
      z: -10.4,
      depth: [0, 0, 0, 0, -0.2, 0, 0, 0, 0],
    },
  };
}

afterEach(() => {
  releaseGltfAssets();
});

describe("real-actor/crocodile", () => {
  test("matches crocodile-drop rig segments, scale factor, and hook trajectory across packages", () => {
    expect(CROCODILE_ASSETS[0].path).toBe("/models/nile-crocodile-4k.glb");
    expect(CROCODILE_BELT_BONE).toBe("Cervical_01");
    expect(CROCODILE_CRATER_BONES).toEqual(["ManusL", "ManusR", "PesL", "PesR"]);
    expect(CROCODILE_BOUNDS.feet).toEqual({ side: 0.62, front: 1.0, rear: -0.31 });
    expect(Object.keys(CROCODILE_TONES)).toEqual(["olive", "dusky", "pale", "young"]);
    expect(CROCODILE_NATIVE_TO_METRES).toBe(DROP_NATIVE_TO_METRES);
    expect(CROCODILE_RIG_SEGMENTS).toEqual(DROP_RIG_SEGMENTS);
    expect(crocodileHookSpot(0.5, 1, { height: 10, release: 0.95 }).toArray()).toEqual(
      dropHookSpot(0.5, 1, { height: 10, release: 0.95 }).toArray(),
    );
    expect(crocodileHookSpot(2.2, 1, { height: 10, release: 0.95 }).toArray()).toEqual(
      dropHookSpot(2.2, 1, { height: 10, release: 0.95 }).toArray(),
    );
  });

  test("loadCrocodile scales, toggles water layer, and drives procedural pose without accumulation", async () => {
    const croc = await loadCrocodile({
      name: "TestCroc",
      size: 0.9,
      tone: "dusky",
      waterLevel: 0.25,
      loadModel: async () => buildTestCrocodileModel(),
    });

    expect(croc.model.scale.x).toBeCloseTo(CROCODILE_NATIVE_TO_METRES * 0.9, 5);
    expect(croc.tones.uWaterLevel.value).toBeCloseTo(0.25, 5);
    expect(croc.tones.uWet.value).toBeCloseTo(CROCODILE_TONES.dusky.wet, 5);

    const bodyMesh = croc.root.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh;
    expect(bodyMesh.layers.isEnabled(WATER_UNDERWATER_LAYER)).toBe(true);
    croc.setInWater(false);
    expect(bodyMesh.layers.isEnabled(WATER_UNDERWATER_LAYER)).toBe(false);
    croc.setInWater(true);
    expect(bodyMesh.layers.isEnabled(WATER_UNDERWATER_LAYER)).toBe(true);

    croc.pose({
      x: 1,
      y: 2,
      z: 3,
      yaw: 0.5,
      idle: 0,
      gape: 0.8,
      breath: 1,
      sleep: 1,
      waterLevel: -0.1,
    });
    expect(croc.tones.uWaterLevel.value).toBeCloseTo(-0.1, 5);
    expect(croc.bone("RibsL").scale.x).toBeCloseTo(1.07, 5);
    const jawAfterFirst = croc.bone("Mandible").quaternion.clone();
    const lidAfterFirst = croc.bone("Eyelid_UpperL").quaternion.clone();

    croc.pose({
      x: 1,
      y: 2,
      z: 3,
      yaw: 0.5,
      idle: 0,
      gape: 0.8,
      breath: 1,
      sleep: 1,
    });
    expect(croc.bone("Mandible").quaternion.angleTo(jawAfterFirst)).toBeLessThan(1e-5);
    expect(croc.bone("Eyelid_UpperL").quaternion.angleTo(lidAfterFirst)).toBeLessThan(1e-5);

    croc.pose({ x: 0, y: 0, z: 0, yaw: 0, idle: 4, swim: 1 });
    const openLid = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, 0, 0));
    expect(croc.bone("Nictitating_MembraneL").quaternion.angleTo(openLid)).toBeLessThan(1e-5);
    croc.dispose();
  });

  test("croc-hide onBeforeCompile patches THREE.ShaderLib.standard cleanly", async () => {
    const croc = await loadCrocodile({
      loadModel: async () => buildTestCrocodileModel(),
    });
    const bodyMat = (
      croc.root
        .getObjectsByProperty("isSkinnedMesh", true)
        .find((m) => ((m as THREE.SkinnedMesh).material as THREE.Material).name === "Nile_Crocodile_Body") as THREE.SkinnedMesh
    ).material as THREE.MeshStandardMaterial;

    expect(bodyMat.customProgramCacheKey()).toContain("croc-hide");
    const shader = {
      uniforms: THREE.UniformsUtils.clone(THREE.ShaderLib.standard.uniforms),
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    bodyMat.onBeforeCompile(
      shader as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );

    expect(shader.vertexShader).toContain("vHideBind");
    expect(shader.fragmentShader).toContain("GREY_SCALES");
    expect(shader.fragmentShader).toContain("hideBump(-vViewPosition, normal, faceDirection)");
    expect(shader.uniforms.uBack).toBe(croc.tones.uBack);
    expect(shader.uniforms.uFlank).toBe(croc.tones.uFlank);
    expect(shader.uniforms.uWet).toBe(croc.tones.uWet);
    expect(shader.uniforms.uWaterLevel).toBe(croc.tones.uWaterLevel);
    croc.dispose();
  });

  test("loadCrocodile avoids double-cloning materials via loadGltfAsset and disposes owned clones once", async () => {
    const template = buildTestCrocodileModel();
    const loadSpy = spyOn(GLTFLoader.prototype, "loadAsync").mockImplementation(async () => ({
      scene: template,
      animations: template.animations,
    }) as unknown as Awaited<ReturnType<GLTFLoader["loadAsync"]>>);
    const origClone = THREE.MeshStandardMaterial.prototype.clone;
    let materialClones = 0;
    THREE.MeshStandardMaterial.prototype.clone = function (this: THREE.MeshStandardMaterial) {
      materialClones++;
      return origClone.call(this);
    };

    try {
      const croc = await loadCrocodile({ modelUrl: "http://localhost/croc-single-clone.glb" });
      expect(materialClones).toBe(3);

      const clonedBodyMat = (
        croc.root.getObjectsByProperty("isSkinnedMesh", true)[0] as THREE.SkinnedMesh
      ).material as THREE.MeshStandardMaterial;
      let clonedDisposed = 0;
      clonedBodyMat.addEventListener("dispose", () => {
        clonedDisposed++;
      });

      croc.dispose();
      expect(clonedDisposed).toBe(1);
      expect(croc.root.parent).toBeNull();
    } finally {
      THREE.MeshStandardMaterial.prototype.clone = origClone;
      loadSpy.mockRestore();
    }
  });

  test("dispose() preserves shared geometries and textures on cached loadModel while disposing cloned materials and detaching hooks", async () => {
    const sharedModel = buildTestCrocodileModel();
    sharedModel.userData.shared = true;
    const bodyMesh = sharedModel.children.find(
      (c): c is THREE.SkinnedMesh =>
        c instanceof THREE.SkinnedMesh && (c.material as THREE.Material).name === "Nile_Crocodile_Body",
    )!;
    const origMat = bodyMesh.material as THREE.MeshStandardMaterial;
    const origGeo = bodyMesh.geometry;
    const origTex = origMat.map!;

    let origMatDisposed = false;
    let origGeoDisposed = false;
    let origTexDisposed = false;
    origMat.addEventListener("dispose", () => { origMatDisposed = true; });
    origGeo.addEventListener("dispose", () => { origGeoDisposed = true; });
    origTex.addEventListener("dispose", () => { origTexDisposed = true; });

    const croc = await loadCrocodile({ loadModel: async () => sharedModel });
    const clonedMat = bodyMesh.material as THREE.MeshStandardMaterial;
    expect(clonedMat).not.toBe(origMat);
    expect(clonedMat.customProgramCacheKey()).toContain("croc-hide");

    let clonedMatDisposed = false;
    clonedMat.addEventListener("dispose", () => { clonedMatDisposed = true; });

    croc.dispose();
    expect(clonedMatDisposed).toBe(true);
    expect(clonedMat.customProgramCacheKey()).not.toContain("croc-hide");
    expect(origMatDisposed).toBe(false);
    expect(origGeoDisposed).toBe(false);
    expect(origTexDisposed).toBe(false);
  });

  test("cleans up cloned materials and shader hooks when post-load validation throws", async () => {
    const sharedBadModel = buildTestCrocodileModel({ omitEyelidTrack: true });
    sharedBadModel.userData.cached = true;
    const bodyMesh = sharedBadModel.children.find(
      (c): c is THREE.SkinnedMesh =>
        c instanceof THREE.SkinnedMesh && (c.material as THREE.Material).name === "Nile_Crocodile_Body",
    )!;
    const origMat = bodyMesh.material as THREE.MeshStandardMaterial;
    let origMatDisposed = false;
    origMat.addEventListener("dispose", () => { origMatDisposed = true; });

    let capturedClone: THREE.Material | undefined;
    const origClone = THREE.MeshStandardMaterial.prototype.clone;
    THREE.MeshStandardMaterial.prototype.clone = function (this: THREE.MeshStandardMaterial) {
      const copy = origClone.call(this);
      if (this === origMat) capturedClone = copy;
      return copy;
    };

    try {
      await expect(loadCrocodile({ loadModel: async () => sharedBadModel })).rejects.toThrow(
        /two inner eyelids/,
      );
    } finally {
      THREE.MeshStandardMaterial.prototype.clone = origClone;
    }

    expect(bodyMesh.material).toBe(origMat);
    expect(origMatDisposed).toBe(false);
    expect(capturedClone).toBeDefined();
    expect(capturedClone!.customProgramCacheKey()).not.toContain("croc-hide");
  });
});

describe("real-actor/crocodile-fall", () => {
  test("createCrocodileFall supports both unbound and bound pose() calls and guards empty poses", async () => {
    const croc = await loadCrocodile({
      size: 0.9,
      loadModel: async () => buildTestCrocodileModel(),
    });
    const track = buildSyntheticTrack();
    const unbound = createCrocodileFall(track);
    const bound = createCrocodileFall(croc, track);

    expect(unbound.footing(1.5).place.y).toBeGreaterThan(1.5);
    const beltMid = unbound.beltTransform(0.5);
    expect(beltMid.belts[0]!.released).toBe(false);
    expect(beltMid.belts[0]!.points[0]!.y).toBeCloseTo(9, 4);
    expect(unbound.beltTransform(1.0).belts[0]!.released).toBe(true);

    const recovery = crocodileRecoveryOwn(1.4);
    expect(recovery("skull")).toBeGreaterThan(recovery("chest"));
    expect(recovery("chest")).toBe(0);

    const awake = { x: 2, y: 0.5, z: -4, yaw: 1.1, idle: 0, gape: 0.4 };
    unbound.pose(croc, 2, awake, () => 0);
    expect(croc.root.position.distanceTo(unbound.footing(2).place)).toBeLessThan(1e-5);

    bound.pose(2, awake, () => 1);
    expect(croc.root.position.distanceTo(new THREE.Vector3(2, 0.5, -4))).toBeLessThan(1e-5);

    const emptyTrack = buildSyntheticTrack();
    emptyTrack.bodies.pelvis = { joint: [0, 0, 0], poses: [] };
    expect(() => createCrocodileFall(emptyTrack).footing(0)).toThrow(/no pose frames/);
    croc.dispose();
  });

  test("placeCrocodileCrater works with unbound createCrocodileFall(track) and crater.update()", async () => {
    const croc = await loadCrocodile({
      size: 1,
      loadModel: async () => buildTestCrocodileModel(),
    });
    const track = buildSyntheticTrack();
    const unboundFall = createCrocodileFall(track);
    const readDent = dentReader(track.dent!);
    expect(readDent(-3.5, -9.4)).toBeCloseTo(-0.2, 5);

    let pressed = 0;
    const crater = placeCrocodileCrater(
      croc,
      track,
      (x) => x * 0.1,
      { press(k) { pressed = k; } },
      { fall: unboundFall, t: 2.05, pose: { gape: 0.3 } },
    );
    expect(pressed).toBeGreaterThan(0);
    expect(pressed).toBeLessThan(1);
    expect(crater.craterHeight(-3.5, -9.4)).toBeCloseTo(-0.35 - 0.2, 5);

    const updated = crater.update(2.2, { gape: 0.1 }, () => 1);
    expect(pressed).toBe(1);
    expect(croc.root.position.y).toBeCloseTo(updated.y, 5);

    const flatFeet = crocodileOnFeet(0, 0, 0, (x, z) => (z > 0 ? 0.2 : 0) + (x > 0 ? 0.1 : 0), 1);
    expect(flatFeet.pitch).toBeLessThan(0);
    expect(flatFeet.roll).toBeGreaterThan(0);
    croc.dispose();
  });

  test("hermiteCurve and createCrocodileTravel compute terrain tilt, swim transition, and wake", () => {
    const mid = hermiteCurve([[0, 0], [2, 4]], 1);
    expect(mid[0]).toBeCloseTo(2, 5);

    const travel = createCrocodileTravel({
      ways: [
        { t: 0, x: 0, z: 0 },
        { t: 2, x: 0, z: 4 },
        { t: 4, x: 0, z: 8 },
      ],
      ground: (_x, z) => 0.5 - z * 0.25,
      yaw: 0,
      size: 1,
    });

    const onLand = travel.at(0.5);
    expect(onLand.swim).toBe(0);
    expect(onLand.walk).toBeGreaterThan(0.5);
    expect(onLand.pitch).toBeGreaterThan(0);
    expect(travel.wake(0.5).strength).toBe(0);

    const inWater = travel.at(3.5);
    expect(inWater.swim).toBe(1);
    expect(inWater.y).toBeCloseTo(-0.84, 1);
    const wake = travel.wake(3.5);
    expect(wake.strength).toBeGreaterThan(0.5);
    expect(wake.dirZ).toBeGreaterThan(0.9);
  });
});
