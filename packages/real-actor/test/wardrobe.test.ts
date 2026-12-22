import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { setFace } from "../src/face";
import {
  type AtlasCanvasLike,
  createBalaclava,
  dyeMaterials,
  dyeTop,
  recolorAtlas,
  swapHead,
} from "../src/wardrobe";

function makeRig(opts: {
  mode: "makehuman" | "rocketbox";
  quantized?: boolean;
  scale?: [number, number, number];
  morphs?: string[];
  name?: string;
}) {
  const root = new THREE.Group();
  root.name = opts.name ?? "Actor";

  const hips = new THREE.Bone();
  hips.name = "mixamorigHips";
  const neck = new THREE.Bone();
  neck.name = "mixamorigNeck";
  neck.position.set(0, 1.45, 0);
  const head = new THREE.Bone();
  head.name = "mixamorigHead";
  head.position.set(0, 0.1, 0);
  hips.add(neck);
  neck.add(head);

  const eyeL = new THREE.Bone();
  eyeL.name = "mixamorigLeftEye";
  eyeL.position.set(0.032, 0.06, 0.08);
  const eyeR = new THREE.Bone();
  eyeR.name = "mixamorigRightEye";
  eyeR.position.set(-0.032, 0.06, 0.08);
  head.add(eyeL, eyeR);
  root.add(hips);
  root.updateMatrixWorld(true);

  const bones = [hips, neck, head, eyeL, eyeR];
  const boneInverses = bones.map((b) => b.matrixWorld.clone().invert());
  const skeleton = new THREE.Skeleton(bones, boneInverses);

  const worldVerts = [
    [0, 0.9, 0],
    [-0.1, 0.9, 0.1],
    [0.1, 0.9, 0.1],
    [-0.08, 1.61, 0.08],
    [0.08, 1.61, 0.08],
    [0, 1.72, 0],
    [0, 1.61, 0.12],
  ];
  const worldNormals = [
    [0, 0, 1],
    [-0.5, 0, 0.866],
    [0.5, 0, 0.866],
    [-0.6, 0.2, 0.775],
    [0.6, 0.2, 0.775],
    [0, 1, 0],
    [0, 0, 1],
  ];
  const boneIndices = [0, 0, 0, 2, 2, 2, 2];

  const [sx, sy, sz] = opts.scale ?? [1, 1, 1];
  const posFloats = new Float32Array(worldVerts.length * 3);
  const normFloats = new Float32Array(worldNormals.length * 3);
  for (let i = 0; i < worldVerts.length; i++) {
    const p = worldVerts[i]!;
    posFloats[i * 3] = p[0]! / sx;
    posFloats[i * 3 + 1] = p[1]! / sy;
    posFloats[i * 3 + 2] = p[2]! / sz;
    const n = worldNormals[i]!;
    normFloats[i * 3] = n[0]!;
    normFloats[i * 3 + 1] = n[1]!;
    normFloats[i * 3 + 2] = n[2]!;
  }

  const geo = new THREE.BufferGeometry();
  if (opts.quantized) {
    const qScale = 2;
    const posI16 = new Int16Array(worldVerts.length * 3);
    const normI8 = new Int8Array(worldNormals.length * 3);
    for (let i = 0; i < worldVerts.length; i++) {
      const p = worldVerts[i]!;
      const localX = i === 5 ? 1 : p[0]! / (sx * qScale);
      const localY = i === 5 ? 1 : p[1]! / (sy * qScale);
      const localZ = i === 5 ? 1 : p[2]! / (sz * qScale);
      posI16[i * 3] = Math.round(THREE.MathUtils.clamp(localX, -1, 1) * 32767);
      posI16[i * 3 + 1] = Math.round(THREE.MathUtils.clamp(localY, -1, 1) * 32767);
      posI16[i * 3 + 2] = Math.round(THREE.MathUtils.clamp(localZ, -1, 1) * 32767);
      const n = worldNormals[i]!;
      normI8[i * 3] = Math.round(n[0]! * 127);
      normI8[i * 3 + 1] = Math.round(n[1]! * 127);
      normI8[i * 3 + 2] = Math.round(n[2]! * 127);
    }
    geo.setAttribute("position", new THREE.BufferAttribute(posI16, 3, true));
    geo.setAttribute("normal", new THREE.BufferAttribute(normI8, 3, true));
  } else {
    geo.setAttribute("position", new THREE.BufferAttribute(posFloats, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(normFloats, 3));
  }

  const uvs = new Float32Array(worldVerts.length * 2);
  const skinIndex = new Uint16Array(worldVerts.length * 4);
  const skinWeight = new Float32Array(worldVerts.length * 4);
  for (let i = 0; i < worldVerts.length; i++) {
    uvs[i * 2] = 0.5;
    uvs[i * 2 + 1] = 0.5;
    skinIndex[i * 4] = boneIndices[i]!;
    skinWeight[i * 4] = 1;
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
  geo.setIndex([0, 1, 2, 3, 4, 5, 3, 4, 6]);

  if (opts.morphs?.length) {
    geo.morphTargetsRelative = true;
    geo.morphAttributes.position = opts.morphs.map(
      () => new THREE.Float32BufferAttribute(worldVerts.length * 3, 3),
    );
  }

  const matName = opts.mode === "makehuman" ? "Human.body" : "m014_head";
  const body = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ name: matName }));
  body.name = matName;
  if (opts.mode === "makehuman") body.userData.MhObjectType = "Basemesh";
  if (opts.quantized) {
    body.scale.set(sx * 2, sy * 2, sz * 2);
  } else {
    body.scale.set(sx, sy, sz);
  }
  if (opts.morphs?.length) {
    body.morphTargetDictionary = Object.fromEntries(opts.morphs.map((m, i) => [m, i]));
    body.morphTargetInfluences = opts.morphs.map(() => 0);
  }
  root.add(body);
  root.updateMatrixWorld(true);
  body.bind(skeleton, body.matrixWorld.clone());

  let lashes: THREE.SkinnedMesh | undefined;
  let hair: THREE.SkinnedMesh | undefined;
  let brows: THREE.SkinnedMesh | undefined;

  if (opts.mode === "makehuman") {
    const lashGeo = new THREE.BufferGeometry();
    lashGeo.setAttribute(
      "position",
      new THREE.Float32BufferAttribute([-0.04, 1.6, 0.08, 0.04, 1.62, 0.09], 3),
    );
    lashGeo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute([2, 0, 0, 0, 2, 0, 0, 0], 4));
    lashGeo.setAttribute("skinWeight", new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0], 4));
    lashes = new THREE.SkinnedMesh(
      lashGeo,
      new THREE.MeshStandardMaterial({ name: "Human.eyelashes01" }),
    );
    lashes.userData.MhObjectType = "Eyelashes";
    root.add(lashes);
    root.updateMatrixWorld(true);
    lashes.bind(skeleton, lashes.matrixWorld.clone());

    hair = new THREE.SkinnedMesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "Human.ponytail01" }),
    );
    hair.userData.MhObjectType = "Hair";
    brows = new THREE.SkinnedMesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "Human.eyebrow004" }),
    );
    brows.userData.MhObjectType = "Eyebrows";
    root.add(hair, brows);
  } else {
    hair = new THREE.SkinnedMesh(
      geo.clone(),
      new THREE.MeshStandardMaterial({ name: "m014_opacity" }),
    );
    root.add(hair);
    root.updateMatrixWorld(true);
    hair.bind(skeleton, hair.matrixWorld.clone());
  }

  return { root, body, head, lashes, hair, brows, skeleton };
}

