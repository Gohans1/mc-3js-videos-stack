import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { bakeVatActor, createVatCrowd } from "../src/crowd";
import {
  bareTeeth,
  calmFace,
  FUR_SNARLS,
  FURY_GLSL,
  SHEATHE,
  wrinkle,
  wrinkledShadow,
} from "../src/fur";
import { capturePortrait, linearToSrgbByte, takePortraits } from "../src/portraits";
import {
  CANINE_KINDS,
  createAnimalEyeball,
  createAnimalEyelids,
  createQuadrupedRig,
  poseCanine,
} from "../src/quadruped";
import type { AtlasCanvasLike } from "../src/skin";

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

function buildMinimalVatActor() {
  const root = new THREE.Group();
  root.name = "MassActor";
  const hips = makeBone("mixamorigHips", [0, 1, 0], root);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.25, 0], hips);
  makeBone("mixamorigHead", [0, 0.35, 0], spine1);

  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();

  const geo = new THREE.BoxGeometry(0.3, 1.2, 0.2);
  geo.translate(0, 0.9, 0);
  const pos = geo.getAttribute("position");
  const si = new Uint16Array(pos.count * 4);
  const sw = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    si[i * 4] = pos.getY(i) > 1.1 ? 1 : 0;
    sw[i * 4] = 1;
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  const body = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ name: "mass_body" }));
  body.bind(skeleton);
  root.add(body);
  root.updateMatrixWorld(true);
  return root;
}

