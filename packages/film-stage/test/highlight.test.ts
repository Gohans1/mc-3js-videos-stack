import { expect, test } from "bun:test";

import * as THREE from "three/webgpu";

import { createHighlight, createOutlineHighlight, pulseEnvelope } from "../src/highlight";

test("pulseEnvelope returns smooth trapezoid weights and guards invalid or short spans", () => {
  expect(pulseEnvelope(0.9, 1, 2)).toBe(0);
  expect(pulseEnvelope(1.5, 1, 2, 0.1, 0.1)).toBe(1);
  expect(pulseEnvelope(1.05, 1, 2, 0.1, 0.1)).toBeCloseTo(0.5, 6);
  expect(pulseEnvelope(1.05, 1, 1.1, 0.2, 0.2)).toBeCloseTo(1, 6);
  expect(pulseEnvelope(Number.NaN, 1, 2)).toBe(0);
  expect(pulseEnvelope(1.5, 2, 1)).toBe(0);
});

test("createHighlight clones only emissive slots, isolates siblings, and restores baselines on scrub/multi-span", () => {
  const std = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0x112233,
    emissiveIntensity: 0.4,
  });
  const basic = new THREE.MeshBasicMaterial({ color: 0x224466 });
  const sibling = new THREE.Mesh(new THREE.BoxGeometry(), std);
  const hero = new THREE.Mesh(new THREE.BoxGeometry(), [std, basic]);
  const root = new THREE.Group();
  root.add(hero);

  const hl = createHighlight(root, { color: 0xff0000, intensity: 1.4 });
  expect(hl.count).toBe(1);
  const mats = hero.material as THREE.Material[];
  expect(mats[0]).not.toBe(std);
  expect(mats[1]).toBe(basic);
  expect(sibling.material).toBe(std);

  const cloned = mats[0] as THREE.MeshStandardMaterial;
  hl.set(1);
  expect(cloned.emissive.getHex()).toBe(0xff0000);
  expect(std.emissive.getHex()).toBe(0x112233);
  hl.set(Number.NaN);
  expect(cloned.emissive.getHex()).toBe(0x112233);
  expect(cloned.emissiveIntensity).toBeCloseTo(0.4, 6);

  const spans = [
    { start: 1, end: 2, rampIn: 0.1, rampOut: 0.1, color: 0x00ff00, intensity: 1.2 },
    { start: 3, end: 4, rampIn: 0.1, rampOut: 0.1, color: 0x0088ff, intensity: 0.7 },
  ];
  expect(hl.apply(3.5, spans)).toBe(1);
  expect(cloned.emissive.getHex()).toBe(0x0088ff);
  expect(hl.apply(2.5, spans)).toBe(0);
  expect(cloned.emissive.getHex()).toBe(0x112233);

  hl.dispose();
  std.dispose();
  basic.dispose();
});

