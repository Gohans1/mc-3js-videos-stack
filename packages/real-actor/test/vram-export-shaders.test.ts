import { describe, expect, test } from "bun:test";
import { Document } from "@gltf-transform/core";
import { KHRMaterialsSpecular } from "@gltf-transform/extensions";
import sharp from "sharp";
import * as THREE from "three";

import { optimizeCastDocument } from "../../../scripts/real-cast/person";
import { applyFabricWeave } from "../src/actor-fx";
import { bakeVatActor, createVatCrowd } from "../src/crowd";
import { combHair, dullScalp, mattePaintedHair } from "../src/hair";
import { applyRealisticSkin } from "../src/skin";

function makeSimpleSkinnedActor(): THREE.Group {
  const root = new THREE.Group();
  const hips = new THREE.Bone();
  hips.name = "mixamorigHips";
  hips.position.set(0, 1, 0);
  root.add(hips);
  root.updateMatrixWorld(true);
  const geo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
  const count = geo.getAttribute("position").count;
  const si = new Uint16Array(count * 4);
  const sw = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    sw[i * 4] = 1;
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(si, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(sw, 4));
  const skel = new THREE.Skeleton([hips]);
  skel.calculateInverses();
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ name: "hero_body" }));
  mesh.bind(skel);
  root.add(mesh);
  root.updateMatrixWorld(true);
  return root;
}

