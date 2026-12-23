import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  CANINE_ASSETS,
  CANINE_SPECS,
  castCanine,
  corgiAction,
  twinCanine,
  WOLF_PACK_TONES,
  wolfAction,
} from "../src/canine";
import {
  castHerd,
  KUDU_ASSETS,
  KUDU_SPRINT,
  poseHerd,
  poseKudu,
} from "../src/kudu";
import {
  CANINE_KINDS,
  createAnimalEyeball,
  createAnimalEyelids,
  createEyeball,
  createQuadrupedRig,
  groundPaws,
  poseCanine,
  twitch,
} from "../src/quadruped";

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

function makeCanineRigModel(kind: "wolf" | "corgi"): THREE.Group {
  const model = new THREE.Group();
  const s = kind === "corgi" ? 0.25 : 0.78;
  const pelvis = makeBone("pelvis", [0, 0.7 * s, -0.35 * s], model);
  const sp1 = makeBone("spine_01", [0, 0.02 * s, 0.2 * s], pelvis);
  const sp2 = makeBone("spine_02", [0, 0.02 * s, 0.2 * s], sp1);
  const chest = makeBone("chest", [0, 0.02 * s, 0.2 * s], sp2);
  const neck1 = makeBone("neck_01", [0, 0.08 * s, 0.14 * s], chest);
  const neck2 = makeBone("neck_02", [0, 0.08 * s, 0.12 * s], neck1);
  const head = makeBone("head", [0, 0.06 * s, 0.12 * s], neck2);
  makeBone("jaw", [0, -0.04 * s, 0.08 * s], head);
  makeBone("earL", [0.06 * s, 0.06 * s, 0], head);
  makeBone("earR", [-0.06 * s, 0.06 * s, 0], head);
  let tailParent: THREE.Object3D = pelvis;
  for (let i = 1; i <= 4; i++) {
    tailParent = makeBone(`tail_0${i}`, [0, 0.02 * s, -0.1 * s], tailParent);
  }
  for (const side of ["L", "R"] as const) {
    const sx = (side === "L" ? 0.12 : -0.12) * s;
    const ua = makeBone(`upperarm${side}`, [sx, -0.05 * s, 0], chest);
    const fa = makeBone(`forearm${side}`, [0, -0.28 * s, 0], ua);
    const hand = makeBone(`hand${side}`, [0, -0.26 * s, 0], fa);
    makeBone(`fore_toes${side}`, [0, -0.03 * s, 0.05 * s], hand);

    const th = makeBone(`thigh${side}`, [sx, -0.04 * s, 0], pelvis);
    const sh = makeBone(`shin${side}`, [0, -0.28 * s, 0], th);
    const foot = makeBone(`foot${side}`, [0, -0.26 * s, 0], sh);
    makeBone(`hind_toes${side}`, [0, -0.03 * s, 0.05 * s], foot);
  }
  model.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  model.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();
  const body = makeSkinnedBox(
    skeleton,
    new THREE.MeshStandardMaterial({ name: `${kind}_body`, map: makeSolidTexture(180, 120, 80) }),
    0.3 * s,
    0.5 * s,
    1.1 * s,
    [0, 0.7 * s, 0],
  );
  model.add(body);
  return model;
}