describe("fur fury, VAT crowd, portraits, and quadrupeds", () => {
  test("fur fury GLSL, wrinkle, wrinkledShadow, and bareTeeth work with QuadrupedRig", () => {
    expect(FURY_GLSL).toContain("uFury");
    expect(SHEATHE).toContain("uSheath");
    expect(FUR_SNARLS.lip_upper).toBeDefined();

    const fury = calmFace();
    const mat = new THREE.MeshStandardMaterial();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), mat);
    const detachMat = wrinkle(mat, fury);
    const detachShadow = wrinkledShadow(mesh, fury);
    expect(mat.customProgramCacheKey()).toContain("ra-fury-v1");
    expect(mesh.customDepthMaterial?.customProgramCacheKey()).toContain("ra-fury-depth-v1");
    detachMat();
    detachShadow();

    const model = new THREE.Group();
    const head = makeBone("head", [0, 0.5, 0.6], model);
    makeBone("lip_upper.L", [0.04, 0, 0.1], head);
    makeBone("lip_upper.R", [-0.04, 0, 0.1], head);
    makeBone("eyelid_upper.L", [0.04, 0.04, 0.06], head);
    makeBone("muzzle_snarl", [0, 0.01, 0.09], head);
    const rig = createQuadrupedRig("Wolf", model);
    const before = rig.bone("lip_upper.L").position.clone();
    bareTeeth(rig, 0.8, 0.2);
    expect(rig.bone("lip_upper.L").position.distanceTo(before)).toBeGreaterThan(0.01);
  });

  test("bakeVatActor and createVatCrowd support 5000+ instances in 1 draw call deterministically", () => {
    const actor = buildMinimalVatActor();
    const walkClip = new THREE.AnimationClip("walk", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 1, 0, 0, 1, 0]),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigSpine1.quaternion",
        [0, 0.5, 1],
        [
          0, 0, 0, 1,
          ...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.2).toArray(),
          0, 0, 0, 1,
        ],
      ),
    ]);
    const baked = bakeVatActor(actor, { walk: walkClip }, { framesPerAct: 6 });
    expect(baked.poses.image.height).toBe(12);

    const agents = Array.from({ length: 5000 }, (_, i) => ({
      x: (i % 100) * 1.2,
      z: Math.floor(i / 100) * 1.2,
      yaw: (i % 7) * 0.4,
      act: "walk",
      speed: 1.1,
      phase: i * 0.03,
      color: i % 2 ? "#c0d0e0" : "#e0d0c0",
    }));

    const crowd = createVatCrowd(baked, agents, { name: "TestMass" });
    expect(crowd.count).toBe(5000);
    expect(crowd.mesh.count).toBe(5000);
    expect(crowd.material.customProgramCacheKey()).toContain("ra-vat-v1");

    crowd.update(2.4);
    const poseAttr = crowd.mesh.geometry.getAttribute("aPose") as THREE.InstancedBufferAttribute;
    const snapPose = Array.from((poseAttr.array as Float32Array).slice(0, 20));
    const snapMatrix = Array.from((crowd.mesh.instanceMatrix.array as Float32Array).slice(0, 32));
    crowd.update(7.1);
    crowd.update(2.4);
    expect(Array.from((poseAttr.array as Float32Array).slice(0, 20))).toEqual(snapPose);
    expect(Array.from((crowd.mesh.instanceMatrix.array as Float32Array).slice(0, 32))).toEqual(snapMatrix);
    crowd.dispose();
  });

  test("createVatCrowd clamps Float32 fractional phase below next act block near phase=1", () => {
    const actor = buildMinimalVatActor();
    const walkClip = new THREE.AnimationClip("walk", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 1, 0, 0, 1, 0]),
    ]);
    const runClip = new THREE.AnimationClip("run", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 1, 0, 0, 1, 0]),
    ]);
    const baked = bakeVatActor(actor, { walk: walkClip, run: runClip }, { framesPerAct: 6 });
    const crowd = createVatCrowd(baked, [
      {
        x: 0,
        z: 0,
        yaw: 0,
        act: "walk",
        speed: 1,
        phase: 0,
        stateAt: (_t, out) => {
          out.act = "walk";
          out.phase = 1 - 1e-8;
        },
      },
    ]);
    crowd.update(0.1);
    const poseAttr = crowd.mesh.geometry.getAttribute("aPose") as THREE.InstancedBufferAttribute;
    const row = baked.actNames.indexOf("walk") * baked.framesPerAct;
    expect(Math.floor(poseAttr.getX(0))).toBeLessThan(row + baked.framesPerAct);
    expect(Math.floor(poseAttr.getY(0))).toBeLessThan(row + baked.framesPerAct);
    crowd.dispose();
  });

  test("bakeVatActor produces parent-independent VAT poses when actor is inside a transformed group", () => {
    const refActor = buildMinimalVatActor();
    const nestedActor = buildMinimalVatActor();
    const walkClip = new THREE.AnimationClip("walk", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 1, 0, 0, 1, 0]),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigSpine1.quaternion",
        [0, 1],
        [0, 0, 0, 1, ...new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.35).toArray()],
      ),
    ]);
    const parentGroup = new THREE.Group();
    parentGroup.position.set(8, 2, -4);
    parentGroup.rotation.set(0.2, 1.25, -0.15);
    parentGroup.add(nestedActor);
    parentGroup.updateMatrixWorld(true);

    const refBaked = bakeVatActor(refActor, { walk: walkClip }, { framesPerAct: 4 });
    const nestedBaked = bakeVatActor(nestedActor, { walk: walkClip }, { framesPerAct: 4 });
    const refData = refBaked.poses.image.data as Float32Array;
    const nestedData = nestedBaked.poses.image.data as Float32Array;
    expect(nestedData.length).toBe(refData.length);
    for (let i = 0; i < refData.length; i++) {
      expect(nestedData[i]).toBeCloseTo(refData[i]!, 4);
    }
    refBaked.geometry.dispose();
    refBaked.poses.dispose();
    nestedBaked.geometry.dispose();
    nestedBaked.poses.dispose();
  });

  test("takePortraits and capturePortrait render 4x MSAA studio shots and restore scene/renderer state", () => {
    expect(linearToSrgbByte(0)).toBe(0);
    expect(linearToSrgbByte(1)).toBe(255);
    expect(linearToSrgbByte(0.5)).toBe(188);

    const actor = buildMinimalVatActor();
    const originalParent = new THREE.Group();
    originalParent.add(actor);
    actor.visible = false;

    const prevRT = new THREE.WebGLRenderTarget(8, 8);
    let activeRT: THREE.WebGLRenderTarget | null = prevRT;
    let renderedSamples = -1;
    const fakeRenderer = {
      shadowMap: { enabled: true },
      getRenderTarget: () => activeRT,
      setRenderTarget: (rt: THREE.WebGLRenderTarget | null) => {
        activeRT = rt;
      },
      clear: () => {},
      render: () => {
        if (activeRT) renderedSamples = activeRT.samples;
      },
      readRenderTargetPixels: (
        _rt: THREE.WebGLRenderTarget,
        _x: number,
        _y: number,
        w: number,
        h: number,
        buf: Uint16Array,
      ) => {
        const r = THREE.DataUtils.toHalfFloat(0.5);
        const g = THREE.DataUtils.toHalfFloat(0.25);
        const b = THREE.DataUtils.toHalfFloat(0.125);
        const a = THREE.DataUtils.toHalfFloat(1);
        for (let i = 0; i < w * h * 4; i += 4) {
          buf[i] = r;
          buf[i + 1] = g;
          buf[i + 2] = b;
          buf[i + 3] = a;
        }
      },
    } as unknown as THREE.WebGLRenderer;

    const pixels = new Uint8ClampedArray(32 * 32 * 4);
    const canvas: AtlasCanvasLike = {
      width: 32,
      height: 32,
      getContext: () => ({
        drawImage: () => {},
        getImageData: () => ({ data: pixels }),
        putImageData: () => {},
      }),
    };
    const portraits = takePortraits(
      fakeRenderer,
      { hero: actor },
      { size: 32, samples: 4, useRoomEnvironment: false, createCanvas: () => canvas },
    );
    expect(renderedSamples).toBe(4);
    expect(portraits.hero).toBeDefined();
    expect(actor.parent).toBe(originalParent);
    expect(actor.visible).toBe(false);
    expect(activeRT).toBe(prevRT);
    expect(fakeRenderer.shadowMap.enabled).toBe(true);

    const shot = capturePortrait(fakeRenderer, actor, { width: 64, height: 64, samples: 4 });
    expect(shot.renderTarget.samples).toBe(0);
    expect(shot.renderTarget.depthBuffer).toBe(false);
    expect(shot.renderTarget.stencilBuffer).toBe(false);
    expect(shot.texture.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(actor.parent).toBe(originalParent);
    expect(actor.visible).toBe(false);
    shot.dispose();
  });

  test("createQuadrupedRig, poseCanine, createAnimalEyeball, and createAnimalEyelids operate cleanly", () => {
    const model = new THREE.Group();
    model.name = "CanineModel";
    const pelvis = makeBone("pelvis", [0, 0.7, -0.35], model);
    const sp1 = makeBone("spine_01", [0, 0.02, 0.2], pelvis);
    const sp2 = makeBone("spine_02", [0, 0.02, 0.2], sp1);
    const chest = makeBone("chest", [0, 0.02, 0.2], sp2);
    const neck1 = makeBone("neck_01", [0, 0.08, 0.14], chest);
    const neck2 = makeBone("neck_02", [0, 0.08, 0.12], neck1);
    makeBone("head", [0, 0.06, 0.12], neck2);
    makeBone("tail_01", [0, 0.02, -0.18], pelvis);

    for (const side of ["L", "R"] as const) {
      const sx = side === "L" ? 0.12 : -0.12;
      const ua = makeBone(`upperarm${side}`, [sx, -0.05, 0], chest);
      const fa = makeBone(`forearm${side}`, [0, -0.28, 0], ua);
      makeBone(`hand${side}`, [0, -0.26, 0], fa);

      const th = makeBone(`thigh${side}`, [sx, -0.04, 0], pelvis);
      const sh = makeBone(`shin${side}`, [0, -0.28, 0], th);
      makeBone(`foot${side}`, [0, -0.26, 0], sh);
    }

    const eye = createAnimalEyeball(0.024, "#c98f2a", { createCanvas: () => null });
    const lids = createAnimalEyelids(0.024, "#110906", { upper: 1.0, lower: 0.9 });
    expect(eye.geometry.getAttribute("uv")).toBeDefined();

    const rig = createQuadrupedRig("Wolf", model);
    const wolf = Object.assign(rig, {
      kind: CANINE_KINDS.wolf,
      eyes: [{ eye, lids }],
    });

    poseCanine(wolf, {
      at: [1, 0, 2],
      yaw: 0.3,
      walked: 0.9,
      look: { at: new THREE.Vector3(3, 1, 5), weight: 0.8 },
      blink: 0.5,
    });
    expect(wolf.root.position.x).toBeCloseTo(1, 5);
    expect(lids.group.children[0]!.rotation.x).toBeGreaterThan(-0.5);

    poseCanine(wolf, { at: [0, 0, 0], yaw: 0, lie: 1 });
    expect(wolf.at("hand.L").y).toBeLessThan(0.15);
  });
});