describe("VRAM export optimization and shader cache-key stability", () => {
  test("optimizeCastDocument strips constant-alpha-255 specularTexture and strips zero morphs per primitive", async () => {
    const doc = new Document();
    const buf = doc.createBuffer();
    const specExt = doc.createExtension(KHRMaterialsSpecular);

    const opaquePng = await sharp({
      create: { width: 4, height: 4, channels: 4, background: { r: 100, g: 100, b: 100, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const varyingRaw = Buffer.alloc(4 * 4 * 4, 255);
    varyingRaw[3] = 100;
    const varyingPng = await sharp(varyingRaw, { raw: { width: 4, height: 4, channels: 4 } })
      .png()
      .toBuffer();

    const opaqueTex = doc.createTexture("opaque_spec").setMimeType("image/png").setImage(new Uint8Array(opaquePng));
    const varyingTex = doc.createTexture("varying_spec").setMimeType("image/png").setImage(new Uint8Array(varyingPng));

    const bodyMat = doc
      .createMaterial("m01_body")
      .setExtension("KHR_materials_specular", specExt.createSpecular().setSpecularTexture(opaqueTex));
    const headMat = doc
      .createMaterial("m01_head")
      .setExtension("KHR_materials_specular", specExt.createSpecular().setSpecularTexture(varyingTex));

    const posAcc = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
      .setBuffer(buf);
    const zeroDelta = doc.createAccessor().setType("VEC3").setArray(new Float32Array(9)).setBuffer(buf);
    const activeDelta = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([0, 0.05, 0, 0, 0, 0, 0, 0, 0]))
      .setBuffer(buf);

    const bodyPrim = doc
      .createPrimitive()
      .setMaterial(bodyMat)
      .setAttribute("POSITION", posAcc)
      .addTarget(doc.createPrimitiveTarget().setAttribute("POSITION", zeroDelta))
      .addTarget(doc.createPrimitiveTarget().setAttribute("POSITION", zeroDelta));
    const headPrim = doc
      .createPrimitive()
      .setMaterial(headMat)
      .setAttribute("POSITION", posAcc)
      .addTarget(doc.createPrimitiveTarget().setAttribute("POSITION", zeroDelta))
      .addTarget(doc.createPrimitiveTarget().setAttribute("POSITION", activeDelta));

    const mesh = doc.createMesh("Avatar").addPrimitive(bodyPrim).addPrimitive(headPrim);
    mesh.setExtras({ targetNames: ["zeroShape", "smile"] });
    const node = doc.createNode("AvatarNode").setMesh(mesh);
    doc.createScene("Scene").addChild(node);

    await optimizeCastDocument(doc);

    const bodySpec = bodyMat.getExtension<ReturnType<KHRMaterialsSpecular["createSpecular"]>>("KHR_materials_specular");
    const headSpec = headMat.getExtension<ReturnType<KHRMaterialsSpecular["createSpecular"]>>("KHR_materials_specular");
    expect(bodySpec?.getSpecularTexture()).toBeNull();
    expect(headSpec?.getSpecularTexture()).toBe(varyingTex);

    const meshes = doc.getRoot().listMeshes();
    const outBodyMesh = meshes.find((m) => m.listPrimitives().some((p) => p.getMaterial() === bodyMat))!;
    const outHeadMesh = meshes.find((m) => m.listPrimitives().some((p) => p.getMaterial() === headMat))!;
    expect(outBodyMesh).not.toBe(outHeadMesh);
    expect(outBodyMesh.listPrimitives()[0]!.listTargets().length).toBe(0);
    expect(outHeadMesh.listPrimitives()[0]!.listTargets().length).toBe(1);
    expect(outHeadMesh.getExtras().targetNames).toEqual(["smile"]);
  });

  test("shader hooks use constant customProgramCacheKey with uniforms and skin guards pore noise when uSkinPoreStrength <= 1e-4", () => {
    const m1 = new THREE.MeshStandardMaterial({ name: "a_head" });
    const m2 = new THREE.MeshStandardMaterial({ name: "b_head" });
    mattePaintedHair(m1, { uvCutoff: 0.5, lumaMin: 0.08, lumaMax: 0.2, specularAttenuation: 0.8 });
    mattePaintedHair(m2, { uvCutoff: 0.7, lumaMin: 0.12, lumaMax: 0.25, specularAttenuation: 0.95 });
    expect(m1.customProgramCacheKey()).toBe(m2.customProgramCacheKey());

    const c1 = new THREE.MeshStandardMaterial({ name: "a_head" });
    const c2 = new THREE.MeshStandardMaterial({ name: "b_head" });
    combHair(c1, { lumaMin: 0.02, lumaMax: 0.09, indirectSpecularFloor: 0.25 });
    combHair(c2, { lumaMin: 0.05, lumaMax: 0.14, indirectSpecularFloor: 0.5 });
    expect(c1.customProgramCacheKey()).toBe(c2.customProgramCacheKey());

    const g1 = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "a_head" })));
    const g2 = new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ name: "b_head" })));
    const d1 = dullScalp(g1, { roughness: 0.9, specularScale: 0.05 });
    const d2 = dullScalp(g2, { roughness: 0.98, specularScale: 0.2 });
    expect(d1.materials[0]!.customProgramCacheKey()).toBe(d2.materials[0]!.customProgramCacheKey());

    const fPlain = new THREE.MeshPhysicalMaterial({ name: "cloth_plain" });
    const fDenim = new THREE.MeshPhysicalMaterial({ name: "cloth_denim" });
    applyFabricWeave(fPlain, { kind: "plain" });
    applyFabricWeave(fDenim, { kind: "denim" });
    expect(fPlain.customProgramCacheKey()).toBe("ra-fabric-v1");
    expect(fDenim.customProgramCacheKey()).toBe("ra-fabric-v1");

    const vatActorA = makeSimpleSkinnedActor();
    const vatActorB = makeSimpleSkinnedActor();
    const walkClip = new THREE.AnimationClip("walk", 1, [
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 1, 0, 0, 1, 0]),
    ]);
    const baked6 = bakeVatActor(vatActorA, { walk: walkClip }, { framesPerAct: 6 });
    const baked10 = bakeVatActor(vatActorB, { walk: walkClip }, { framesPerAct: 10 });
    const crowd6 = createVatCrowd(baked6, [{ x: 0, z: 0, yaw: 0 }]);
    const crowd10 = createVatCrowd(baked10, [{ x: 0, z: 0, yaw: 0 }]);
    expect(crowd6.material.customProgramCacheKey()).toBe(crowd10.material.customProgramCacheKey());
    expect(crowd6.depthMaterial.customProgramCacheKey()).toBe(crowd10.depthMaterial.customProgramCacheKey());
    crowd6.dispose();
    crowd10.dispose();

    const skinMat = new THREE.MeshPhysicalMaterial({ name: "hero_head" });
    applyRealisticSkin(skinMat, { poreStrength: 0 });
    const shader = {
      vertexShader: "#include <common>\n#include <project_vertex>",
      fragmentShader:
        "#include <common>\n#include <lights_physical_pars_fragment>\n#include <color_fragment>\n#include <roughnessmap_fragment>\n#include <normal_fragment_maps>\n#include <lights_physical_fragment>",
      uniforms: {} as Record<string, { value: unknown }>,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    skinMat.onBeforeCompile(shader, {} as THREE.WebGLRenderer);
    const idxGuard = shader.fragmentShader.indexOf("if ( uSkinPoreStrength > 1e-4 )");
    const idxCall = shader.fragmentShader.lastIndexOf("raSkinPoreField(");
    expect(idxGuard).toBeGreaterThan(-1);
    expect(idxCall).toBeGreaterThan(idxGuard);
  });
});