describe("quadruped, canine, and kudu behavior", () => {
  test("quadruped upgrades: settled, pant, tuple ears, sit, paws IK, twitch, catchlight eyeball, rimmed eyelids, groundPaws", () => {
    expect(twitch(0, [1.0])).toBe(0);
    expect(twitch(1.07, [1.0], 0.06, 0.03, 0.12)).toBeCloseTo(1, 4);
    expect(twitch(1.25, [1.0], 0.06, 0.03, 0.12)).toBe(0);

    const { eye, catchlight } = createEyeball(0.03, "#2b160a", { createCanvas: () => null });
    expect(eye.userData.catchlight).toBe(catchlight);
    const backwardCompatEye = createAnimalEyeball(0.03, "#2b160a", { createCanvas: () => null });
    expect(backwardCompatEye.userData.catchlight).toBeDefined();
    const eyeShader = {
      uniforms: {},
      vertexShader: "",
      fragmentShader: "#include <common>\n#include <emissivemap_fragment>",
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    (eye.material as THREE.Material).onBeforeCompile(eyeShader, {} as THREE.WebGLRenderer);
    expect(eyeShader.fragmentShader).toContain("uCatch");
    expect(eyeShader.uniforms.uCatch).toBe(catchlight);

    const lids = createAnimalEyelids(0.03, "#5c3018", { upper: 1.02, lower: 0.92 });
    const upperMesh = lids.group.children[0] as THREE.Mesh;
    const lowerMesh = lids.group.children[1] as THREE.Mesh;
    expect(upperMesh.geometry.getAttribute("color")).toBeDefined();
    expect((upperMesh.material as THREE.MeshStandardMaterial).vertexColors).toBe(true);
    expect(lowerMesh.scale.x).toBeCloseTo(0.985, 5);

    const model = makeCanineRigModel("corgi");
    const rig = createQuadrupedRig("Corgi", model);
    const dog = Object.assign(rig, { kind: CANINE_KINDS.corgi, eyes: [{ eye, lids, catchlight }] });

    poseCanine(dog, { at: [0, 0, 0], yaw: 0, walked: 0.15, settled: 0 });
    const midWalkZ = dog.at("hand.L").z;
    poseCanine(dog, { at: [0, 0, 0], yaw: 0, walked: 0.15, settled: 1 });
    const settledZ = dog.at("hand.L").z;
    poseCanine(dog, { at: [0, 0, 0], yaw: 0 });
    expect(settledZ).toBeCloseTo(dog.at("hand.L").z, 4);
    expect(Math.abs(midWalkZ - settledZ)).toBeGreaterThan(0.005);

    poseCanine(dog, { at: [0, 0, 0], yaw: 0, ears: [0.8, 0.1] });
    expect(dog.bone("ear.L").quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(
      dog.bone("ear.R").quaternion.angleTo(new THREE.Quaternion()),
    );

    poseCanine(dog, { at: [0, 0, 0], yaw: 0, pant: { phase: 0.25, depth: 1 }, jaw: 0.5 });
    const pantJawQ = dog.bone("jaw").quaternion.clone();
    poseCanine(dog, { at: [0, 0, 0], yaw: 0, jaw: 0.5 });
    expect(pantJawQ.angleTo(dog.bone("jaw").quaternion)).toBeGreaterThan(0.01);

    poseCanine(dog, { at: [0, 0, 0], yaw: 0, sit: 1 });
    const sitPelvisY = dog.at("pelvis").y;
    poseCanine(dog, { at: [0, 0, 0], yaw: 0 });
    expect(sitPelvisY).toBeLessThan(dog.at("pelvis").y - 0.03);

    const waveTarget = new THREE.Vector3(0.04, 0.22, 0.14);
    poseCanine(dog, { at: [0, 0, 0], yaw: 0, paws: { FL: [waveTarget, 1] } });
    expect(dog.world("hand.L").distanceTo(waveTarget)).toBeLessThan(0.01);

    const paws = groundPaws([dog], (x, z) => x * 0.1 + z * 0.05, { createCanvas: () => null });
    paws.update();
    const m = new THREE.Matrix4();
    paws.mesh.getMatrixAt(0, m);
    const pos = new THREE.Vector3().setFromMatrixPosition(m);
    expect(pos.y).toBeCloseTo(pos.x * 0.1 + pos.z * 0.05 + 0.012, 4);
    paws.dispose();
  });

  test("canine.ts casts, keeps wavePaws paws uncrossed, twins eyes and coats, and isolates dispose", async () => {
    expect(CANINE_SPECS.corgi.count).toBe(420_000);
    expect(CANINE_SPECS.wolf.count).toBe(150_000);
    expect(WOLF_PACK_TONES.length).toBe(4);
    expect(CANINE_ASSETS.length).toBe(2);

    const corgi = await castCanine("Dog", "corgi", {
      count: 30,
      brushCount: 20,
      loadModel: async () => makeCanineRigModel("corgi"),
      createCanvas: () => null,
    });
    expect(corgi.coats.length).toBe(2);
    expect(corgi.eyes.length).toBe(2);
    expect(corgi.eyes[0]?.lids).toBeDefined();

    poseCanine(corgi, corgiAction("wavePaws", 0.4, { at: [0, 0, 0], yaw: 0 }));
    expect(corgi.world("hand.L").x).toBeGreaterThan(corgi.world("hand.R").x);

    for (const act of [
      "happy",
      "wag",
      "eyeContact",
      "wiggle",
      "pant",
      "wavePaws",
      "jumpToLap",
      "sit",
      "lie",
      "walk",
    ] as const) {
      poseCanine(corgi, corgiAction(act, 0.4));
      expect(Number.isFinite(corgi.world("head").y)).toBe(true);
    }

    const wolf = await castCanine("Wolf", "wolf", {
      count: 30,
      loadModel: async () => makeCanineRigModel("wolf"),
      createCanvas: () => null,
    });
    expect(wolf.coats.length).toBe(1);
    expect(wolf.eyes.length).toBe(2);

    const twin = twinCanine("Wolf 2", wolf, 0.5, "#cdc8c3");
    expect(twin.coats[0]!.geometry.instanceCount).toBe(15);
    expect(twin.eyes.length).toBe(2);
    twin.eyes[0]!.catchlight.value = 0.7;
    expect(wolf.eyes[0]!.catchlight.value).toBe(0);

    for (const act of ["raiseHead", "sit", "lie", "walk", "lowerHead", "petted", "nuzzle"] as const) {
      poseCanine(twin, wolfAction(act, 0.5));
      expect(Number.isFinite(twin.world("head").y)).toBe(true);
    }

    const parent = new THREE.Group();
    parent.add(corgi.root, wolf.root, twin.root);
    twin.dispose();
    twin.dispose();
    expect(twin.root.parent).toBeNull();
    expect(wolf.body.geometry.getAttribute("position")).toBeDefined();
    wolf.dispose();
    corgi.dispose();
    expect(wolf.root.parent).toBeNull();
    expect(corgi.root.parent).toBeNull();
  });

  test("kudu.ts strips Sprint root motion, adds bull corkscrew horns, keeps 1.5x ears without earFlick, and disposes", async () => {
    expect(KUDU_ASSETS.length).toBe(1);
    expect(KUDU_SPRINT.metres).toBe(5.6);

    const mockElk = () => {
      const root = new THREE.Group();
      const pelvis = makeBone("RigPelvis_02", [0, 1.1, 0], root);
      const neck = makeBone("RigNeck3_021", [0, 0.3, 0.6], pelvis);
      makeBone("RigLEar1_026", [0.1, 0.2, 0.1], neck);
      makeBone("RigREar1_028", [-0.1, 0.2, 0.1], neck);
      makeBone("RigTail1_035", [0, 0.05, -0.5], pelvis);
      const bodyGeo = new THREE.BoxGeometry(0.4, 0.6, 1.0);
      bodyGeo.translate(0, 1.1, 0);
      const body = new THREE.Mesh(bodyGeo, new THREE.MeshPhysicalMaterial({ name: "Body" }));
      const antlerGeo = new THREE.BoxGeometry(0.3, 0.4, 0.2);
      antlerGeo.translate(0, 1.8, 0.7);
      const antlers = new THREE.Mesh(antlerGeo, new THREE.MeshPhysicalMaterial({ name: "Chifre" }));
      root.add(body, antlers);
      root.animations = [
        new THREE.AnimationClip("Sprint", 1, [
          new THREE.VectorKeyframeTrack("RigRoot.position", [0, 1], [0, 0, 0, 0, 0, 5.6]),
          new THREE.QuaternionKeyframeTrack("RigPelvis_02.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
        ]),
        new THREE.AnimationClip("Stand_Breathing_01", 1, [
          new THREE.QuaternionKeyframeTrack("RigPelvis_02.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
        ]),
      ];
      return root;
    };

    const herd = await castHerd(3, [0, 2], { loadModel: async () => mockElk() });
    expect(herd.length).toBe(3);
    expect(herd[0]!.root.scale.x).toBeCloseTo(1.36 / 1.5, 5);
    expect(herd[1]!.root.scale.x).toBeCloseTo((1.36 / 1.5) * 0.88, 5);

    const bullHorns = herd[0]!.model.getObjectsByProperty("name", "Horn");
    const cowHorns = herd[1]!.model.getObjectsByProperty("name", "Horn");
    expect(bullHorns.length).toBe(2);
    expect(cowHorns.length).toBe(0);

    const bodyMesh = herd[0]!.model.getObjectByProperty("type", "Mesh") as THREE.Mesh;
    const hideShader = {
      uniforms: {},
      vertexShader: "#include <common>\n#include <begin_vertex>",
      fragmentShader: "#include <common>\n#include <map_fragment>",
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    (bodyMesh.material as THREE.Material).onBeforeCompile(hideShader, {} as THREE.WebGLRenderer);
    for (const match of hideShader.fragmentShader.matchAll(/smoothstep\(\s*([-0-9.]+)\s*,\s*([-0-9.]+)\s*,/g)) {
      expect(Number(match[1])).toBeLessThan(Number(match[2]));
    }

    const sprintClip = herd[0]!.model.animations.find((c) => c.name === "Sprint")!;
    expect(sprintClip.tracks.some((t) => t.name === "RigRoot.position")).toBe(false);

    poseHerd(herd, (_kudu, i) => ({
      at: [i * 2, 0, 0],
      yaw: 0.2,
      clip: "Sprint",
      metres: 2.8,
      earFlick: 0.5,
      tail: [-1.1, 0.3],
      neck: [-0.2, 0.1],
    }));
    expect(herd[0]!.bone("RigLEar1_026").scale.x).toBeCloseTo(1.5, 5);

    poseKudu(herd[1]!, { at: [1, 0, 1], yaw: 0, clip: "Stand_Breathing_01", time: 0.4 });
    expect(herd[1]!.root.position.x).toBeCloseTo(1, 5);
    expect(herd[1]!.bone("RigLEar1_026").scale.x).toBeCloseTo(1.5, 5);
    expect(herd[1]!.bone("RigREar1_028").scale.x).toBeCloseTo(1.5, 5);

    const elkHerd = await castHerd(1, [], { coat: "elk", loadModel: async () => mockElk() });
    poseKudu(elkHerd[0]!, { at: [0, 0, 0], yaw: 0, clip: "Stand_Breathing_01", time: 0.2 });
    expect(elkHerd[0]!.bone("RigLEar1_026").scale.x).toBeCloseTo(1, 5);

    const sceneGroup = new THREE.Group();
    for (const k of [...herd, ...elkHerd]) sceneGroup.add(k.root);
    for (const k of [...herd, ...elkHerd]) {
      k.dispose();
      k.dispose();
      expect(k.root.parent).toBeNull();
    }
  });
});

test("poseKudu walks a gait in place and at the pace of its own travel; rig.play keeps the travel", async () => {
  const mockDoe = () => {
    const root = new THREE.Group();
    const rig = new THREE.Group();
    rig.scale.setScalar(0.01);
    root.add(rig);
    makeBone("RigRoot_01", [0, 110, 0], rig);
    root.animations = [
      new THREE.AnimationClip("Walk", 1, [
        new THREE.VectorKeyframeTrack("RigRoot_01.position", [0, 0.5, 1], [0, 110, 0, 0, 116, 84, 0, 110, 168]),
      ]),
    ];
    return root;
  };
  const [doe] = await castHerd(1, [], { coat: "elk", loadModel: async () => mockDoe() });
  const hips = () => doe!.bone("RigRoot_01").position.toArray();

  poseKudu(doe!, { at: [3, 0, 0], yaw: 0, clips: [["Walk", 0.5, 1]] });
  expect(hips()).toEqual([0, 116, 0]);
  doe!.play([["Walk", 0.5, 1]]);
  expect(hips()).toEqual([0, 116, 84]);

  const stride = 1.68 * doe!.root.scale.x;
  poseKudu(doe!, { at: [3, 0, 0], yaw: 1, clip: "Walk", metres: stride * 2.5 });
  expect(hips()[1]).toBeCloseTo(116, 3);
  doe!.dispose();
});
