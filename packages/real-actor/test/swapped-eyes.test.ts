import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { pupilOf, ROCKETBOX_PUPIL_UV, swapRealisticEyes } from "../src/eyes";

interface EyeRigOptions {
  armatureScale?: number;
  withEyeBones?: boolean;
  eyeBoneRotZ90?: boolean;
  headEyeTriangleZ?: number;
  headEyeTriangleX?: number;
  withMhEyes?: boolean;
}

function makeEyeRig(name = "EyeTestHuman", opts: EyeRigOptions = {}) {
  const person = new THREE.Group();
  person.name = name;
  const s = opts.armatureScale ?? 1;
  const inv = 1 / s;

  const armature = new THREE.Group();
  armature.name = "Armature";
  armature.scale.setScalar(s);
  person.add(armature);

  const mkBone = (boneName: string, x: number, y: number, z: number, parent: THREE.Object3D) => {
    const b = new THREE.Bone();
    b.name = `mixamorig${boneName}`;
    b.position.set(x * inv, y * inv, z * inv);
    parent.add(b);
    return b;
  };

  const hips = mkBone("Hips", 0, 0.95, 0, armature);
  const spine = mkBone("Spine", 0, 0.1, 0, hips);
  const spine1 = mkBone("Spine1", 0, 0.15, 0, spine);
  const spine2 = mkBone("Spine2", 0, 0.15, 0, spine1);
  const neck = mkBone("Neck", 0, 0.18, 0, spine2);
  const head = mkBone("Head", 0, 0.12, 0, neck);

  let leftEye: THREE.Bone | undefined;
  let rightEye: THREE.Bone | undefined;
  if (opts.withEyeBones ?? true) {
    leftEye = mkBone("LeftEye", 0.032, 0.06, 0.075, head);
    rightEye = mkBone("RightEye", -0.032, 0.06, 0.075, head);
    if (opts.eyeBoneRotZ90) {
      leftEye.quaternion.set(0.7071, 0, 0.7071, 0).normalize();
      rightEye.quaternion.set(0.7071, 0, 0.7071, 0).normalize();
    }
  }

  person.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  person.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const headIdx = bones.indexOf(head);

  const headGeo = new THREE.BoxGeometry(0.18, 0.24, 0.18, 2, 2, 2);
  headGeo.translate(0, 1.62, 0);
  const pos = headGeo.getAttribute("position");
  const uv = headGeo.getAttribute("uv");
  const vCount = pos.count;
  const skinIndex = new Uint16Array((vCount + 3) * 4);
  const skinWeight = new Float32Array((vCount + 3) * 4);
  for (let i = 0; i < vCount + 3; i++) {
    skinIndex[i * 4] = headIdx;
    skinWeight[i * 4] = 1;
  }

  const baseIdx = Array.from(headGeo.getIndex()!.array);
  const eyeZ = opts.headEyeTriangleZ ?? 0.09;
  const eyeX = opts.headEyeTriangleX ?? 0.032;
  const eyePositions = new Float32Array(pos.array.length + 9);
  eyePositions.set(pos.array as Float32Array, 0);
  eyePositions.set(
    [eyeX - 0.012, 1.7, eyeZ, eyeX + 0.013, 1.7, eyeZ, eyeX, 1.725, eyeZ],
    pos.array.length,
  );
  const eyeNormals = new Float32Array(headGeo.getAttribute("normal").array.length + 9);
  eyeNormals.set(headGeo.getAttribute("normal").array as Float32Array, 0);
  eyeNormals.set([0, 0, 1, 0, 0, 1, 0, 0, 1], headGeo.getAttribute("normal").array.length);
  const eyeUvs = new Float32Array(uv.array.length + 6);
  eyeUvs.set(uv.array as Float32Array, 0);
  eyeUvs.set([0.24, 0.91, 0.29, 0.91, 0.263, 0.955], uv.array.length);

  headGeo.setAttribute("position", new THREE.BufferAttribute(eyePositions, 3));
  headGeo.setAttribute("normal", new THREE.BufferAttribute(eyeNormals, 3));
  headGeo.setAttribute("uv", new THREE.BufferAttribute(eyeUvs, 2));
  headGeo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  headGeo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
  headGeo.setIndex([...baseIdx, vCount, vCount + 1, vCount + 2]);

  const headMesh = new THREE.SkinnedMesh(
    headGeo,
    new THREE.MeshPhysicalMaterial({ name: "Male_Adult_11_head" }),
  );
  headMesh.name = "HeadMesh";
  headMesh.bind(new THREE.Skeleton(bones), new THREE.Matrix4());
  person.add(headMesh);

  let mhEyeMesh: THREE.Mesh | undefined;
  if (opts.withMhEyes) {
    const leftSph = new THREE.SphereGeometry(0.012, 10, 8);
    leftSph.translate(0.03, 1.71, 0.085);
    const rightSph = new THREE.SphereGeometry(0.012, 10, 8);
    rightSph.translate(-0.03, 1.71, 0.085);
    const lp = leftSph.getAttribute("position").array as Float32Array;
    const rp = rightSph.getAttribute("position").array as Float32Array;
    const mergedPos = new Float32Array(lp.length + rp.length);
    mergedPos.set(lp, 0);
    mergedPos.set(rp, lp.length);
    const eyeGeo = new THREE.BufferGeometry();
    eyeGeo.setAttribute("position", new THREE.BufferAttribute(mergedPos, 3));
    mhEyeMesh = new THREE.Mesh(
      eyeGeo,
      new THREE.MeshStandardMaterial({ name: "Human.high-poly" }),
    );
    mhEyeMesh.userData.MhObjectType = "Eyes";
    person.add(mhEyeMesh);
  }

  return { person, headMesh, head, leftEye, rightEye, mhEyeMesh };
}

