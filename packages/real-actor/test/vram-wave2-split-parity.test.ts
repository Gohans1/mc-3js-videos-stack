import { describe, expect, test } from "bun:test";
import { Document } from "@gltf-transform/core";
import * as THREE from "three";

import { optimizeCastDocument } from "../../../scripts/real-cast/person";
import { dullScalp, groomHair } from "../src/hair";
import { dressPerson, splitStaticMorphMesh } from "../src/person";
import { swapHead } from "../src/wardrobe";

function makeRocketboxHeadActor(name: string) {
  const root = new THREE.Group();
  root.name = name;
  const hips = new THREE.Bone();
  hips.name = "mixamorigHips";
  hips.position.set(0, 0.9, 0);
  const neck = new THREE.Bone();
  neck.name = "mixamorigNeck";
  neck.position.set(0, 0.55, 0);
  const head = new THREE.Bone();
  head.name = "mixamorigHead";
  head.position.set(0, 0.12, 0);
  hips.add(neck);
  neck.add(head);
  root.add(hips);
  root.updateMatrixWorld(true);

  const bones = [hips, neck, head];
  const skel = new THREE.Skeleton(bones);
  skel.calculateInverses();

  const cols = 12;
  const rows = 16;
  const verts = cols * rows;
  const positions = new Float32Array(verts * 3);
  const uvs = new Float32Array(verts * 2);
  const skinIndex = new Uint16Array(verts * 4);
  const skinWeight = new Float32Array(verts * 4);
  const morphPos = new Float32Array(verts * 3);

  for (let r = 0; r < rows; r++) {
    const v = r / (rows - 1);
    const y = 1.42 + v * 0.3;
    for (let c = 0; c < cols; c++) {
      const u = c / (cols - 1);
      const angle = (u - 0.5) * Math.PI * 2;
      const i = r * cols + c;
      const z = Math.cos(angle) * 0.1;
      positions[i * 3] = Math.sin(angle) * 0.09;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      uvs[i * 2] = u * 0.5;
      uvs[i * 2 + 1] = v * 0.5;
      skinIndex[i * 4] = y < 1.54 ? 1 : 2;
      skinWeight[i * 4] = 1;
      if (z > 0.04 && r >= 2 && r <= 10) {
        morphPos[i * 3 + 2] = 0.012;
      }
    }
  }

  const indices: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      indices.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
    }
  }

  const headGeo = new THREE.BufferGeometry();
  headGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  headGeo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  headGeo.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4));
  headGeo.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeight, 4));
  headGeo.setIndex(indices);
  headGeo.computeVertexNormals();
  headGeo.morphTargetsRelative = true;
  headGeo.morphAttributes.position = [new THREE.BufferAttribute(morphPos, 3)];

  const headMesh = new THREE.SkinnedMesh(
    headGeo,
    new THREE.MeshStandardMaterial({ name: `${name}_head` }),
  );
  headMesh.name = "Mesh_1";
  headMesh.morphTargetDictionary = { jawOpen: 0 };
  headMesh.morphTargetInfluences = [0];
  headMesh.bind(skel);

  const hairGeo = headGeo.clone();
  const hairMesh = new THREE.SkinnedMesh(
    hairGeo,
    new THREE.MeshStandardMaterial({ name: `${name}_opacity`, transparent: true }),
  );
  hairMesh.name = "Mesh_2";
  hairMesh.morphTargetDictionary = { jawOpen: 0 };
  hairMesh.morphTargetInfluences = [0];
  hairMesh.bind(skel);

  const bodyGeo = new THREE.BoxGeometry(0.3, 0.5, 0.2);
  bodyGeo.translate(0, 1.1, 0);
  const bc = bodyGeo.getAttribute("position").count;
  const bsi = new Uint16Array(bc * 4);
  const bsw = new Float32Array(bc * 4);
  for (let i = 0; i < bc; i++) bsw[i * 4] = 1;
  bodyGeo.setAttribute("skinIndex", new THREE.BufferAttribute(bsi, 4));
  bodyGeo.setAttribute("skinWeight", new THREE.BufferAttribute(bsw, 4));
  const bodyMesh = new THREE.SkinnedMesh(
    bodyGeo,
    new THREE.MeshStandardMaterial({ name: `${name}_body` }),
  );
  bodyMesh.name = "Mesh_0";
  bodyMesh.bind(skel);

  root.add(bodyMesh, headMesh, hairMesh);
  root.updateMatrixWorld(true);
  return { root, headMesh, hairMesh };
}

const posKey = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number) =>
  `${a.getX(i).toFixed(5)},${a.getY(i).toFixed(5)},${a.getZ(i).toFixed(5)}`;