describe("createBalaclava", () => {
  test("extracts only head triangles on MakeHuman rigs, hides hair/brows, and keeps eyelashes visible", () => {
    const { root, body, lashes, hair, brows } = makeRig({ mode: "makehuman" });
    const mask = createBalaclava(root, { offsetMetres: 0.005, color: "#1a1d24" });

    expect(mask.parent).toBe(body.parent);
    expect(mask.skeleton).toBe(body.skeleton);
    expect(mask.geometry.index!.count).toBe(6);
    expect(mask.geometry.getAttribute("rest").itemSize).toBe(3);
    expect((mask.material as THREE.MeshStandardMaterial).color.getHexString()).toBe("1a1d24");
    expect(hair!.visible).toBe(false);
    expect(brows!.visible).toBe(false);
    expect(lashes!.visible).toBe(true);
  });

  test("dequantizes Int16Array/Int8Array attributes and extrudes boundary vertices without wrapping", () => {
    const { root, body } = makeRig({
      mode: "makehuman",
      quantized: true,
      scale: [0.01, 0.02, 0.01],
    });
    const offset = 0.006;
    const mask = createBalaclava(root, { offsetMetres: offset });

    const maskPos = mask.geometry.getAttribute("position") as THREE.BufferAttribute;
    const maskNorm = mask.geometry.getAttribute("normal") as THREE.BufferAttribute;
    expect(maskPos.array).toBeInstanceOf(Float32Array);
    expect(maskPos.normalized).toBe(false);
    expect(maskNorm.array).toBeInstanceOf(Float32Array);
    expect(maskNorm.normalized).toBe(false);

    root.updateMatrixWorld(true);
    mask.updateMatrixWorld(true);

    const bodyPos = body.geometry.getAttribute("position") as THREE.BufferAttribute;
    const crownSrcWorld = body
      .applyBoneTransform(5, new THREE.Vector3().fromBufferAttribute(bodyPos, 5))
      .applyMatrix4(body.matrixWorld);

    let maxDisplacement = 0;
    let maxY = -Infinity;
    for (let i = 0; i < maskPos.count; i++) {
      const p = mask
        .applyBoneTransform(i, new THREE.Vector3().fromBufferAttribute(maskPos, i))
        .applyMatrix4(mask.matrixWorld);
      if (p.y > maxY) maxY = p.y;
      if (Math.abs(p.x - crownSrcWorld.x) < 0.01 && Math.abs(p.z - crownSrcWorld.z) < 0.01) {
        maxDisplacement = p.distanceTo(crownSrcWorld);
      }
    }

    expect(maxY).toBeGreaterThan(crownSrcWorld.y);
    expect(maxDisplacement).toBeCloseTo(offset, 4);
  });

  test("supports Rocketbox _head + eye bones and respects hideHair option", () => {
    const { root, hair } = makeRig({ mode: "rocketbox" });
    const customMat = new THREE.MeshStandardMaterial({ roughness: 0.7 });
    const mask = createBalaclava(root, {
      hideHair: false,
      material: customMat,
      slitPadding: [0.02, 0.015],
    });

    expect(mask.geometry.index!.count).toBe(6);
    expect(hair!.visible).toBe(true);
    expect(mask.material).not.toBe(customMat);
    expect((mask.material as THREE.MeshStandardMaterial).roughness).toBe(0.7);
  });

  test("throws clear errors when required head meshes or eye markers are missing", () => {
    const empty = new THREE.Group();
    empty.name = "Ghost";
    expect(() => createBalaclava(empty)).toThrow(/Ghost/);

    const { root, lashes } = makeRig({ mode: "makehuman" });
    lashes!.removeFromParent();
    expect(() => createBalaclava(root)).toThrow(/eyelashes/);
  });
});

