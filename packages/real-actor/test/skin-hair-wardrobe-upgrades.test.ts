import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { addGrin } from "../src/expressions";
import { setFace } from "../src/face";
import { combHair, dullScalp, frayRoots, mattePaintedHair } from "../src/hair";
import {
  applyRealisticSkin,
  type AtlasCanvasLike,
  bakeSkinCurvature,
  darkenEyeIrises,
} from "../src/skin";
import {
  createSkinnedWound,
  drapeLap,
  drawStitching,
  dropHems,
  fitCollar,
  fitTracker,
  matchSkinTone,
  roundOffGeometry,
  subdividePhong,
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

function buildSkinnedCharacter() {
  const root = new THREE.Group();
  root.name = "Char";
  const hips = makeBone("mixamorigHips", [0, 1, 0], root);
  const spine = makeBone("mixamorigSpine", [0, 0.12, 0], hips);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.14, 0], spine);
  const spine2 = makeBone("mixamorigSpine2", [0, 0.14, 0], spine1);
  const neck = makeBone("mixamorigNeck", [0, 0.12, 0], spine2);
  const head = makeBone("mixamorigHead", [0, 0.08, 0], neck);

  for (const [side, dir] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const upLeg = makeBone(`mixamorig${side}UpLeg`, [0.1 * dir, -0.05, 0], hips);
    const leg = makeBone(`mixamorig${side}Leg`, [0, -0.45, 0], upLeg);
    makeBone(`mixamorig${side}Foot`, [0, -0.45, 0], leg);
  }

  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();

  const bodyGeo = new THREE.CylinderGeometry(0.18, 0.18, 1.4, 16, 10);
  bodyGeo.translate(0, 0.85, 0);
  const pos = bodyGeo.getAttribute("position");
  const uv = bodyGeo.getAttribute("uv");
  const si = new Uint16Array(pos.count * 4);
  const sw = new Float32Array(pos.count * 4);
  const spine1Idx = bones.indexOf(spine1);
  const lLegIdx = bones.indexOf(root.getObjectByName("mixamorigLeftLeg") as THREE.Bone);
  const rLegIdx = bones.indexOf(root.getObjectByName("mixamorigRightLeg") as THREE.Bone);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const x = pos.getX(i);
    if (y < 0.7) {
      si[i * 4] = x >= 0 ? lLegIdx : rLegIdx;
      uv.setXY(i, x >= 0 ? 0.15 : 0.85, Math.max(0.05, (y - 0.15) * 0.5));
    } else {
      si[i * 4] = spine1Idx;
      uv.setXY(i, 0.5, Math.min(0.85, 0.45 + (y - 0.7) * 0.4));
    }
    sw[i * 4] = 1;
  }
  bodyGeo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  bodyGeo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  const bodyMesh = new THREE.SkinnedMesh(
    bodyGeo,
    new THREE.MeshStandardMaterial({ name: "hero_body", color: 0x334455 }),
  );
  bodyMesh.bind(skeleton);
  root.add(bodyMesh);

  const headGeo = new THREE.SphereGeometry(0.11, 12, 8);
  headGeo.translate(0, 1.62, 0);
  const hPos = headGeo.getAttribute("position");
  const hSi = new Uint16Array(hPos.count * 4);
  const hSw = new Float32Array(hPos.count * 4);
  const headIdx = bones.indexOf(head);
  for (let i = 0; i < hPos.count; i++) {
    hSi[i * 4] = headIdx;
    hSw[i * 4] = 1;
  }
  headGeo.setAttribute("skinIndex", new THREE.BufferAttribute(hSi, 4));
  headGeo.setAttribute("skinWeight", new THREE.BufferAttribute(hSw, 4));
  const headMesh = new THREE.SkinnedMesh(
    headGeo,
    new THREE.MeshStandardMaterial({ name: "hero_head", color: 0xd9a88e }),
  );
  headMesh.bind(skeleton);
  root.add(headMesh);
  root.updateMatrixWorld(true);

  return { root, neck, bodyMesh, headMesh };
}

