import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { applyFabricWeave } from "../src/actor-fx";
import { clipFacts } from "../src/clip-facts";
import { measureFootPace } from "../src/clips";
import { ARKIT_EXPRESSIONS, EXPRESSION_PRESET_IDS } from "../src/expressions";
import { cloneRealisticEyes, applyRealisticEyes, getRealisticEyesHandle } from "../src/eyes";
import { groomHair } from "../src/hair";
import { armReach, boneBasis, lookAt, openHand } from "../src/ik";
import { hold, perform } from "../src/perform";
import { dressPerson, leanFace } from "../src/person";
import { dyeTop, matchSkinTone } from "../src/wardrobe";

function makeRigWithLegs() {
  const root = new THREE.Group();
  const hips = new THREE.Bone();
  hips.name = "mixamorigHips";
  hips.position.set(0, 1.0, 0);
  root.add(hips);

  const spine = new THREE.Bone();
  spine.name = "mixamorigSpine";
  spine.position.set(0, 0.25, 0);
  hips.add(spine);

  const neck = new THREE.Bone();
  neck.name = "mixamorigNeck";
  neck.position.set(0, 0.28, 0);
  spine.add(neck);

  const head = new THREE.Bone();
  head.name = "mixamorigHead";
  head.position.set(0, 0.14, 0);
  neck.add(head);

  for (const [side, sx] of [
    ["Left", 0.12],
    ["Right", -0.12],
  ] as const) {
    const upLeg = new THREE.Bone();
    upLeg.name = `mixamorig${side}UpLeg`;
    upLeg.position.set(sx, -0.05, 0);
    hips.add(upLeg);

    const leg = new THREE.Bone();
    leg.name = `mixamorig${side}Leg`;
    leg.position.set(0, -0.45, 0);
    upLeg.add(leg);

    const foot = new THREE.Bone();
    foot.name = `mixamorig${side}Foot`;
    foot.position.set(0, -0.45, 0);
    leg.add(foot);

    const toe = new THREE.Bone();
    toe.name = `mixamorig${side}ToeBase`;
    toe.position.set(0, -0.05, 0.12);
    foot.add(toe);

    const arm = new THREE.Bone();
    arm.name = `mixamorig${side}Arm`;
    arm.position.set(sx * 1.5, 0.22, 0);
    spine.add(arm);

    const fore = new THREE.Bone();
    fore.name = `mixamorig${side}ForeArm`;
    fore.position.set(sx > 0 ? 0.28 : -0.28, 0, 0);
    arm.add(fore);

    const hand = new THREE.Bone();
    hand.name = `mixamorig${side}Hand`;
    hand.position.set(sx > 0 ? 0.25 : -0.25, 0, 0);
    fore.add(hand);

    const idx1 = new THREE.Bone();
    idx1.name = `mixamorig${side}HandIndex1`;
    idx1.position.set(sx > 0 ? 0.08 : -0.08, 0, 0);
    hand.add(idx1);
  }
  root.updateMatrixWorld(true);
  return { root, hips, head };
}