describe("swapHead", () => {
  test("replaces head skins, rebinds to recipient bones, and preserves morph targets for setFace", () => {
    const bodyRig = makeRig({ mode: "rocketbox", name: "Worker", morphs: ["jawOpen"] });
    const donorRig = makeRig({
      mode: "rocketbox",
      name: "Hero",
      morphs: ["browInnerUp", "mouthSmileLeft"],
    });

    const swapped = swapHead(bodyRig.root, donorRig.root);
    expect(swapped.length).toBe(2);
    expect(swapped[0]!.skeleton.bones[2]).toBe(bodyRig.head);
    expect(swapped[0]!.morphTargetDictionary).toEqual({
      browInnerUp: 0,
      mouthSmileLeft: 1,
    });

    setFace(bodyRig.root, { browInnerUp: 0.7, mouthSmileLeft: 0.4 });
    expect(swapped[0]!.morphTargetInfluences).toEqual([0.7, 0.4]);

    const before = swapped[0]!
      .getVertexPosition(6, new THREE.Vector3())
      .applyMatrix4(swapped[0]!.matrixWorld);
    bodyRig.head.rotation.y = Math.PI / 2;
    bodyRig.root.updateMatrixWorld(true);
    const after = swapped[0]!
      .getVertexPosition(6, new THREE.Vector3())
      .applyMatrix4(swapped[0]!.matrixWorld);
    expect(after.distanceTo(before)).toBeGreaterThan(0.05);
  });
});