describe("pupilOf and swapRealisticEyes", () => {
  test("swapRealisticEyes compensates 0.01-scaled rotated eye bones, metric offset, and head socket mask", () => {
    expect(ROCKETBOX_PUPIL_UV).toEqual([0.263, 0.932]);
    const { person, headMesh, leftEye } = makeEyeRig("RocketboxScaledRig", {
      armatureScale: 0.01,
      withEyeBones: true,
      eyeBoneRotZ90: true,
      headEyeTriangleZ: 0.095,
    });

    const nativePupil = pupilOf(person, "Left");
    expect(leftEye).toBeDefined();
    expect(nativePupil.parent).toBe(leftEye!);
    const nativeWorld = nativePupil.getWorldPosition(new THREE.Vector3());
    expect(nativeWorld.z).toBeCloseTo(0.095, 3);

    const swapped = swapRealisticEyes(person, {
      radius: 0.012,
      iris: "#3a2a1c",
      catchlight: 0.75,
      offset: [0.001, 0.002, 0.003],
      eyelids: { color: "#8c644c", upper: 0.28, lower: 0.2 },
    });
    person.updateMatrixWorld(true);

    const eyeSize = new THREE.Box3().setFromObject(swapped.left!.eye).getSize(new THREE.Vector3());
    expect(eyeSize.x).toBeCloseTo(0.024, 3);
    expect(eyeSize.y).toBeCloseTo(0.024, 3);
    expect(eyeSize.z).toBeCloseTo(0.024, 3);

    const swappedMarkerWorld = pupilOf(person, "Left").getWorldPosition(new THREE.Vector3());
    expect(swappedMarkerWorld.x).toBeCloseTo(nativeWorld.x + 0.001, 4);
    expect(swappedMarkerWorld.y).toBeCloseTo(nativeWorld.y + 0.002, 4);
    expect(swappedMarkerWorld.z).toBeCloseTo(nativeWorld.z - 0.0005 + 0.003, 4);

    swapped.setCatchlight(1);
    expect(swapped.right!.catchlight.value).toBe(1);
    swapped.setBlink(0.9, 0.2);
    expect(swapped.left!.lids!.group.children[0]!.rotation.x).toBeCloseTo(0.35, 2);

    const headMat = headMesh.material as THREE.Material;
    expect(headMat.customProgramCacheKey?.()).toContain("ra-eye-socket-mask");

    swapped.dispose();
    expect(swapped.left!.group.parent).toBeNull();
    expect(headMat.customProgramCacheKey?.() ?? "").not.toContain("ra-eye-socket-mask");
  });

  test("swapRealisticEyes and pupilOf support MakeHuman boneless-eye rigs via Head bone", () => {
    const { person, head, mhEyeMesh } = makeEyeRig("MakeHumanRig", {
      withEyeBones: false,
      withMhEyes: true,
    });

    const nativeLeft = pupilOf(person, "Left");
    const nativeRight = pupilOf(person, "Right");
    expect(nativeLeft.parent).toBe(head);
    expect(nativeRight.parent).toBe(head);
    expect(nativeLeft.getWorldPosition(new THREE.Vector3()).x).toBeGreaterThan(0.02);
    expect(nativeRight.getWorldPosition(new THREE.Vector3()).x).toBeLessThan(-0.02);

    const swapped = swapRealisticEyes(person, {
      radius: 0.012,
      eyelids: true,
    });
    expect(mhEyeMesh!.visible).toBe(false);
    expect(swapped.left!.bone).toBe(head);
    expect(swapped.right!.bone).toBe(head);

    const afterLeft = pupilOf(person, "Left").getWorldPosition(new THREE.Vector3());
    const afterRight = pupilOf(person, "Right").getWorldPosition(new THREE.Vector3());
    expect(afterLeft.x).toBeCloseTo(0.03, 3);
    expect(afterRight.x).toBeCloseTo(-0.03, 3);
    expect(afterLeft.z).toBeCloseTo(0.085 + 0.012, 3);

    swapped.dispose();
    expect(mhEyeMesh!.visible).toBe(true);
    expect(head.userData.raSwappedPupilMarkerLeft).toBeUndefined();
    expect(head.userData.raSwappedPupilMarkerRight).toBeUndefined();
  });

  test("pupilOf rejects out-of-range head UV hits when no isEyeMesh exists", () => {
    const { person } = makeEyeRig("FarUvRig", {
      withEyeBones: true,
      headEyeTriangleX: 0.35,
      headEyeTriangleZ: 0.4,
    });
    expect(() => pupilOf(person, "Left")).toThrow(/has no pupil near its Left eye/);
  });

  test("swapRealisticEyes defaults to human off-white sclera, bounded iris, dark pupil, and opt-in animal mode", () => {
    const readTexel = (tex: THREE.Texture, u: number, v: number): [number, number, number] => {
      if (tex instanceof THREE.DataTexture) {
        const img = tex.image as { width: number; height: number; data: Uint8Array };
        const x = Math.min(img.width - 1, Math.max(0, Math.floor(u * img.width)));
        const y = Math.min(img.height - 1, Math.max(0, Math.floor(v * img.height)));
        const i = (y * img.width + x) * 4;
        return [img.data[i]!, img.data[i + 1]!, img.data[i + 2]!];
      }
      const canvas = tex.source?.data as OffscreenCanvas | HTMLCanvasElement;
      const pen = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
      const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(u * canvas.width)));
      const y = Math.min(canvas.height - 1, Math.max(0, Math.floor(v * canvas.height)));
      const d = pen.getImageData(x, y, 1, 1).data;
      return [d[0]!, d[1]!, d[2]!];
    };

    const { person } = makeEyeRig("HumanEyeStyleRig");
    const human = swapRealisticEyes(person, { createCanvas: () => null });
    expect(human.left!.lids).toBeUndefined();
    const humanMat = human.left!.eye.material as THREE.MeshPhysicalMaterial;
    expect(humanMat.envMapIntensity).toBeCloseTo(0.18, 3);
    const center = readTexel(humanMat.map!, 0.5, 0.5);
    const irisPx = readTexel(humanMat.map!, 0.5 + 0.28 * 0.5, 0.5);
    const scleraPx = readTexel(humanMat.map!, 0.5 + 0.72 * 0.5, 0.5);
    expect(Math.max(...center)).toBeLessThan(20);
    expect(irisPx[0]).toBeGreaterThan(irisPx[2]);
    expect(scleraPx[0]).toBeGreaterThan(175);
    expect(scleraPx[1]).toBeGreaterThan(165);
    expect(scleraPx[2]).toBeGreaterThan(155);
    human.dispose();

    const animal = swapRealisticEyes(person, { style: "animal", createCanvas: () => null });
    const animalMat = animal.left!.eye.material as THREE.MeshPhysicalMaterial;
    expect(animalMat.envMapIntensity).toBeCloseTo(0.7, 3);
    const outerAnimal = readTexel(animalMat.map!, 0.98, 0.5);
    expect(Math.max(...outerAnimal)).toBeLessThan(25);
    animal.dispose();
  });

  test("swapRealisticEyes keeps eye upright when Head bone local +Y points forward and sets 0.062 mask", () => {
    const { person, head, headMesh, leftEye } = makeEyeRig("RocketboxHeadAxisRig", {
      withEyeBones: true,
      headEyeTriangleX: 0.034,
      headEyeTriangleZ: 0.093,
    });
    head.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    head.updateMatrixWorld(true);
    headMesh.skeleton.calculateInverses();
    const localEye = head.worldToLocal(new THREE.Vector3(0.032, 1.71, 0.075));
    leftEye!.position.copy(localEye);
    person.updateMatrixWorld(true);

    const swapped = swapRealisticEyes(person, { createCanvas: () => null });
    person.updateMatrixWorld(true);
    const eyeUp = new THREE.Vector3(0, 1, 0).applyQuaternion(
      swapped.left!.eye.getWorldQuaternion(new THREE.Quaternion()),
    );
    expect(eyeUp.y).toBeGreaterThan(0.95);
    expect((headMesh.material as THREE.Material).customProgramCacheKey?.()).toContain("0.06200");
    swapped.dispose();
  });
});
