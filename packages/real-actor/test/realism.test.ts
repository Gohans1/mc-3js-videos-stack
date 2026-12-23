import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  applyFabricWeave,
  applyWetSkinAndRain,
  bakeFabricWeaveNormalMap,
  createColdBreath,
} from "../src/actor-fx";
import {
  applyRealisticEyes,
  detectIrisCenter,
  EYE_HANDLE_USERDATA_KEY,
  getRealisticEyesHandle,
} from "../src/eyes";
import { setFace } from "../src/face";
import { applyRealisticHair, configureHairTransparency } from "../src/hair";
import { dressPerson } from "../src/person";
import { applyRealisticSkin, bakePreIntegratedSkinLUT, SKIN_MASK_LAYER } from "../src/skin";

function part(objectType: string, materialName: string) {
  const mesh = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshStandardMaterial({ name: materialName }),
  );
  mesh.userData.MhObjectType = objectType;
  return mesh;
}

function makehumanPerson() {
  const person = new THREE.Group();
  const parts = {
    body: part("Basemesh", "Human.body"),
    hair: part("Hair", "Human.ponytail01"),
    brows: part("Eyebrows", "Human.eyebrow004"),
    eyes: part("Eyes", "Human.high-poly"),
    teeth: part("Teeth", "Human.teeth_base"),
    shirt: part("Clothes", "Human.toigo_fisherman_sweater"),
  };
  person.add(...Object.values(parts));
  return { person, parts };
}

const material = (mesh: THREE.Mesh) => mesh.material as THREE.MeshStandardMaterial;