describe("dyeMaterials and recolorAtlas", () => {
  test("dyeMaterials clones matched materials, drops map by default, and leaves originals intact", () => {
    const tex = new THREE.Texture();
    const sharedShirt = new THREE.MeshStandardMaterial({ name: "shirt_mat", map: tex });
    const pants = new THREE.MeshStandardMaterial({ name: "pants_mat", map: tex });
    const a = new THREE.Mesh(new THREE.BufferGeometry(), sharedShirt);
    const b = new THREE.Mesh(new THREE.BufferGeometry(), [sharedShirt, pants]);
    const root = new THREE.Group().add(a, b);

    const changed = dyeMaterials(root, /shirt/, "#203040");
    expect(changed).toBe(1);
    expect(a.material).not.toBe(sharedShirt);
    expect((a.material as THREE.MeshStandardMaterial).color.getHexString()).toBe("203040");
    expect((a.material as THREE.MeshStandardMaterial).map).toBeNull();
    expect((b.material as THREE.Material[])[0]).toBe(a.material);
    expect((b.material as THREE.Material[])[1]).toBe(pants);
    expect(sharedShirt.map).toBe(tex);

    const kept = dyeMaterials(root, /pants/, "#112233", { keepMap: true });
    expect(kept).toBe(1);
    expect(((b.material as THREE.Material[])[1] as THREE.MeshStandardMaterial).map).toBe(tex);
  });

  test("recolorAtlas safely no-ops without DOM canvas and recolors texels via canvas factory", () => {
    const tex = new THREE.Texture({ width: 2, height: 1 } as unknown as HTMLImageElement);
    const mat = new THREE.MeshStandardMaterial({ name: "hero_body", map: tex });
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    const root = new THREE.Group().add(mesh);

    const prevOffscreen = globalThis.OffscreenCanvas;
    Object.defineProperty(globalThis, "OffscreenCanvas", {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      expect(recolorAtlas(root, /_body$/, () => [10, 20, 30])).toBe(0);
      expect(mesh.material).toBe(mat);
    } finally {
      Object.defineProperty(globalThis, "OffscreenCanvas", {
        value: prevOffscreen,
        configurable: true,
        writable: true,
      });
    }

    const pixels = new Uint8ClampedArray([100, 100, 100, 255, 200, 50, 50, 255]);
    const fakeCanvas = {
      width: 2,
      height: 1,
      getContext: () => ({
        drawImage: () => {},
        getImageData: () => ({ data: pixels }),
        putImageData: () => {},
      }),
    } satisfies AtlasCanvasLike;

    const count = recolorAtlas(
      root,
      /_body$/,
      (r, g, b, u) => (u >= 0.5 ? [r - 50, g + 10, b] : null),
      { createCanvas: () => fakeCanvas },
    );

    expect(count).toBe(1);
    expect(mesh.material).not.toBe(mat);
    const nextMat = mesh.material as THREE.MeshStandardMaterial;
    expect(nextMat.map).not.toBe(tex);
    expect(Array.from(pixels)).toEqual([100, 100, 100, 255, 150, 60, 50, 255]);
  });
});

describe("dyeTop", () => {
  const SIZE = 20;
  const LEG: [number, number] = [0.1, 0.8];
  const HIP_CORNER: [number, number] = [0.1, 0.2];
  const SHIRT: [number, number] = [0.5, 0.4];

  function dress(material: string, handAt: [number, number], skinAt?: [number, number], skin = [180, 130, 110]) {
    const hand = new THREE.Bone();
    hand.name = "mixamorigLeftHand";
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute([...handAt, ...handAt, ...handAt], 2));
    geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(12), 4));
    geo.setAttribute(
      "skinWeight",
      new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4),
    );
    const map = new THREE.Texture({ width: SIZE, height: SIZE } as unknown as HTMLImageElement);
    const mesh = new THREE.SkinnedMesh(
      geo,
      new THREE.MeshStandardMaterial({ name: material, map }),
    );
    mesh.add(hand);
    mesh.bind(new THREE.Skeleton([hand]));

    const offset = ([u, v]: [number, number]) =>
      (Math.round(v * SIZE) * SIZE + Math.round(u * SIZE)) * 4;
    const pixels = new Uint8ClampedArray(SIZE * SIZE * 4).fill(90);
    if (skinAt) pixels.set(skin, offset(skinAt));
    const photographed = pixels.slice();
    dyeTop(new THREE.Group().add(mesh), {
      top: [200, 20, 20],
      bottom: [20, 200, 20],
      shortSleeves: Boolean(skinAt),
      createCanvas: () => ({
        width: SIZE,
        height: SIZE,
        getContext: () => ({
          drawImage: () => {},
          getImageData: () => ({ data: pixels }),
          putImageData: () => {},
        }),
      }),
    });
    return (at: [number, number]) => {
      const i = offset(at);
      if (pixels[i] === photographed[i] && pixels[i + 1] === photographed[i + 1])
        return "as photographed";
      return pixels[i]! > pixels[i + 1]! ? "top colour" : "bottom colour";
    };
  }

  test("finds the legs and hands of an atlas with the hands on top, as most Rocketbox women have", () => {
    const at = dress("f012_body", [0.05, 0.1]);
    expect(at(SHIRT)).toBe("top colour");
    expect(at(LEG)).toBe("bottom colour");
    expect(at([0.05, 0.1])).toBe("as photographed");
  });

  test("keeps the trousers in the top corners when the hands are at the bottom", () => {
    const at = dress("m014_body", [0.05, 0.9]);
    expect(at(SHIRT)).toBe("top colour");
    expect(at(HIP_CORNER)).toBe("bottom colour");
    expect(at([0.05, 0.9])).toBe("as photographed");
  });

  test("short sleeves leave a woman's bare skin as photographed, the neckline too", () => {
    const at = dress("f012_body", [0.05, 0.1], [0.5, 0.15]);
    expect(at([0.5, 0.15])).toBe("as photographed");
    expect(at(SHIRT)).toBe("top colour");
  });

  test("a woman's bare legs are not trousers, in the light or under a hem", () => {
    for (const skin of [[180, 130, 110], [80, 55, 42]]) {
      const at = dress("f012_body", [0.05, 0.1], LEG, skin);
      expect(at(LEG)).toBe("as photographed");
      expect(at(SHIRT)).toBe("top colour");
    }
  });
});