describe("WS-2 real-actor fixes", () => {
  test("leanFace preserves normal-only morph targets with zero position delta", () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
    geo.morphAttributes.position = [
      new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3),
      new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3),
    ];
    geo.morphAttributes.normal = [
      new THREE.Float32BufferAttribute([0.2, 0, 0, 0.2, 0, 0, 0.2, 0, 0], 3),
      new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3),
    ];
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: "m01_head" }));
    mesh.morphTargetDictionary = { wrinkle: 0, zeroOnly: 1 };
    mesh.morphTargetInfluences = [0, 0];
    const root = new THREE.Group().add(mesh);

    leanFace(root);
    expect(mesh.morphTargetDictionary).toEqual({ wrinkle: 0 });
    expect(mesh.morphTargetInfluences?.length).toBe(1);
  });

  test("dressPerson handles multi-material meshes and enables mattePaintedHair on Rocketbox head by default", () => {
    const matA = new THREE.MeshPhysicalMaterial({ name: "m01_head", roughness: 0.2 });
    const matB = new THREE.MeshPhysicalMaterial({ name: "jacket_cloth", roughness: 0.2 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), [matA, matB]);
    const root = new THREE.Group().add(mesh);

    dressPerson(root, { dye: { jacket: 0x334455 } });
    const mats = mesh.material as THREE.MeshPhysicalMaterial[];
    expect(mats[0]!.roughness).toBeGreaterThanOrEqual(0.58);
    expect(mats[0]!.customProgramCacheKey()).toContain("ra-painted-hair-v1");
    expect(mats[1]!.color.getHex()).toBe(0x334455);
    expect(mats[1]!.roughness).toBeGreaterThanOrEqual(0.82);

    const optOutMat = new THREE.MeshPhysicalMaterial({ name: "m02_head" });
    const optOutRoot = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), optOutMat));
    dressPerson(optOutRoot, { realism: { paintedHair: false } });
    expect(optOutMat.customProgramCacheKey()).not.toContain("ra-painted-hair-v1");
  });

  test("perform handles negative seed, t < cue.t, quiet opt-out, footfalls pose restore, and zero-scale hold", () => {
    const { root, hips } = makeRigWithLegs();
    const walk = new THREE.AnimationClip("Walk", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 0.5, 1], [0, 1, 0, 0, 1.05, 0, 0, 1, 0]),
    ]);
    const show = perform(
      root,
      { walk: { motion: walk } },
      [
        { t: 2, at: [0, 0], act: "walk" },
        { t: 4, at: [0, 3], act: "walk" },
      ],
      { seed: -7, quiet: true },
    );
    expect(show.warnings).toEqual([]);
    show.at(0.5);
    expect(Number.isFinite(hips.position.y)).toBe(true);
    show.at(2.5);
    const savedPos = root.position.clone();
    show.footfalls(2, 3);
    expect(root.position.distanceTo(savedPos)).toBeLessThan(1e-6);

    const hand = root.getObjectByName("mixamorigRightHand")!;
    hand.scale.set(0, 0, 0);
    const prop = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    hold(root, prop);
    expect(Number.isFinite(prop.scale.x)).toBe(true);
    expect(Number.isFinite(prop.position.x)).toBe(true);
  });

  test("measureFootPace measures lateral strafing speed", () => {
    const { root } = makeRigWithLegs();
    const qz = (rad: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rad).toArray();
    const qx = (rad: number) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), rad).toArray();
    const strafeClip = new THREE.AnimationClip("Strafe", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 1, 0, 0, 1, 0]),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigLeftUpLeg.quaternion",
        [0, 0.5, 1],
        [...qz(0.45), ...qz(-0.45), ...qz(0.45)],
      ),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigLeftLeg.quaternion",
        [0, 0.25, 0.5, 0.75, 1],
        [...qx(0), ...qx(0), ...qx(0), ...qx(0.6), ...qx(0)],
      ),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigRightUpLeg.quaternion",
        [0, 0.5, 1],
        [...qz(-0.45), ...qz(0.45), ...qz(-0.45)],
      ),
      new THREE.QuaternionKeyframeTrack(
        "mixamorigRightLeg.quaternion",
        [0, 0.25, 0.5, 0.75, 1],
        [...qx(0), ...qx(0.6), ...qx(0), ...qx(0), ...qx(0)],
      ),
    ]);
    expect(measureFootPace(root, strafeClip)).toBeGreaterThan(0.4);
  });

  test("ik limbReach blends smoothly at partial weight, lookAt handles behind-head targets, and boneBasis returns orthonormal frame", () => {
    const { root, head } = makeRigWithLegs();
    const reach = armReach(root, "Left");
    const upper = root.getObjectByName("mixamorigLeftArm")!;
    let prevQ: THREE.Quaternion | null = null;
    for (let i = 0; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      upper.quaternion.identity();
      reach(new THREE.Vector3(0.45, 1.3, 0.25), new THREE.Vector3(0.2, 1.2 + Math.sin(a), Math.cos(a)), 1);
      expect(Number.isFinite(upper.quaternion.w)).toBe(true);
      if (prevQ) {
        expect(THREE.MathUtils.radToDeg(prevQ.angleTo(upper.quaternion))).toBeLessThan(30);
      }
      prevQ = upper.quaternion.clone();
    }

    prevQ = null;
    for (let i = 0; i <= 12; i++) {
      const a = -1.2 + (i / 12) * 2.4;
      upper.quaternion.identity();
      reach(new THREE.Vector3(0.45, 1.3, 0.25), new THREE.Vector3(0.2, 1.2 + Math.sin(a), -Math.cos(a)), 0.5);
      expect(Number.isFinite(upper.quaternion.w)).toBe(true);
      if (prevQ) {
        expect(THREE.MathUtils.radToDeg(prevQ.angleTo(upper.quaternion))).toBeLessThan(30);
      }
      prevQ = upper.quaternion.clone();
    }

    head.quaternion.identity();
    lookAt(root, new THREE.Vector3(0, 1.67, -5), 1, 1.2);
    expect(Number.isFinite(head.quaternion.x)).toBe(true);
    expect(head.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(0.05);

    const basis = boneBasis(root, "Head");
    expect(basis.forward.length()).toBeCloseTo(1, 5);
    expect(basis.up.length()).toBeCloseTo(1, 5);
    expect(basis.right.length()).toBeCloseTo(1, 5);
    expect(Math.abs(basis.forward.dot(basis.up))).toBeLessThan(1e-5);
  });

  test("applyFabricWeave excludes shoes/metal/glossy, groomHair supports FLAT_SHADED, expressions include determined & effort, and cloneRealisticEyes strips source hook", () => {
    const shirt = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.5, 0.3), new THREE.MeshStandardMaterial({ name: "cotton_shirt", roughness: 0.85 }));
    shirt.userData.MhObjectType = "Clothes";
    const shoes = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.3), new THREE.MeshStandardMaterial({ name: "leather_shoes", roughness: 0.85 }));
    shoes.userData.MhObjectType = "Clothes";
    const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), new THREE.MeshStandardMaterial({ name: "cloth_trim", metalness: 0.9, roughness: 0.2 }));
    buckle.userData.MhObjectType = "Clothes";
    const person = new THREE.Group().add(shirt, shoes, buckle);

    const weave = applyFabricWeave(person);
    expect(weave.materials.length).toBe(1);
    expect(weave.materials[0]!.name).toBe("cotton_shirt");

    const hairMesh = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshStandardMaterial({ name: "m01_opacity" }));
    const hairRoot = new THREE.Group().add(hairMesh);
    groomHair(hairRoot);
    const shader = {
      vertexShader: "",
      fragmentShader: "#include <normal_fragment_begin>",
      uniforms: {},
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    (hairMesh.material as THREE.Material).onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain("#ifndef FLAT_SHADED");
    expect(shader.fragmentShader).toContain("dFdx(vViewPosition)");

    expect(EXPRESSION_PRESET_IDS).toContain("determined");
    expect(EXPRESSION_PRESET_IDS).toContain("effort");
    expect(Object.keys(ARKIT_EXPRESSIONS.determined).length).toBeGreaterThan(0);
    expect(Object.keys(ARKIT_EXPRESSIONS.effort).length).toBeGreaterThan(0);

    const eyeGeo = new THREE.SphereGeometry(0.015, 8, 6);
    const eyeMat = new THREE.MeshStandardMaterial({ name: "Eye_L" });
    const srcActor = new THREE.Group().add(new THREE.Mesh(eyeGeo, eyeMat));
    const dstActor = new THREE.Group().add(new THREE.Mesh(eyeGeo, eyeMat));
    applyRealisticEyes(srcActor);
    const clonedHandle = cloneRealisticEyes(srcActor, dstActor, { cloneMaterials: true });
    expect(clonedHandle).toBeDefined();
    const clonedMat = (dstActor.children[0] as THREE.Mesh).material as THREE.Material;
    clonedHandle!.dispose();
    expect(clonedMat.customProgramCacheKey()).not.toContain("ra-eyes-v1");
    expect(getRealisticEyesHandle(dstActor)).toBeUndefined();
  });

  test("matchSkinTone respects flipY and dyeTop honors custom zone predicate", () => {
    const makeCanvas = () => {
      const pixels = new Uint8ClampedArray(16 * 16 * 4);
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const i = (y * 16 + x) * 4;
          if (y < 4) {
            pixels[i] = 220;
            pixels[i + 1] = 170;
            pixels[i + 2] = 140;
          } else {
            pixels[i] = 20;
            pixels[i + 1] = 40;
            pixels[i + 2] = 180;
          }
          pixels[i + 3] = 255;
        }
      }
      return {
        pixels,
        canvas: {
          width: 16,
          height: 16,
          getContext: () => ({
            drawImage: () => {},
            getImageData: () => ({ data: pixels }),
            putImageData: () => {},
          }),
        },
      };
    };

    const headGeo = new THREE.BufferGeometry();
    headGeo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    headGeo.setAttribute("uv", new THREE.Float32BufferAttribute([0.5, 0.9, 0.5, 0.9, 0.5, 0.9], 2));
    const headTex = new THREE.Texture({ width: 16, height: 16 } as unknown as HTMLImageElement);
    headTex.flipY = true;
    const bodyTex = new THREE.Texture({ width: 16, height: 16 } as unknown as HTMLImageElement);
    const root = new THREE.Group().add(
      new THREE.Mesh(headGeo, new THREE.MeshStandardMaterial({ name: "a_head", map: headTex })),
      new THREE.Mesh(headGeo.clone(), new THREE.MeshStandardMaterial({ name: "a_body", map: bodyTex })),
    );
    expect(matchSkinTone(root, { createCanvas: () => makeCanvas().canvas })).toBe(1);

    const dyeCanvas = makeCanvas();
    expect(
      dyeTop(root, {
        top: [10, 200, 10],
        zone: (u) => (u < 0.5 ? "top" : "skip"),
        createCanvas: () => dyeCanvas.canvas,
      }),
    ).toBe(1);
    expect(dyeCanvas.pixels[1]!).toBeGreaterThan(dyeCanvas.pixels[0]!);
  });

  test("clipFacts handles Pelvis track, meter-scale UAL1 clip, initial-yaw facing, and restores rig transforms", () => {
    const rig = new THREE.Group();
    const pelvis = new THREE.Bone();
    pelvis.name = "Bip01 Pelvis";
    pelvis.position.set(0, 0.95, 0);
    const head = new THREE.Bone();
    head.name = "Bip01 Head";
    head.position.set(0, 0.65, 0);
    pelvis.add(head);
    rig.add(pelvis);

    const yaw90 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const clip = new THREE.AnimationClip("ual_walk", 1, [
      new THREE.VectorKeyframeTrack("Bip01 Pelvis.position", [0, 1], [0, 0.95, 0, 1.2, 0.95, 0]),
      new THREE.QuaternionKeyframeTrack("Bip01 Pelvis.quaternion", [0, 1], [...yaw90.toArray(), ...yaw90.toArray()]),
    ]);

    const facts = clipFacts(clip, rig);
    expect(facts.moves).toBe("forward");
    expect(facts.speed).toBeCloseTo(1.2, 2);
    expect(facts.from).toBe("stand");
    expect(facts.to).toBe("stand");
    expect(pelvis.position.x).toBeCloseTo(0, 6);
    expect(pelvis.position.y).toBeCloseTo(0.95, 6);
  });

  test("openHand updates world matrices across all finger bones", () => {
    const root = new THREE.Group();
    const hand = new THREE.Bone();
    hand.name = "mixamorigLeftHand";
    const idx1 = new THREE.Bone();
    idx1.name = "mixamorigLeftHandIndex1";
    const mid2 = new THREE.Bone();
    mid2.name = "mixamorigLeftHandMiddle2";
    mid2.position.set(0.05, 0, 0);
    hand.add(idx1, mid2);
    root.add(hand);
    root.updateMatrixWorld(true);
    const skel = new THREE.Skeleton([hand, idx1, mid2]);
    const mesh = new THREE.SkinnedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
    mesh.bind(skel);
    root.add(mesh);

    const open = openHand(root, "Left", ["Middle"]);
    mid2.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), 1.0);
    mid2.updateMatrixWorld(true);
    open(1);
    expect(mid2.quaternion.angleTo(new THREE.Quaternion())).toBeLessThan(1e-5);
  });
});
