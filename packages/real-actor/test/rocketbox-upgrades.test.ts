import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import {
  restoreMixerBones,
  snapshotMixerBones,
  stripTravel,
  walkInPlace,
} from "../src/clips";
import {
  blendExpressions,
  clampMakeHumanMouth,
  composeFace,
  MAKEHUMAN_MAX_JAW_OPEN,
  MAKEHUMAN_MAX_MOUTH_COMBINED,
} from "../src/expressions";
import { configureHairTransparency, groomHair } from "../src/hair";
import { capPersonTextures, dedupPersonTextures, dressPerson, leanFace } from "../src/person";
import { applyFaceGloss, applyRealisticSkin, createFaceGlossMap } from "../src/skin";
import {
  createSkinnedShell,
  dyeClothTexel,
  dyeTop,
  fatten,
  paintClothes,
  swapHead,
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

function buildRig(opts: { bip01?: boolean; name?: string; faceOffset?: number } = {}) {
  const s = opts.bip01 ? 0.01 : 1;
  const inv = 1 / s;
  const root = new THREE.Group();
  root.name = opts.name ?? "Actor";

  let parent: THREE.Object3D = root;
  if (opts.bip01) {
    const bip = new THREE.Group();
    bip.name = "Bip01";
    bip.rotation.x = -Math.PI / 2;
    bip.scale.setScalar(s);
    root.add(bip);
    parent = bip;
  }

  const hips = makeBone("mixamorigHips", [0, 1 * inv, 0], parent);
  if (opts.bip01) {
    hips.position.set(0, 0, 1 * inv);
    hips.rotation.x = Math.PI / 2;
  }
  const spine = makeBone("mixamorigSpine", [0, 0.12 * inv, 0], hips);
  const spine1 = makeBone("mixamorigSpine1", [0, 0.14 * inv, 0], spine);
  const spine2 = makeBone("mixamorigSpine2", [0, 0.14 * inv, 0], spine1);
  const neck = makeBone("mixamorigNeck", [0, 0.12 * inv, 0], spine2);
  const head = makeBone("mixamorigHead", [0, 0.08 * inv, 0], neck);
  const jaw = makeBone("mixamorigJaw", [0, (0.01 + (opts.faceOffset ?? 0)) * inv, 0.06 * inv], head);

  for (const [side, dir] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const shoulder = makeBone(`mixamorig${side}Shoulder`, [0.06 * dir * inv, 0.08 * inv, 0], spine2);
    const arm = makeBone(`mixamorig${side}Arm`, [0.14 * dir * inv, 0, 0], shoulder);
    const fore = makeBone(`mixamorig${side}ForeArm`, [0.28 * dir * inv, 0, 0], arm);
    makeBone(`mixamorig${side}Hand`, [0.24 * dir * inv, 0, 0], fore);
    const upLeg = makeBone(`mixamorig${side}UpLeg`, [0.1 * dir * inv, -0.05 * inv, 0], hips);
    const leg = makeBone(`mixamorig${side}Leg`, [0, -0.45 * inv, 0], upLeg);
    makeBone(`mixamorig${side}Foot`, [0, -0.45 * inv, 0], leg);
  }

  root.updateMatrixWorld(true);
  const bones: THREE.Bone[] = [];
  root.traverse((o) => {
    if (o instanceof THREE.Bone) bones.push(o);
  });
  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();

  const bodyGeo = new THREE.CylinderGeometry(0.16, 0.16, 1.4, 12, 8);
  bodyGeo.translate(0, 0.9, 0);
  const posAttr = bodyGeo.getAttribute("position");
  const skinI = new Uint16Array(posAttr.count * 4);
  const skinW = new Float32Array(posAttr.count * 4);
  const spineIdx = bones.indexOf(spine1);
  for (let i = 0; i < posAttr.count; i++) {
    skinI[i * 4] = spineIdx;
    skinW[i * 4] = 1;
  }
  bodyGeo.setAttribute("skinIndex", new THREE.BufferAttribute(skinI, 4));
  bodyGeo.setAttribute("skinWeight", new THREE.BufferAttribute(skinW, 4));
  const bodyMesh = new THREE.SkinnedMesh(
    bodyGeo,
    new THREE.MeshStandardMaterial({ name: "hero_body" }),
  );
  bodyMesh.bind(skeleton);
  root.add(bodyMesh);

  const headGeo = new THREE.SphereGeometry(0.11, 8, 6);
  headGeo.translate(0, 1.62, 0);
  const hPos = headGeo.getAttribute("position");
  const hSkinI = new Uint16Array(hPos.count * 4);
  const hSkinW = new Float32Array(hPos.count * 4);
  const headIdx = bones.indexOf(head);
  for (let i = 0; i < hPos.count; i++) {
    hSkinI[i * 4] = headIdx;
    hSkinW[i * 4] = 1;
  }
  headGeo.setAttribute("skinIndex", new THREE.BufferAttribute(hSkinI, 4));
  headGeo.setAttribute("skinWeight", new THREE.BufferAttribute(hSkinW, 4));
  const headMesh = new THREE.SkinnedMesh(
    headGeo,
    new THREE.MeshStandardMaterial({ name: "hero_head" }),
  );
  headMesh.bind(skeleton);
  root.add(headMesh);
  root.updateMatrixWorld(true);

  return { root, head, jaw, bodyMesh };
}

describe("Rocketbox realism, hair, skin, and person optimizations", () => {
  test("separates Rocketbox *_body from face skin, applies gentle face-only SSS, skips hair shader by default, and defaults cutout to alphaTest 0.55", () => {
    const rb = new THREE.Group();
    const bodyMat = new THREE.MeshPhysicalMaterial({ name: "m06_body", roughness: 0.3 });
    const headMat = new THREE.MeshPhysicalMaterial({ name: "m06_head", roughness: 0.3 });
    const opacityMat = new THREE.MeshPhysicalMaterial({
      name: "m06_opacity",
      roughness: 0.25,
      transparent: true,
    });
    rb.add(
      new THREE.Mesh(new THREE.BoxGeometry(), bodyMat),
      new THREE.Mesh(new THREE.SphereGeometry(), headMat),
      new THREE.Mesh(new THREE.PlaneGeometry(), opacityMat),
    );

    dressPerson(rb);

    expect(bodyMat.roughness).toBeGreaterThanOrEqual(0.82);
    expect(headMat.roughness).toBeGreaterThanOrEqual(0.58);
    expect(headMat.roughness).toBeLessThan(0.82);
    expect(bodyMat.customProgramCacheKey()).not.toContain("ra-skin-v1");
    expect(headMat.customProgramCacheKey()).toContain("ra-skin-v1");
    expect(opacityMat.customProgramCacheKey()).not.toContain("ra-hair-v1");
    expect(opacityMat.alphaTest).toBeCloseTo(0.55, 5);
    expect(opacityMat.alphaToCoverage).toBe(false);
    expect(opacityMat.alphaHash).toBe(false);

    const capturedUniforms: Record<string, { value: unknown }> = {};
    headMat.onBeforeCompile(
      {
        vertexShader: "#include <common>\n#include <project_vertex>",
        fragmentShader:
          "#include <common>\n#include <lights_physical_pars_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>",
        uniforms: capturedUniforms,
      } as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    expect(capturedUniforms.uSkinSssStrength?.value).toBeCloseTo(0.22, 5);
    expect(capturedUniforms.uSkinPoreStrength?.value).toBe(0);
    expect(capturedUniforms.uSkinTranslucency?.value).toBeCloseTo(0.12, 5);

    const optIn = new THREE.Group();
    const optHairMat = new THREE.MeshPhysicalMaterial({ name: "m06_opacity", transparent: true });
    optIn.add(new THREE.Mesh(new THREE.PlaneGeometry(), optHairMat));
    dressPerson(optIn, { realism: { hair: true }, cutoutMode: "alphaToCoverage" });
    expect(optHairMat.customProgramCacheKey()).toContain("ra-hair-v1");
    expect(optHairMat.alphaToCoverage).toBe(true);
  });

  test("applyRealisticSkin and dressPerson treat char_body_skin as skin while keeping m001_body as cloth", () => {
    const rb = new THREE.Group();
    const clothBodyMat = new THREE.MeshPhysicalMaterial({ name: "m001_body", roughness: 0.3 });
    const skinBodyMat = new THREE.MeshPhysicalMaterial({ name: "char_body_skin", roughness: 0.3 });
    const headMat = new THREE.MeshPhysicalMaterial({ name: "Male_Adult_06_head", roughness: 0.3 });
    rb.add(
      new THREE.Mesh(new THREE.BufferGeometry(), clothBodyMat),
      new THREE.Mesh(new THREE.BufferGeometry(), skinBodyMat),
      new THREE.Mesh(new THREE.BufferGeometry(), headMat),
    );
    const handle = applyRealisticSkin(rb);
    expect(handle.materials).toEqual([skinBodyMat, headMat]);
    handle.dispose();

    const dressed = new THREE.Group();
    const dressCloth = new THREE.MeshPhysicalMaterial({ name: "m001_body", roughness: 0.3 });
    const dressSkinBody = new THREE.MeshPhysicalMaterial({ name: "char_body_skin", roughness: 0.3 });
    dressed.add(
      new THREE.Mesh(new THREE.BufferGeometry(), dressCloth),
      new THREE.Mesh(new THREE.BufferGeometry(), dressSkinBody),
    );
    dressPerson(dressed);
    expect(dressCloth.roughness).toBeGreaterThanOrEqual(0.82);
    expect(dressCloth.customProgramCacheKey()).not.toContain("ra-skin-v1");
    expect(dressSkinBody.roughness).toBeGreaterThanOrEqual(0.58);
    expect(dressSkinBody.roughness).toBeLessThan(0.82);
    expect(dressSkinBody.customProgramCacheKey()).toContain("ra-skin-v1");
  });

  test("capPersonTextures skips DataTexture and CompressedTexture cleanly without throwing", () => {
    const dataBytes = new Uint8Array(8 * 8 * 4).fill(180);
    const dataTex = new THREE.DataTexture(dataBytes, 8, 8, THREE.RGBAFormat);
    const compBytes = new Uint8Array(64).fill(99);
    const compTex = new THREE.CompressedTexture(
      [{ data: compBytes as unknown as Uint8Array<ArrayBuffer>, width: 8, height: 8 }],
      8,
      8,
    );
    const mat = new THREE.MeshStandardMaterial({
      name: "char_skin",
      map: dataTex,
      normalMap: compTex,
    });
    const root = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), mat));
    expect(capPersonTextures(root, 4)).toBe(root);
    expect((dataTex.source.data as { data: Uint8Array; width: number }).data).toBe(dataBytes);
    expect((dataTex.source.data as { width: number }).width).toBe(8);
    expect(compTex.mipmaps[0]!.data).toBe(compBytes);
    dataTex.dispose();
    compTex.dispose();
    mat.dispose();
  });

  test("dressPerson grooms Rocketbox hair only for a look that asks for it", () => {
    const hairOf = (look: Parameters<typeof dressPerson>[1]) => {
      const cards = new THREE.Mesh(
        new THREE.BoxGeometry(0.2, 0.2, 0.2),
        new THREE.MeshStandardMaterial({ name: "m014_opacity", transparent: true }),
      );
      dressPerson(new THREE.Group().add(cards), look);
      return cards.material as THREE.MeshStandardMaterial;
    };
    expect(hairOf({}).customProgramCacheKey()).not.toContain("ra-groom-hair-v1");
    const groomed = hairOf({ realism: { groomHair: true } });
    expect(groomed.customProgramCacheKey()).toContain("ra-groom-hair-v1");
    expect(groomed.alphaTest).toBeCloseTo(0.45, 5);
  });

  test("groomHair transfers radial-dome normals, clears bumpMap, preserves faceDirection, and supports alphaTest", () => {
    const hairMat = new THREE.MeshStandardMaterial({
      name: "f01_opacity",
      transparent: true,
      normalMap: new THREE.Texture(),
      bumpMap: new THREE.Texture(),
    });
    expect(configureHairTransparency(hairMat, { mode: "alphaTest" })).toBe("alphaTest");
    expect(hairMat.alphaTest).toBeCloseTo(0.55, 5);
    expect(hairMat.alphaToCoverage).toBe(false);

    const person = new THREE.Group();
    const cards = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), hairMat);
    person.add(cards);
    expect(groomHair(person)).toEqual([cards]);
    const p = new THREE.Vector3().fromBufferAttribute(cards.geometry.getAttribute("position"), 0).normalize();
    const n = new THREE.Vector3().fromBufferAttribute(cards.geometry.getAttribute("normal"), 0);
    expect(p.angleTo(n)).toBeLessThan(1e-4);

    const groomedMat = cards.material as THREE.MeshStandardMaterial;
    expect(groomedMat.normalMap).toBeNull();
    expect(groomedMat.bumpMap).toBeNull();
    expect(groomedMat.customProgramCacheKey()).toContain("ra-groom-hair-v1");
    const shader = {
      vertexShader: "#include <common>",
      fragmentShader: "#include <common>\n#include <normal_fragment_begin>",
      uniforms: {},
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    groomedMat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain("float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;");
    expect(shader.fragmentShader).not.toContain("#include <normal_fragment_begin>");

    const bandMat = new THREE.MeshStandardMaterial({ name: "ribbon" });
    const hairSlot = new THREE.MeshStandardMaterial({ name: "f01_opacity", transparent: true });
    const multiA = new THREE.Mesh(new THREE.BoxGeometry(), [hairSlot, bandMat]);
    const multiB = new THREE.Mesh(new THREE.BoxGeometry(), [bandMat, hairSlot]);
    const multiRoot = new THREE.Group().add(multiA, multiB);
    expect(groomHair(multiRoot).length).toBe(2);
    expect(Array.isArray(multiA.material)).toBe(true);
    expect((multiA.material as THREE.Material[])[1]).toBe(bandMat);
    expect((multiB.material as THREE.Material[])[0]).toBe(bandMat);
    expect((multiB.material as THREE.MeshStandardMaterial[])[1]!.customProgramCacheKey()).toContain("ra-groom-hair-v1");
  });

  test("leanFace drops zero morphs, applyFaceGloss paints skin/eyes/lips, dedupPersonTextures shares sources", () => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    geo.morphAttributes.position = [
      new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3),
      new THREE.Float32BufferAttribute([0, 0.1, 0, 0, 0, 0, 0, 0, 0], 3),
    ];
    const mesh = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ name: "m01_head" }));
    mesh.morphTargetDictionary = { zeroShape: 0, realShape: 1 };
    mesh.morphTargetInfluences = [0, 0];

    expect(leanFace(mesh)).toBe(1);
    expect(mesh.morphTargetDictionary).toEqual({ realShape: 0 });

    const gloss = applyFaceGloss(mesh);
    expect(gloss.map).toBe(createFaceGlossMap());
    const data = gloss.map.image.data as Uint8Array;
    expect(data[(10 * 256 + 10) * 4 + 1]).toBe(172);
    expect(data[(200 * 256 + 40) * 4 + 1]).toBe(24);
    expect(data[(105 * 256 + 125) * 4 + 1]).toBe(100);

    const a = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "m01_body", map: new THREE.Texture() }),
    );
    const b = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "m01_body", map: new THREE.Texture() }),
    );
    const cache = new Map<string, THREE.Texture["source"]>();
    dedupPersonTextures(a, "cast/m01.glb", cache);
    dedupPersonTextures(b, "cast/m01.glb", cache);
    expect((a.material as THREE.MeshStandardMaterial).map!.source).toBe(
      (b.material as THREE.MeshStandardMaterial).map!.source,
    );
  });
});