function makeSolidAtlasCanvas(w: number, h: number, rgba: readonly [number, number, number, number]) {
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = rgba[0];
    pixels[i + 1] = rgba[1];
    pixels[i + 2] = rgba[2];
    pixels[i + 3] = rgba[3];
  }
  const canvas: AtlasCanvasLike = {
    width: w,
    height: h,
    getContext: () => ({
      drawImage: () => {},
      getImageData: () => ({ data: pixels }),
      putImageData: () => {},
    }),
  };
  return { pixels, canvas };
}

describe("skin and hair upgrades", () => {
  test("applyRealisticSkin bakes smooth vertex curvature avoiding fwidth cheek faceting and darkenEyeIrises isolates TextureSource", () => {
    const actor = buildSkinnedCharacter();
    const handle = applyRealisticSkin(actor.root);
    const curvAttr = actor.headMesh.geometry.getAttribute("aSkinCurvature");
    expect(curvAttr).toBeDefined();
    expect(curvAttr.count).toBe(actor.headMesh.geometry.getAttribute("position").count);
    let maxVal = 0;
    for (let i = 0; i < curvAttr.count; i++) {
      maxVal = Math.max(maxVal, curvAttr.getX(i));
    }
    expect(maxVal).toBeGreaterThan(0.5);

    const mat = actor.headMesh.material as THREE.MeshStandardMaterial;
    const shader = {
      vertexShader: "#include <common>\n#include <project_vertex>",
      fragmentShader:
        "#include <common>\n#include <lights_physical_pars_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>",
      uniforms: {} as Record<string, { value: unknown }>,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    mat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.uniforms.uSkinUseVertexCurvature?.value).toBe(1);
    handle.setCurvatureMode("screen");
    expect(shader.uniforms.uSkinUseVertexCurvature?.value).toBe(0);
    handle.dispose();

    expect(bakeSkinCurvature(new THREE.Mesh(new THREE.BufferGeometry()))).toBe(false);

    const origTex = new THREE.Texture({ width: 64, height: 64 } as unknown as HTMLImageElement);
    const origSource = origTex.source;
    const headA = new THREE.Mesh(
      new THREE.BoxGeometry(),
      new THREE.MeshStandardMaterial({ name: "m_head", map: origTex }),
    );
    const cMock = makeSolidAtlasCanvas(64, 64, [200, 180, 170, 255]);
    expect(darkenEyeIrises(headA, { createCanvas: () => cMock.canvas })).toBe(1);
    const nextTex = (headA.material as THREE.MeshStandardMaterial).map!;
    expect(nextTex.source).not.toBe(origSource);
    const irisPixelIdx = (Math.floor(0.932 * 64) * 64 + Math.floor(0.2633 * 64)) * 4;
    expect(cMock.pixels[irisPixelIdx]!).toBeLessThan(120);
  });

  test("mattePaintedHair, combHair, dullScalp, and frayRoots patch materials and feather hair opacity", () => {
    const headGeo = new THREE.SphereGeometry(0.11, 10, 8);
    headGeo.translate(0, 1.62, 0);
    const headMat = new THREE.MeshStandardMaterial({ name: "m01_head", map: new THREE.Texture() });
    const hairTex = new THREE.Texture({ width: 64, height: 64 } as unknown as HTMLImageElement);
    const hairMat = new THREE.MeshStandardMaterial({ name: "m01_opacity", map: hairTex });
    const root = new THREE.Group().add(
      new THREE.Mesh(headGeo, headMat),
      new THREE.Mesh(new THREE.PlaneGeometry(), hairMat),
    );

    const mHandle = mattePaintedHair(root);
    const cHandle = combHair(root);
    const dHandle = dullScalp(root);
    expect(dHandle.meshes.length).toBe(1);
    expect(headGeo.getAttribute("scalp")).toBeDefined();
    expect(headMat.customProgramCacheKey()).toContain("ra-painted-hair-v1");
    expect(headMat.customProgramCacheKey()).toContain("ra-comb-hair-v1");
    expect(headMat.customProgramCacheKey()).toContain("ra-dull-scalp-v1");

    const hairCanvas = makeSolidAtlasCanvas(64, 64, [200, 200, 200, 255]);
    expect(frayRoots(root, { createCanvas: () => hairCanvas.canvas })).toBe(1);
    const nextHairMat = (root.children[1] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(nextHairMat.map!.source).not.toBe(hairTex.source);
    const frayedIdx = (Math.floor(0.4 * 64) * 64 + Math.floor(0.44 * 64)) * 4 + 3;
    expect(hairCanvas.pixels[frayedIdx]).toBe(0);

    mHandle.dispose();
    cHandle.dispose();
    dHandle.dispose();
  });
});

describe("wardrobe and expressions upgrades", () => {
  test("taperLegs, dropHems, drawStitching, drapeLap, matchSkinTone, roundOffGeometry, subdividePhong, fitCollar, fitTracker, and createSkinnedWound", () => {
    const actor = buildSkinnedCharacter();
    const origVerts = actor.bodyMesh.geometry.getAttribute("position").count;
    const origIndexCount = actor.bodyMesh.geometry.index!.count;

    taperLegs(actor.root);
    expect(actor.bodyMesh.geometry.getAttribute("position").count).toBe(origVerts);

    dropHems(actor.root, 0.45);
    expect(actor.bodyMesh.geometry.index!.count).toBeLessThan(origIndexCount);

    const stitch = drawStitching(0.5 + 0.083, 0.665 - 0.2 * 0.052);
    expect(stitch.brass).toBeGreaterThan(0.5);

    drapeLap(actor.root);
    expect(actor.bodyMesh.geometry.getAttribute("position").count).toBe(origVerts);

    const headCanvas = makeSolidAtlasCanvas(16, 16, [220, 140, 110, 255]);
    const bodyCanvas = makeSolidAtlasCanvas(16, 16, [180, 120, 95, 255]);
    (actor.headMesh.material as THREE.MeshStandardMaterial).map = new THREE.Texture({
      width: 16,
      height: 16,
    } as unknown as HTMLImageElement);
    (actor.bodyMesh.material as THREE.MeshStandardMaterial).map = new THREE.Texture({
      width: 16,
      height: 16,
    } as unknown as HTMLImageElement);
    let callIdx = 0;
    const matched = matchSkinTone(actor.root, {
      createCanvas: () => (callIdx++ === 0 ? headCanvas.canvas : bodyCanvas.canvas),
    });
    expect(matched).toBe(1);

    const beforeTri = actor.bodyMesh.geometry.index!.count;
    roundOffGeometry(actor.bodyMesh);
    expect(actor.bodyMesh.geometry.index!.count).toBe(beforeTri * 4);
    subdividePhong(actor.headMesh, 1, () => 0.002);
    expect(actor.headMesh.geometry.index!.count).toBeGreaterThan(100);

    const collar = fitCollar(actor.root, {
      createCanvas: () => makeSolidAtlasCanvas(64, 64, [128, 128, 128, 255]).canvas,
    });
    expect(collar.parent).toBe(actor.neck);
    const tracker = fitTracker(actor.root, {
      createCanvas: () => makeSolidAtlasCanvas(64, 64, [128, 128, 128, 255]).canvas,
    });
    expect(tracker.getObjectByName("Tracker lamp")).toBeDefined();

    const woundActor = buildSkinnedCharacter();
    const wound = createSkinnedWound(woundActor.root, {
      from: new THREE.Vector3(0, 1.05, 0.6),
      way: new THREE.Vector3(0, 0, -1),
      radius: 0.025,
      materialMatch: /_body$/,
    });
    expect(wound.mesh).toBeInstanceOf(THREE.SkinnedMesh);
    expect(wound.mesh.skeleton).toBe(woundActor.bodyMesh.skeleton);
    wound.show(0);
    expect(wound.mesh.visible).toBe(false);
    wound.show(1.5);
    expect(wound.mesh.visible).toBe(true);
    wound.dispose();
  });

  test("addGrin is idempotent on shared BufferGeometry", () => {
    const sharedGeo = new THREE.SphereGeometry(0.11, 10, 8);
    sharedGeo.translate(0, 0.81, 0);
    const pos = sharedGeo.getAttribute("position");
    const smileL = new Float32Array(pos.count * 3);
    const smileR = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      if (pos.getZ(i) > 0.05) {
        smileL[i * 3 + 1] = 0.008;
        smileR[i * 3 + 1] = 0.008;
      }
    }
    sharedGeo.morphTargetsRelative = true;
    sharedGeo.morphAttributes.position = [
      new THREE.BufferAttribute(smileL, 3),
      new THREE.BufferAttribute(smileR, 3),
    ];

    const meshA = new THREE.SkinnedMesh(sharedGeo, new THREE.MeshStandardMaterial());
    meshA.morphTargetDictionary = { mouthSmileLeft: 0, mouthSmileRight: 1 };
    meshA.morphTargetInfluences = [0, 0];
    const meshB = new THREE.SkinnedMesh(sharedGeo, new THREE.MeshStandardMaterial());
    meshB.morphTargetDictionary = { mouthSmileLeft: 0, mouthSmileRight: 1 };
    meshB.morphTargetInfluences = [0, 0];

    expect(addGrin(meshA)).toBe(1);
    expect(addGrin(meshB)).toBe(1);
    expect(sharedGeo.morphAttributes.position.length).toBe(3);
    expect(meshA.morphTargetDictionary.grin).toBe(2);
    expect(meshB.morphTargetDictionary.grin).toBe(2);

    const group = new THREE.Group().add(meshA);
    setFace(group, { grin: 0.75 });
    expect(meshA.morphTargetInfluences[2]).toBeCloseTo(0.75, 5);
  });

  test("applyRealisticSkin clone preserves shader hooks cleanly without sharing hook chains", () => {
    const baseMat = new THREE.MeshStandardMaterial({ name: "hero_head", color: 0xd9a88e });
    const skinHandle = applyRealisticSkin(baseMat);
    const clonedMat = baseMat.clone();
    expect(clonedMat.customProgramCacheKey()).toContain("ra-skin-v1");
    expect("skin" in clonedMat.userData).toBe(false);

    const hairMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), clonedMat);
    expect(() => mattePaintedHair(hairMesh, { materialMatch: /hero_head/ })).not.toThrow();
    expect(clonedMat.customProgramCacheKey()).toContain("ra-painted-hair-v1");
    expect(baseMat.customProgramCacheKey()).not.toContain("ra-painted-hair-v1");

    skinHandle.dispose();
    expect(Object.prototype.hasOwnProperty.call(baseMat, "clone")).toBe(false);
    expect(baseMat.customProgramCacheKey()).not.toContain("ra-skin-v1");
    expect(clonedMat.customProgramCacheKey()).toContain("ra-skin-v1");
  });

  test("dullScalp assigns identical scalp weights regardless of world rotation and offset", () => {
    const charZero = buildSkinnedCharacter();
    const charRotated = buildSkinnedCharacter();
    charRotated.root.position.set(5, -2, 3);
    charRotated.root.rotation.set(0, Math.PI, 0);
    charRotated.root.updateMatrixWorld(true);

    const h0 = dullScalp(charZero.root);
    const h1 = dullScalp(charRotated.root);
    const s0 = charZero.headMesh.geometry.getAttribute("scalp") as THREE.BufferAttribute;
    const s1 = charRotated.headMesh.geometry.getAttribute("scalp") as THREE.BufferAttribute;
    expect(s0.count).toBe(s1.count);
    for (let i = 0; i < s0.count; i++) {
      expect(s1.getX(i)).toBeCloseTo(s0.getX(i), 5);
    }
    h0.dispose();
    h1.dispose();
  });
});