describe("real-actor photoreal shaders and actor effects", () => {
  test("dressPerson grooms Rocketbox hair only for a look that asks for it", () => {
    const hairOf = (look: Parameters<typeof dressPerson>[1]) => {
      const cards = new THREE.Mesh(
        new THREE.BoxGeometry(0.2, 0.2, 0.2),
        new THREE.MeshStandardMaterial({ name: "m014_opacity", transparent: true }),
      );
      dressPerson(new THREE.Group().add(cards), look);
      const normals = cards.geometry.getAttribute("normal");
      const lowest = Math.min(...Array.from({ length: normals.count }, (_, i) => normals.getY(i)));
      return { hair: material(cards), lowest };
    };
    expect(hairOf({}).hair.customProgramCacheKey()).not.toContain("ra-groom-hair-v1");
    const groomed = hairOf({ realism: { groomHair: true } });
    expect(groomed.hair.customProgramCacheKey()).toContain("ra-groom-hair-v1");
    expect(groomed.hair.alphaTest).toBeCloseTo(0.45, 5);
    expect(groomed.lowest).toBeGreaterThanOrEqual(0);
  });

  test("skin LUT, eyes blink occlusion via setFace, hair transparency, fabric weave, rain, and cold breath work seek-independently", () => {
    const lutA = bakePreIntegratedSkinLUT(64, 16);
    const lutB = bakePreIntegratedSkinLUT(64, 16);
    expect(lutA).toBe(lutB);
    expect(lutA.colorSpace).toBe(THREE.LinearSRGBColorSpace);
    const data = lutA.image.data as Uint8Array;
    const midCurvRow = 12 * 64;
    const terminatorIdx = (midCurvRow + 32) * 4;
    expect(data[terminatorIdx]!).toBeGreaterThan(data[terminatorIdx + 2]!);

    const { person, parts } = makehumanPerson();
    parts.body.morphTargetDictionary = { eyeBlinkLeft: 0, eyeBlinkRight: 1 };
    parts.body.morphTargetInfluences = [0, 0];
    dressPerson(person);
    expect(parts.body.layers.isEnabled(SKIN_MASK_LAYER)).toBe(true);
    expect(person.userData[EYE_HANDLE_USERDATA_KEY]).toBeUndefined();
    const origEyes = getRealisticEyesHandle(person)!;
    expect(origEyes).toBeDefined();
    expect(material(parts.body).customProgramCacheKey()).toContain("ra-skin-v1");
    expect(material(parts.eyes).customProgramCacheKey()).toContain("ra-eyes-v1");
    expect(material(parts.hair).customProgramCacheKey()).toContain("ra-hair-v1");
    expect(material(parts.shirt).customProgramCacheKey()).toContain("ra-fabric-v1");

    let capturedBlink: [number, number] = [-1, -1];
    const origSetBlink = origEyes.setBlinkOcclusion.bind(origEyes);
    origEyes.setBlinkOcclusion = (l: number, r = l) => {
      capturedBlink = [l, r];
      origSetBlink(l, r);
    };
    setFace(person, { eyeBlinkLeft: 0.7, eyeBlinkRight: 0.25 });
    expect(capturedBlink).toEqual([0.7, 0.25]);
    setFace(person, {});
    expect(capturedBlink).toEqual([0, 0]);

    const eyeSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.012, 16, 12),
      new THREE.MeshStandardMaterial(),
    );
    const detected = detectIrisCenter(eyeSphere);
    expect(detected.detected).toBe(true);
    const eyeHandle = applyRealisticEyes(eyeSphere);
    eyeHandle.setPupilDilation(0.8);
    eyeHandle.setSaccade(1.5);
    eyeHandle.dispose();

    const skinMat = new THREE.MeshPhysicalMaterial({ name: "skin" });
    const skinHandle = applyRealisticSkin(skinMat);
    skinHandle.setWetness(0.5);
    skinHandle.setFlush(0.2);
    skinHandle.setMelanin(0.15);
    skinHandle.setPoreStrength(0.4);
    const rainHandle = applyWetSkinAndRain(skinMat);
    expect(skinMat.customProgramCacheKey()).toContain("ra-skin-v1");
    expect(skinMat.customProgramCacheKey()).toContain("ra-wet-rain-v1");
    rainHandle.update(2.25);
    rainHandle.dispose();
    expect(skinMat.customProgramCacheKey()).toContain("ra-skin-v1");
    expect(skinMat.customProgramCacheKey()).not.toContain("ra-wet-rain-v1");
    skinHandle.dispose();

    const hairMat = new THREE.MeshStandardMaterial({ name: "hair" });
    expect(configureHairTransparency(hairMat, { samples: 8 })).toBe("alphaHash");
    expect(hairMat.alphaHash).toBe(true);
    const hairHandle = applyRealisticHair(hairMat, { transparencyMode: "alphaToCoverage" });
    expect(hairMat.alphaToCoverage).toBe(true);
    expect(hairMat.alphaHash).toBe(false);
    hairHandle.dispose();

    const weaveMap = bakeFabricWeaveNormalMap("denim", 32);
    expect(weaveMap.colorSpace).toBe(THREE.LinearSRGBColorSpace);
    const clothHandle = applyFabricWeave(new THREE.MeshPhysicalMaterial({ name: "jeans" }), {
      kind: "denim",
    });
    clothHandle.dispose();

    const breath = createColdBreath(person);
    breath.update(1.7);
    const attr = (breath.group.children[0] as THREE.Mesh).geometry.getAttribute(
      "aPuffOffset",
    ) as THREE.BufferAttribute;
    const snapA = Array.from(attr.array as Float32Array);
    breath.update(4.9);
    breath.update(1.7);
    expect(Array.from(attr.array as Float32Array)).toEqual(snapA);
    breath.dispose();

    const outerMat = new THREE.MeshPhysicalMaterial({ name: "outer-hook-skin" });
    const innerSkin = applyRealisticSkin(outerMat);
    let outerRan = false;
    const prevCompile = outerMat.onBeforeCompile;
    const outerCompile: THREE.Material["onBeforeCompile"] = function (shader, renderer) {
      prevCompile.call(this, shader, renderer);
      outerRan = true;
    };
    outerMat.onBeforeCompile = outerCompile;
    innerSkin.dispose();
    expect(outerMat.onBeforeCompile).toBe(outerCompile);
    outerMat.onBeforeCompile(
      { vertexShader: "", fragmentShader: "", uniforms: {} } as unknown as THREE.WebGLProgramParametersWithUniforms,
      {} as THREE.WebGLRenderer,
    );
    expect(outerRan).toBe(true);
    outerMat.dispose();
  });
});