describe("clips, wardrobe, and expression upgrades", () => {
  test("stripTravel drop & person, walkInPlace, and snapshotMixerBones work accurately", () => {
    const swayClip = new THREE.AnimationClip("sway", 1, [
      new THREE.VectorKeyframeTrack(
        "mixamorigHips.position",
        [0, 0.5, 1],
        [0, 1.0, 0, 0.45, 1.15, 0.8, 0.4, 0.9, 2.0],
      ),
    ]);
    expect(stripTravel(swayClip, { mode: "xz" }).tracks[0]!.values[3]).toBeCloseTo(0.25, 5);
    const drop = stripTravel(swayClip, { mode: "drop" });
    expect(drop.tracks[0]!.values[3]).toBeCloseTo(0, 5);
    expect(drop.tracks[0]!.values[4]).toBeCloseTo(1.15, 5);

    const rig = buildRig({ bip01: true });
    const bipClip = new THREE.AnimationClip("bipDive", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0, 100, 0, 200, 40]),
    ]);
    const stripped = stripTravel(bipClip, { mode: "drop", person: rig.root });
    expect(stripped.tracks[0]!.values[4]).toBeCloseTo(0, 4);
    expect(stripped.tracks[0]!.values[5]).toBeCloseTo(40, 4);

    const walk = new THREE.AnimationClip("walk", 1, [
      new THREE.VectorKeyframeTrack(
        "mixamorigHips.position",
        [0, 0.5, 1],
        [10, 0, 100, 25, 100, 110, 10, 200, 100],
      ),
    ]);
    expect(walkInPlace(rig.root, walk, "keep").tracks[0]!.values[7]).toBeCloseTo(200, 4);
    expect(walkInPlace(rig.root, walk, "sway").tracks[0]!.values[3]).toBeCloseTo(15, 4);
    expect(walkInPlace(rig.root, walk, "none").tracks[0]!.values[3]).toBeCloseTo(0, 4);

    const rig2 = buildRig();
    const constantClip = new THREE.AnimationClip("idle", 1, [
      new THREE.QuaternionKeyframeTrack(
        "mixamorigHead.quaternion",
        [0, 1],
        [0, 0, 0, 1, 0, 0, 0, 1],
      ),
    ]);
    const mixer = new THREE.AnimationMixer(rig2.root);
    const action = mixer.clipAction(constantClip);
    action.play();
    mixer.update(0);
    const snap = snapshotMixerBones(rig2.root);
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.3);
    for (let s = 0; s < 5; s++) {
      restoreMixerBones(snap);
      action.time = 0.5;
      mixer.update(0);
      snapshotMixerBones(rig2.root, snap);
      rig2.head.quaternion.multiply(turn);
    }
    expect(rig2.head.quaternion.angleTo(turn)).toBeLessThan(1e-5);
  });

  test("swapHead copies face bones, fatten/createSkinnedShell deform and wrap, dyeTop/paintClothes recolor, and clampMakeHumanMouth caps jaw/stretch", () => {
    const bodyRig = buildRig({ name: "Body", faceOffset: 0 });
    const donorRig = buildRig({ name: "Donor", faceOffset: 0.04 });
    donorRig.jaw.rotation.x = 0.25;
    swapHead(bodyRig.root, donorRig.root);
    expect(bodyRig.jaw.position.y).toBeCloseTo(donorRig.jaw.position.y, 5);
    expect(bodyRig.jaw.quaternion.angleTo(donorRig.jaw.quaternion)).toBeLessThan(1e-5);

    const beforeSize = new THREE.Box3().setFromObject(bodyRig.bodyMesh).getSize(new THREE.Vector3());
    fatten(bodyRig.root, { amount: 1.2, face: 1.0 });
    const afterSize = new THREE.Box3().setFromObject(bodyRig.bodyMesh).getSize(new THREE.Vector3());
    expect(afterSize.z).toBeGreaterThan(beforeSize.z);

    const belt = createSkinnedShell(bodyRig.root, {
      name: "Belt",
      bones: /Spine/,
      from: 0.85,
      to: 1.05,
      rows: 4,
      out: () => 0.012,
      material: new THREE.MeshStandardMaterial({ color: 0x222222 }),
      thick: 0.004,
    });
    expect(belt.skeleton).toBe(bodyRig.bodyMesh.skeleton);
    expect(belt.geometry.index!.count).toBeGreaterThan(0);

    const movedRig = buildRig({ bip01: true });
    movedRig.root.position.set(3, 2.0, -4);
    movedRig.root.rotation.y = Math.PI / 2;
    const movedBelt = createSkinnedShell(movedRig.root, {
      name: "MovedBelt",
      bones: /Spine/,
      from: 0.85,
      to: 1.05,
      rows: 0,
      out: () => 0.01,
      material: new THREE.MeshStandardMaterial({ color: 0x333333 }),
    });
    const movedPos = movedBelt.geometry.getAttribute("position");
    expect(movedPos.count).toBeGreaterThan(0);
    for (let i = 0; i < movedPos.count; i++) {
      expect(Number.isFinite(movedPos.getX(i) + movedPos.getY(i) + movedPos.getZ(i))).toBe(true);
    }
    const movedBox = new THREE.Box3().setFromObject(movedBelt);
    expect(movedBox.min.x).toBeGreaterThan(2.5);
    expect(movedBox.max.x).toBeLessThan(3.5);
    expect(movedBox.min.y).toBeCloseTo(2.85, 1);
    expect(movedBox.max.y).toBeCloseTo(3.05, 1);
    expect(movedBox.min.z).toBeGreaterThan(-4.5);
    expect(movedBox.max.z).toBeLessThan(-3.5);
    expect(dyeClothTexel(200, 200, 200, [200, 100, 50], 0.5)[0]).toBeGreaterThan(
      dyeClothTexel(40, 40, 40, [200, 100, 50], 0.5)[0],
    );
    const makeCanvasBuf = () => {
      const buf = new Uint8ClampedArray(64).fill(128);
      for (let i = 3; i < 64; i += 4) buf[i] = 255;
      const ctx = { drawImage: () => {}, getImageData: () => ({ data: buf }), putImageData: () => {} };
      return { buf, canvas: { width: 4, height: 4, getContext: () => ctx } };
    };
    const cTuple = makeCanvasBuf();
    const cHex = makeCanvasBuf();
    const makeMap = () => new THREE.Texture({ width: 4, height: 4 } as unknown as HTMLImageElement);
    (bodyRig.bodyMesh.material as THREE.MeshStandardMaterial).map = makeMap();
    expect(dyeTop(bodyRig.root, { top: [128, 128, 128], createCanvas: () => cTuple.canvas })).toBe(1);
    const hexRig = buildRig({ bip01: true });
    (hexRig.bodyMesh.material as THREE.MeshStandardMaterial).map = makeMap();
    expect(dyeTop(hexRig.root, { top: "#808080", createCanvas: () => cHex.canvas })).toBe(1);
    expect(Array.from(cHex.buf)).toEqual(Array.from(cTuple.buf));
    const dedupCache = new Map<string, THREE.Texture["source"]>();
    const s1 = new THREE.TextureSource({ width: 4, height: 4 });
    const s2 = new THREE.TextureSource({ width: 8, height: 8 });
    const uMat1 = new THREE.MeshStandardMaterial({ map: Object.assign(new THREE.Texture(), { source: s1 }) });
    const uMat2 = new THREE.MeshStandardMaterial({ map: Object.assign(new THREE.Texture(), { source: s2 }) });
    const unnamedRoot = new THREE.Group().add(
      new THREE.Mesh(new THREE.BoxGeometry(), uMat1),
      new THREE.Mesh(new THREE.BoxGeometry(), uMat2),
    );
    dedupPersonTextures(unnamedRoot, "unnamed", dedupCache);
    expect(uMat1.map!.source).toBe(s1);
    expect(uMat2.map!.source).toBe(s2);

    const glossSrc = createFaceGlossMap().source;
    const fgCache = new Map<string, THREE.Texture["source"]>();
    const makeHeadRoot = () => {
      const mat = new THREE.MeshStandardMaterial({ name: "m001_head" });
      const root = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), mat));
      return { root, mat };
    };
    const rigA = makeHeadRoot();
    rigA.mat.roughnessMap = Object.assign(new THREE.Texture(), {
      source: new THREE.TextureSource({ width: 4, height: 4 }),
    });
    dedupPersonTextures(rigA.root, "same-url", fgCache);
    const rigB = makeHeadRoot();
    dressPerson(rigB.root, { realism: false, faceGloss: true });
    dedupPersonTextures(rigB.root, "same-url", fgCache);
    expect(createFaceGlossMap().source).toBe(glossSrc);
    expect(rigB.mat.roughnessMap!.source).toBe(glossSrc);
    expect(
      paintClothes(bodyRig.root, (p) => (p.y > 0.8 ? [180, 40, 40] : null), {
        createCanvas: () => cTuple.canvas,
      }),
    ).toBe(bodyRig.root);

    const safe = clampMakeHumanMouth({
      jawOpen: 0.9,
      mouthStretchLeft: 0.7,
      mouthStretchRight: 0.35,
    });
    expect(safe.jawOpen).toBeCloseTo(MAKEHUMAN_MAX_JAW_OPEN, 5);
    expect(safe.jawOpen! + safe.mouthStretchLeft!).toBeCloseTo(MAKEHUMAN_MAX_MOUTH_COMBINED, 5);
    const blended = blendExpressions(
      { jawOpen: 0.8, mouthStretchLeft: 0.6 },
      { jawOpen: 0.9, mouthStretchLeft: 0.8 },
      0.5,
      { safeMakeHuman: true },
    );
    expect(blended.jawOpen!).toBeLessThanOrEqual(MAKEHUMAN_MAX_JAW_OPEN + 1e-6);
    const composed = composeFace("shock", { jawOpen: 0.4, mouthStretchLeft: 0.5 }, { safeMakeHuman: true });
    expect(composed.jawOpen! + composed.mouthStretchLeft!).toBeLessThanOrEqual(
      MAKEHUMAN_MAX_MOUTH_COMBINED + 1e-6,
    );
  });
});
