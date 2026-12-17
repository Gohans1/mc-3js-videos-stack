import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { calmFace, createFurCoat, Groom, type Strand } from "../src/fur";
import {
  castLion,
  LION_ASSETS,
  LION_MANE_DARK,
  LION_MANE_GOLDEN,
  lionPreset,
  mouthOfLion,
  poseLion,
} from "../src/lion";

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

function makeSolidTexture(r: number, g: number, b: number, a = 255): THREE.DataTexture {
  const data = new Uint8Array([r, g, b, a, r, g, b, a, r, g, b, a, r, g, b, a]);
  const tex = new THREE.DataTexture(data, 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

function makeSkinnedBox(
  skeleton: THREE.Skeleton,
  material: THREE.Material,
  w = 0.4,
  h = 0.6,
  d = 0.8,
  offset: [number, number, number] = [0, 0.7, 0],
): THREE.SkinnedMesh {
  const geo = new THREE.BoxGeometry(w, h, d, 2, 2, 2);
  geo.translate(...offset);
  const pos = geo.getAttribute("position");
  const si = new Uint16Array(pos.count * 4);
  const sw = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) sw[i * 4] = 1;
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  const mesh = new THREE.SkinnedMesh(geo, material);
  mesh.bind(skeleton);
  return mesh;
}

function makeMockLionModel(): THREE.Group {
  const model = new THREE.Group();
  const pelvis = makeBone("pelvis_01", [0, 0.85, -0.45], model);
  const chest = makeBone("chest_02", [0, 0.08, 0.95], pelvis);
  const neck1 = makeBone("neck_01", [0, 0.1, 0.25], chest);
  const neck2 = makeBone("neck_02", [0, 0.08, 0.2], neck1);
  const neck3 = makeBone("neck_03", [0, 0.06, 0.18], neck2);
  const head = makeBone("head_05", [0, 0.04, 0.2], neck3);
  makeBone("jaw", [0, -0.08, 0.1], head);
  makeBone("muzzle_snarl", [0, 0.02, 0.18], head);
  makeBone("lip_lower", [0, -0.09, 0.18], head);
  for (const s of ["L", "R"] as const) {
    const sx = s === "L" ? 0.15 : -0.15;
    makeBone(`eye${s}`, [sx * 0.4, 0.08, 0.12], head);
    makeBone(`eyelid_upper${s}`, [sx * 0.4, 0.1, 0.12], head);
    makeBone(`eyelid_lower${s}`, [sx * 0.4, 0.06, 0.12], head);
    makeBone(`ear_01${s}`, [sx * 0.8, 0.12, -0.04], head);
    makeBone(`lip_upper${s}`, [sx * 0.3, -0.02, 0.16], head);
    const ua = makeBone(`upperarm${s}`, [sx, -0.1, 0], chest);
    const fa = makeBone(`forearm${s}`, [0, -0.35, 0], ua);
    makeBone(`hand${s}`, [0, -0.35, 0], fa);
    const th = makeBone(`thigh${s}`, [sx, -0.1, 0], pelvis);
    const sh = makeBone(`shin${s}`, [0, -0.35, 0], th);
    makeBone(`foot${s}`, [0, -0.35, 0], sh);
  }
  let tailParent: THREE.Object3D = pelvis;
  for (let i = 1; i <= 9; i++) {
    tailParent = makeBone(`tail_0${i}`, [0, -0.02, -0.1], tailParent);
  }
  model.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  model.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();

  const headMesh = makeSkinnedBox(
    skeleton,
    new THREE.MeshPhysicalMaterial({ name: "male_lion_head" }),
    0.3,
    0.3,
    0.4,
    [0, 1.1, 1.1],
  );
  const bodyMesh = makeSkinnedBox(
    skeleton,
    new THREE.MeshPhysicalMaterial({ name: "male_lion_body" }),
    0.5,
    0.6,
    1.2,
    [0, 0.7, 0.1],
  );
  const eyeMesh = makeSkinnedBox(
    skeleton,
    new THREE.MeshPhysicalMaterial({ name: "male_lion_eye" }),
    0.05,
    0.05,
    0.05,
    [0.06, 1.18, 1.02],
  );
  const maneCardGeo = new THREE.PlaneGeometry(0.15, 0.35, 1, 7);
  const pos = maneCardGeo.getAttribute("position");
  const si = new Uint16Array(pos.count * 4);
  const sw = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) sw[i * 4] = 1;
  maneCardGeo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  maneCardGeo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  maneCardGeo.translate(0, 1.05, 0.7);
  const maneCards = new THREE.SkinnedMesh(
    maneCardGeo,
    new THREE.MeshStandardMaterial({ name: "male_lion_mane_cards" }),
  );
  maneCards.bind(skeleton);
  const bodyFur = makeSkinnedBox(
    skeleton,
    new THREE.MeshStandardMaterial({ name: "male_lion_body_fur" }),
    0.2,
    0.2,
    0.2,
    [0, 0.6, 0],
  );
  model.add(headMesh, bodyMesh, eyeMesh, maneCards, bodyFur);
  model.animations = [
    new THREE.AnimationClip("Idle_Breathe", 2, [
      new THREE.QuaternionKeyframeTrack("head_05.quaternion", [0, 2], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]),
    new THREE.AnimationClip("Walk", 1, [
      new THREE.QuaternionKeyframeTrack("head_05.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]),
    new THREE.AnimationClip("Run_Gallop", 1, [
      new THREE.QuaternionKeyframeTrack("head_05.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]),
    new THREE.AnimationClip("Attack_Pounce", 3, [
      new THREE.QuaternionKeyframeTrack("head_05.quaternion", [0, 3], [0, 0, 0, 1, 0, 0, 0, 1]),
    ]),
  ];
  return model;
}

describe("fur fury and lion behavior", () => {
  test("fur.ts hooks FUR_SNARLS, length(turn * p) clamp, and min(directLight.color, vec3(8.0))", () => {
    const bones = [makeBone("head", [0, 0, 0])];
    const skeleton = new THREE.Skeleton(bones);
    const body = makeSkinnedBox(skeleton, new THREE.MeshStandardMaterial());
    const groom = new Groom(2);
    const s: Strand = {
      root: new THREE.Vector3(0, 1.07, 1.23),
      a: new THREE.Vector3(0, 0.005, 0.005),
      b: new THREE.Vector3(0, 0.01, 0.01),
      c: new THREE.Vector3(0, 0.015, 0.015),
      normal: new THREE.Vector3(0, 0, 1),
      width: 0.0005,
      from: new THREE.Color("#886644"),
      to: new THREE.Color("#ccaa88"),
      bones: [0, 0, 0, 0],
      weights: [1, 0, 0, 0],
    };
    groom.add(s, 0.5);
    const fury = calmFace();
    const coat = createFurCoat(groom, body, "SnarlTest", { fury });
    expect(coat.material.defines?.FUR_SNARLS).toBe("");
    expect(coat.material.customProgramCacheKey()).toContain("snarls");
    expect(coat.customDepthMaterial?.customProgramCacheKey()).toContain("snarls");
    expect(coat.coat.uniforms.uFury).toBe(fury.snarl);

    const shaderMock = {
      uniforms: {},
      vertexShader:
        "#include <common>\n#include <beginnormal_vertex>\n#include <begin_vertex>\n#include <skinning_vertex>\n#include <project_vertex>",
      fragmentShader:
        "#include <common>\n#include <lights_physical_pars_fragment>\n#include <color_fragment>\n#include <normal_fragment_begin>\n#include <normal_fragment_maps>\n#include <aomap_fragment>\n#include <emissivemap_fragment>",
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    coat.material.onBeforeCompile(shaderMock, {} as THREE.WebGLRenderer);
    expect(shaderMock.vertexShader).toContain("furyHeight");
    expect(shaderMock.vertexShader).toContain("length(turn * p)");
    expect(shaderMock.fragmentShader).toContain("min(directLight.color, vec3(8.0))");
    expect(shaderMock.uniforms.uFury).toBe(fury.snarl);

    const depthShaderMock = {
      uniforms: {},
      vertexShader:
        "#include <common>\n#include <begin_vertex>\n#include <skinning_vertex>\n#include <project_vertex>",
      fragmentShader: "",
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    coat.customDepthMaterial?.onBeforeCompile(depthShaderMock, {} as THREE.WebGLRenderer);
    expect(depthShaderMock.vertexShader).toContain("furyHeight");
    expect(depthShaderMock.uniforms.uFury).toBe(fury.snarl);
    coat.coat.dispose();
  });

  test("lion.ts casts, isolates faceAxis per rig, preserves caller loadTexture masks, poses presets, and disposes", async () => {
    expect(LION_ASSETS.length).toBe(4);
    expect(LION_MANE_GOLDEN.face).toBe("#ac8550");
    expect(LION_MANE_DARK.face).toBe("#44342a");

    const sharedHead = makeSolidTexture(200, 150, 100);
    const sharedBody = makeSolidTexture(190, 140, 90);
    const sharedMask = makeSolidTexture(255, 255, 255);
    let maskDisposeCount = 0;
    const origMaskDispose = sharedMask.dispose.bind(sharedMask);
    sharedMask.dispose = () => {
      maskDisposeCount++;
      origMaskDispose();
    };
    const loadTex = async (url: string) =>
      url.endsWith("head-fur.png") ? sharedMask : url.endsWith("body.jpg") ? sharedBody : sharedHead;

    const lionA = await castLion("LionA", {
      mane: 20,
      nape: 20,
      body: 20,
      face: 20,
      loadModel: async () => makeMockLionModel(),
      loadTexture: loadTex,
    });
    const lionB = await castLion("LionB", {
      tone: LION_MANE_DARK,
      mane: 20,
      nape: 20,
      body: 20,
      face: 20,
      loadModel: async () => {
        const m = makeMockLionModel();
        m.getObjectByName("head_05")!.rotation.y = 0.8;
        return m;
      },
      loadTexture: loadTex,
    });
    expect(maskDisposeCount).toBe(0);

    expect(lionA.coats.length).toBe(5);
    expect(lionA.coats.map((c) => c.name)).toEqual([
      "Mane",
      "Nape mane",
      "Body fur",
      "Face fur",
      "Whiskers",
    ]);

    poseLion(
      lionA,
      lionPreset("snarl", 0.5, {
        at: [0, 0, 0],
        yaw: 0,
        look: { at: new THREE.Vector3(0, 1.2, 5), weight: 1 },
      }),
    );
    const lionBRestHeadQ = lionB.bone("head").quaternion.clone();
    poseLion(lionB, {
      clips: [],
      at: [0, 0, 0],
      yaw: 0,
      look: { at: new THREE.Vector3(0, 1.2, 5), weight: 1 },
    });
    expect(lionB.bone("head").quaternion.angleTo(lionBRestHeadQ)).toBeLessThan(0.25);

    poseLion(lionB, lionPreset("rivalFaceOff", 0.5, { side: -1 }));
    expect(lionA.fury.snarl.value).toBeCloseTo(1.12, 3);
    expect(lionA.bone("eye.L").quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.1);

    const mouth = mouthOfLion(lionA);
    expect(Number.isFinite(mouth.x + mouth.y + mouth.z)).toBe(true);

    for (const preset of [
      "snarl",
      "roar",
      "growl",
      "stalk",
      "charge",
      "pounce",
      "rivalFaceOff",
      "idle",
    ] as const) {
      const p = lionPreset(preset, 0.3);
      poseLion(lionA, p);
      expect(Number.isFinite(lionA.world("head").y)).toBe(true);
    }

    const parent = new THREE.Group();
    parent.add(lionA.root, lionB.root);
    lionA.dispose();
    lionA.dispose();
    lionB.dispose();
    expect(lionA.root.parent).toBeNull();
    expect(lionB.root.parent).toBeNull();
  });
});