describe("Wave-2 split-vs-unsplit parity for swapHead, dullScalp, groomHair, absolute morphs, and node weights", () => {
  test("swapHead(keepNeck: true) preserves 100% of neck sleeve triangles across split head halves", () => {
    const unsplit = makeRocketboxHeadActor("m05");
    const unsplitDonor = makeRocketboxHeadActor("m08");
    dressPerson(unsplit.root, { leanFace: false, realism: false });
    dressPerson(unsplitDonor.root, { leanFace: false, realism: false });
    swapHead(unsplit.root, unsplitDonor.root, { keepNeck: true });
    const unsplitNeck = unsplit.root.getObjectByName("Neck") as THREE.SkinnedMesh;

    const split = makeRocketboxHeadActor("m05");
    const splitDonor = makeRocketboxHeadActor("m08");
    dressPerson(split.root, { realism: false });
    dressPerson(splitDonor.root, { realism: false });
    expect(split.root.getObjectByName("Mesh_1__morph")).toBeDefined();
    swapHead(split.root, splitDonor.root, { keepNeck: true });
    const splitNeck = split.root.getObjectByName("Neck") as THREE.SkinnedMesh;

    expect(splitNeck.geometry.index!.count).toBe(unsplitNeck.geometry.index!.count);
    expect(splitNeck.geometry.index!.count).toBeGreaterThan(0);
  });

  test("dullScalp produces bit-identical scalp weights across split vs unsplit head meshes", () => {
    const unsplit = makeRocketboxHeadActor("m05");
    dressPerson(unsplit.root, { leanFace: false, realism: false });
    const uHandle = dullScalp(unsplit.root);

    const split = makeRocketboxHeadActor("m05");
    dressPerson(split.root, { realism: false });
    const sHandle = dullScalp(split.root);
    expect(sHandle.meshes.length).toBe(2);

    const refScalp = new Map<string, number>();
    const uPos = uHandle.meshes[0]!.geometry.getAttribute("position");
    const uScalp = uHandle.meshes[0]!.geometry.getAttribute("scalp");
    for (let i = 0; i < uPos.count; i++) refScalp.set(posKey(uPos, i), uScalp.getX(i));

    let maxDiff = 0;
    for (const mesh of sHandle.meshes) {
      const p = mesh.geometry.getAttribute("position");
      const sc = mesh.geometry.getAttribute("scalp");
      for (let i = 0; i < p.count; i++) {
        const expected = refScalp.get(posKey(p, i));
        expect(expected).toBeDefined();
        maxDiff = Math.max(maxDiff, Math.abs(sc.getX(i) - expected!));
      }
    }
    expect(maxDiff).toBeLessThanOrEqual(1e-6);
  });

  test("groomHair computes identical radial normals across split vs unsplit hair halves with zero seam jump", () => {
    const unsplit = makeRocketboxHeadActor("w01");
    dressPerson(unsplit.root, { leanFace: false, realism: false });
    const uGroomed = groomHair(unsplit.root);

    const split = makeRocketboxHeadActor("w01");
    dressPerson(split.root, { realism: false });
    expect(split.root.getObjectByName("Mesh_2__morph")).toBeDefined();
    const sGroomed = groomHair(split.root);
    expect(sGroomed.length).toBe(2);

    const refNorm = new Map<string, [number, number, number]>();
    const uPos = uGroomed[0]!.geometry.getAttribute("position");
    const uNor = uGroomed[0]!.geometry.getAttribute("normal");
    for (let i = 0; i < uPos.count; i++) {
      refNorm.set(posKey(uPos, i), [uNor.getX(i), uNor.getY(i), uNor.getZ(i)]);
    }

    let maxDiff = 0;
    for (const mesh of sGroomed) {
      const p = mesh.geometry.getAttribute("position");
      const n = mesh.geometry.getAttribute("normal");
      for (let i = 0; i < p.count; i++) {
        const ref = refNorm.get(posKey(p, i))!;
        expect(ref).toBeDefined();
        maxDiff = Math.max(
          maxDiff,
          Math.hypot(n.getX(i) - ref[0], n.getY(i) - ref[1], n.getZ(i) - ref[2]),
        );
      }
    }
    expect(maxDiff).toBeLessThanOrEqual(1e-6);
  });

  test("splitStaticMorphMesh skips absolute non-relative morphs and optimizeCastDocument moves node weights to __morph", async () => {
    const absGeo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    const count = absGeo.getAttribute("position").count;
    const absTarget = new Float32Array(count * 3);
    absTarget[0] = 0.05;
    absGeo.morphTargetsRelative = false;
    absGeo.morphAttributes.position = [new THREE.BufferAttribute(absTarget, 3)];
    const mesh = new THREE.Mesh(absGeo, new THREE.MeshStandardMaterial());
    mesh.name = "absBox";
    mesh.morphTargetDictionary = { shapeA: 0 };
    mesh.morphTargetInfluences = [0];
    const group = new THREE.Group().add(mesh);
    expect(splitStaticMorphMesh(group)).toBe(0);
    expect(group.getObjectByName("absBox__morph")).toBeUndefined();

    const doc = new Document();
    const buf = doc.createBuffer();
    const cols = 10;
    const rows = 10;
    const verts = cols * rows;
    const positions = new Float32Array(verts * 3);
    const activeDelta = new Float32Array(verts * 3);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        positions[i * 3] = c * 0.1;
        positions[i * 3 + 1] = r * 0.1;
        if (r >= 8) activeDelta[i * 3 + 1] = 0.02;
      }
    }
    const indices: number[] = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        indices.push(a, a + 1, a + cols, a + 1, a + cols + 1, a + cols);
      }
    }
    const prim = doc
      .createPrimitive()
      .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(positions).setBuffer(buf))
      .setIndices(doc.createAccessor().setType("SCALAR").setArray(new Uint16Array(indices)).setBuffer(buf))
      .addTarget(
        doc
          .createPrimitiveTarget()
          .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(activeDelta).setBuffer(buf)),
      );
    const gltfMesh = doc.createMesh("Head").addPrimitive(prim);
    gltfMesh.setExtras({ targetNames: ["smile"] });
    const node = doc.createNode("Head").setMesh(gltfMesh).setWeights([0.4]);
    const scene = doc.createScene("Scene").addChild(node);

    await optimizeCastDocument(doc);
    const morphNode = scene.listChildren().find((n) => n.getName() === "Head__morph")!;
    expect(node.getWeights()).toEqual([]);
    expect(morphNode.getWeights()).toEqual([0.4]);
  });
});