test("createOutlineHighlight manages BackSide outline, additive rim, instanced support, and SkinnedMesh binding non-destructively", () => {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0x336699 });
  const mesh = new THREE.Mesh(geo, mat);
  const skipped = new THREE.Mesh(geo, mat);
  skipped.name = "skip-me";
  const root = new THREE.Group();
  root.add(mesh, skipped);

  const outline = createOutlineHighlight(root, {
    mode: "outline",
    color: "#ffaa00",
    intensity: 2.0,
    include: (m) => m.name !== "skip-me",
  });
  expect(skipped.children).toHaveLength(0);
  const overlay = mesh.children[0] as THREE.Mesh;
  const overlayMat = overlay.material as THREE.MeshBasicNodeMaterial;
  expect(overlayMat.side).toBe(THREE.BackSide);

  const spans = [{ start: 1, end: 2, rampIn: 0.1, rampOut: 0.1, color: "#ff3366", intensity: 2.4 }];
  expect(outline.apply(1.5, spans)).toBe(1);
  expect(overlay.visible).toBe(true);
  const shown = (color: string, gain: number) => {
    const wanted = new THREE.Color(color).multiplyScalar(gain);
    for (const channel of ["r", "g", "b"] as const)
      expect(overlayMat.color[channel]).toBeCloseTo(wanted[channel], 6);
  };
  shown("#ff3366", 2.4);
  expect(overlayMat.opacity).toBe(1);
  outline.set(0.5, "#112233", 3.2);
  shown("#112233", 3.2);
  expect(overlayMat.opacity).toBe(0.5);
  outline.set(0);
  expect(overlay.visible).toBe(false);
  outline.dispose();
  outline.dispose();
  expect(mesh.children).toHaveLength(0);

  const rim = createOutlineHighlight(root, { mode: "rim" });
  expect(((mesh.children[0] as THREE.Mesh).material as THREE.MeshBasicNodeMaterial).blending).toBe(
    THREE.AdditiveBlending,
  );
  rim.dispose();

  const instanced = new THREE.InstancedMesh(geo, mat, 4);
  const instRoot = new THREE.Group().add(instanced);
  const instHl = createOutlineHighlight(instRoot);
  expect(instHl.count).toBe(1);
  const instOverlay = instanced.children[0] as THREE.InstancedMesh;
  expect(instOverlay).toBeInstanceOf(THREE.InstancedMesh);
  expect(instOverlay.instanceMatrix).toBe(instanced.instanceMatrix);
  instanced.count = 2;
  instHl.set(1);
  expect(instOverlay.count).toBe(2);
  expect(instOverlay.visible).toBe(true);
  instHl.dispose();
  expect(instanced.children).toHaveLength(0);
  instanced.dispose();

  const count = geo.attributes.position.count;
  geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
  const weights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) weights[i * 4] = 1;
  geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  const bone = new THREE.Bone();
  const skeleton = new THREE.Skeleton([bone]);
  const skinned = new THREE.SkinnedMesh(geo, mat);
  skinned.add(bone);
  skinned.bind(skeleton);
  const skinHl = createOutlineHighlight(new THREE.Group().add(skinned));
  const skinOverlay = skinned.children.find(
    (c) => c instanceof THREE.SkinnedMesh,
  ) as THREE.SkinnedMesh;
  expect(skinOverlay.skeleton).toBe(skeleton);
  expect(skinOverlay.bindMatrix.equals(skinned.bindMatrix)).toBe(true);
  skinHl.dispose();
  expect(skinned.children.some((c) => c instanceof THREE.SkinnedMesh)).toBe(false);

  geo.dispose();
  mat.dispose();
});

test("createOutlineHighlight overlay follows the face shapes of the mesh it covers", () => {
  const geometry = new THREE.BoxGeometry();
  const smile = geometry.getAttribute("position").clone();
  smile.name = "smile";
  geometry.morphAttributes.position = [smile];
  const face = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());

  face.morphTargetDictionary = { mouthSmile: 0 };
  createOutlineHighlight(face, { mode: "rim" });
  face.morphTargetInfluences![0] = 0.8;

  const overlay = face.children[0] as THREE.Mesh;
  expect(overlay.morphTargetInfluences![0]).toBe(0.8);
  expect(overlay.morphTargetDictionary).toEqual({ mouthSmile: 0 });
});

test("createOutlineHighlight syncs lazily hydrated morph geometry and influences on set()", () => {
  const staticGeo = new THREE.BoxGeometry();
  const morphedGeo = new THREE.BoxGeometry();
  const smile = morphedGeo.getAttribute("position").clone();
  smile.name = "smile";
  morphedGeo.morphAttributes.position = [smile];

  const face = new THREE.Mesh(staticGeo, new THREE.MeshStandardMaterial());
  expect(face.morphTargetInfluences).toBeUndefined();

  const hl = createOutlineHighlight(face, { mode: "rim" });
  const overlay = face.children[0] as THREE.Mesh;
  expect(overlay.geometry).toBe(staticGeo);
  expect(overlay.morphTargetInfluences).toBeUndefined();

  face.geometry = morphedGeo;
  face.morphTargetDictionary = { smile: 0 };
  face.morphTargetInfluences = [0.65];

  hl.set(1);
  expect(overlay.geometry).toBe(morphedGeo);
  expect(overlay.morphTargetDictionary).toBe(face.morphTargetDictionary);
  expect(overlay.morphTargetInfluences).toBe(face.morphTargetInfluences);
  expect(overlay.morphTargetInfluences![0]).toBeCloseTo(0.65, 6);

  hl.dispose();
  staticGeo.dispose();
  morphedGeo.dispose();
});
