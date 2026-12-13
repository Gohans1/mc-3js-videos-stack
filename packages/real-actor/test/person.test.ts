import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import {
  dressPerson,
  MIXAMO_TO_MIXAMO,
  motionFor,
  RIGIFY_TO_MIXAMO,
  UE_TO_MIXAMO,
} from "../src/person";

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

describe("dressPerson finds hair and face details by MakeHuman object type", () => {
  test("hair named after its style uses alphaToCoverage by default, eyes and clothes stay solid, and cutoutMode alphaHash opts in", () => {
    const { person, parts } = makehumanPerson();
    dressPerson(person);
    expect(material(parts.hair).alphaToCoverage).toBe(true);
    expect(material(parts.hair).alphaTest).toBeCloseTo(0.35, 5);
    expect(material(parts.hair).alphaHash).toBe(false);
    expect(material(parts.brows).alphaToCoverage).toBe(true);
    expect(material(parts.brows).alphaTest).toBeCloseTo(0.35, 5);
    expect(material(parts.brows).alphaHash).toBe(false);
    expect(material(parts.eyes).alphaHash).toBe(false);
    expect(material(parts.eyes).alphaToCoverage).toBe(false);
    expect(material(parts.eyes).alphaTest).toBe(0);
    expect(material(parts.shirt).alphaHash).toBe(false);
    expect(material(parts.shirt).alphaToCoverage).toBe(false);

    const offline = makehumanPerson();
    dressPerson(offline.person, { cutoutMode: "alphaHash" });
    expect(material(offline.parts.hair).alphaHash).toBe(true);
    expect(material(offline.parts.hair).alphaToCoverage).toBe(false);
    expect(material(offline.parts.brows).alphaHash).toBe(true);
    expect(material(offline.parts.eyes).alphaHash).toBe(false);
    expect(material(offline.parts.shirt).alphaHash).toBe(false);
  });

  test("a mannequin hides hair, brows, eyes and teeth and turns the body to clay", () => {
    const { person, parts } = makehumanPerson();
    dressPerson(person, { mannequin: true });
    expect([parts.hair, parts.brows, parts.eyes, parts.teeth].map((m) => m.visible)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(material(parts.body).name).toBe("mannequin");
    expect(parts.shirt.visible).toBe(true);
  });

  test("a hair colour tints hair and brows and leaves clothes as they were", () => {
    const { person, parts } = makehumanPerson();
    dressPerson(person, { hair: "#2a2421" });
    expect(material(parts.hair).color.getHexString()).toBe("2a2421");
    expect(material(parts.brows).color.getHexString()).toBe("2a2421");
    expect(material(parts.shirt).color.getHexString()).toBe("ffffff");
  });

  test("a dye paints the clothes whose material name has that word one flat colour, texture dropped", () => {
    const { person, parts } = makehumanPerson();
    material(parts.shirt).map = new THREE.Texture();
    dressPerson(person, { dye: { fisherman_sweater: "#1c2a4a" } });
    expect(material(parts.shirt).color.getHexString()).toBe("1c2a4a");
    expect(material(parts.shirt).map).toBeNull();
    expect(material(parts.body).color.getHexString()).toBe("ffffff");
  });

  test("a dye that matches nothing names the materials the person has", () => {
    const { person } = makehumanPerson();
    expect(() => dressPerson(person, { dye: { police_jacket: "#1c2a4a" } })).toThrow(
      /police_jacket.*Human\.toigo_fisherman_sweater/,
    );
  });

  test("a scanned person with no MakeHuman parts turns to clay whole, its see-through hair cards hidden", () => {
    const body = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "m014_body" }),
    );
    const hairCards = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "m014_opacity", transparent: true }),
    );
    dressPerson(new THREE.Group().add(body, hairCards), { mannequin: true });
    expect(material(body).name).toBe("mannequin");
    expect(hairCards.visible).toBe(false);
  });

  test("a scanned person dressed once then turned to mannequin still hides its alpha-hashed hair cards", () => {
    const body = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "m014_body" }),
    );
    const hairCards = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "m014_opacity", transparent: true }),
    );
    const person = new THREE.Group().add(body, hairCards);
    dressPerson(person, {});
    dressPerson(person, { mannequin: true });
    expect(material(body).name).toBe("mannequin");
    expect(hairCards.visible).toBe(false);
  });

  test("a MakeHuman mannequin still dyes its visible clothes while turning skin to clay", () => {
    const { person, parts } = makehumanPerson();
    material(parts.shirt).map = new THREE.Texture();
    dressPerson(person, { mannequin: true, dye: { fisherman_sweater: "#1c2a4a" } });
    expect(material(parts.body).name).toBe("mannequin");
    expect(parts.hair.visible).toBe(false);
    expect(material(parts.shirt).color.getHexString()).toBe("1c2a4a");
    expect(material(parts.shirt).map).toBeNull();
  });

  test("dyeing a hidden or clay part on a MakeHuman mannequin fails instead of silently doing nothing", () => {
    const { person } = makehumanPerson();
    expect(() => dressPerson(person, { mannequin: true, dye: { body: "#1c2a4a" } })).toThrow(
      /body.*Human\.toigo_fisherman_sweater/,
    );
  });

  test("dye on a non-recipe mannequin fails loudly because every mesh turns to clay", () => {
    const body = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "m014_body" }),
    );
    expect(() =>
      dressPerson(new THREE.Group().add(body), { mannequin: true, dye: { m014_body: "#1c2a4a" } }),
    ).toThrow(/dye.*mannequin/);
  });

  test("hair tint with mannequin fails loudly because hair is hidden on mannequins", () => {
    const { person } = makehumanPerson();
    expect(() => dressPerson(person, { mannequin: true, hair: "#2a2421" })).toThrow(
      /hair.*mannequin/,
    );
    const body = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "m014_body" }),
    );
    expect(() =>
      dressPerson(new THREE.Group().add(body), { mannequin: true, hair: "#2a2421" }),
    ).toThrow(/hair.*mannequin/);
  });

  test("hair tint on a non-recipe person with no Hair mesh fails loudly", () => {
    const body = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({ name: "m014_body" }),
    );
    expect(() => dressPerson(new THREE.Group().add(body), { hair: "#2a2421" })).toThrow(/hair/i);
  });

  test("raises plastic skin and vinyl cloth roughness floors, adds wet eye catchlights, and applies physical sheen/EON diffuse", () => {
    const { person, parts } = makehumanPerson();
    const bodyMat = new THREE.MeshPhysicalMaterial({ name: "Human.body", roughness: 0.45 });
    parts.body.material = bodyMat;
    material(parts.shirt).roughness = 0.5;
    const eyeMat = new THREE.MeshPhysicalMaterial({ name: "Human.eyes", roughness: 0.45 });
    parts.eyes.material = eyeMat;
    const browMat = new THREE.MeshPhysicalMaterial({ name: "Human.eyebrow004", roughness: 0.2 });
    parts.brows.material = browMat;
    const lashes = part("Eyelashes", "Human.eyelashes01");
    const lashMat = new THREE.MeshPhysicalMaterial({ name: "Human.eyelashes01", roughness: 0.2 });
    lashes.material = lashMat;
    person.add(lashes);
    material(parts.teeth).roughness = 0.25;
    const glossyJacket = part("Clothes", "Human.leather_jacket");
    const jacketMat = new THREE.MeshPhysicalMaterial({
      name: "Human.leather_jacket",
      roughness: 0.42,
      specularIntensity: 1.0,
    });
    glossyJacket.material = jacketMat;
    const mappedPants = part("Clothes", "Human.mapped_pants");
    const mappedMat = material(mappedPants);
    mappedMat.roughness = 0.4;
    mappedMat.roughnessMap = new THREE.Texture();
    person.add(glossyJacket, mappedPants);

    dressPerson(person);

    expect(bodyMat.roughness).toBeGreaterThanOrEqual(0.58);
    expect(bodyMat.sheen).toBeGreaterThanOrEqual(0.18);
    expect(
      (bodyMat as unknown as { diffuseRoughness: number }).diffuseRoughness,
    ).toBeGreaterThanOrEqual(0.35);
    expect(material(parts.shirt).roughness).toBeGreaterThanOrEqual(0.8);
    expect(eyeMat.roughness).toBeLessThanOrEqual(0.08);
    expect(eyeMat.clearcoat).toBeGreaterThanOrEqual(0.9);
    expect(eyeMat.clearcoatRoughness).toBeLessThanOrEqual(0.05);
    expect(browMat.roughness).toBeGreaterThanOrEqual(0.62);
    expect(browMat.clearcoat).toBe(0);
    expect(lashMat.roughness).toBeGreaterThanOrEqual(0.62);
    expect(lashMat.clearcoat).toBe(0);
    expect(material(parts.teeth).roughness).toBeCloseTo(0.25, 5);
    expect(jacketMat.roughness).toBeGreaterThanOrEqual(0.8);
    expect(jacketMat.specularIntensity).toBeLessThanOrEqual(0.35);
    expect(jacketMat.sheen).toBeGreaterThanOrEqual(0.25);
    expect(jacketMat.sheenColor.r + jacketMat.sheenColor.g + jacketMat.sheenColor.b).toBeGreaterThan(
      0.5,
    );
    expect(
      (jacketMat as unknown as { diffuseRoughness: number }).diffuseRoughness,
    ).toBeGreaterThanOrEqual(0.5);
    expect(mappedMat.roughness).toBeCloseTo(0.4, 5);

    const rb = new THREE.Group();
    const rbBodyMat = new THREE.MeshPhysicalMaterial({ name: "m02_body", roughness: 0.3 });
    const rbHeadMat = new THREE.MeshPhysicalMaterial({ name: "m02_head", roughness: 0.3 });
    const rbOpacityMat = new THREE.MeshPhysicalMaterial({
      name: "m02_opacity",
      roughness: 0.25,
      transparent: true,
    });
    rb.add(
      new THREE.Mesh(new THREE.BufferGeometry(), rbBodyMat),
      new THREE.Mesh(new THREE.BufferGeometry(), rbHeadMat),
      new THREE.Mesh(new THREE.BufferGeometry(), rbOpacityMat),
    );
    dressPerson(rb);
    expect(rbOpacityMat.roughness).toBeGreaterThanOrEqual(0.62);
    expect([rbOpacityMat.sheen, rbOpacityMat.clearcoat]).toEqual([0, 0]);
    expect([rbBodyMat.sheen, rbHeadMat.sheen]).toEqual([0, 0]);
    expect(
      (rbBodyMat as unknown as { diffuseRoughness: number }).diffuseRoughness,
    ).toBeGreaterThanOrEqual(0.35);
  });
});

function boneAt(name: string, at: [number, number, number], parent?: THREE.Object3D) {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...at);
  parent?.add(b);
  return b;
}

function humanoid(
  names: {
    hips: string;
    spine: string;
    spine1: string;
    spine2: string;
    neck: string;
    head: string;
    clavL: string;
    clavR: string;
    armL: string;
    armR: string;
    foreL: string;
    foreR: string;
    handL: string;
    handR: string;
    thighL: string;
    thighR: string;
    legL: string;
    legR: string;
    footL: string;
    footR: string;
    toeL: string;
    toeR: string;
    fingers: string[];
  },
  clavLift = 0,
) {
  const root = new THREE.Group();
  const hips = boneAt(names.hips, [0, 1, 0], root);
  const spine = boneAt(names.spine, [0, 0.15, 0], hips);
  const spine1 = boneAt(names.spine1, [0, 0.15, 0], spine);
  const spine2 = boneAt(names.spine2, [0, 0.15, 0], spine1);
  const neck = boneAt(names.neck, [0, 0.15, 0], spine2);
  boneAt(names.head, [0, 0.15, 0], neck);
  const clavL = boneAt(names.clavL, [0.05, 0.1, 0], spine2);
  clavL.rotation.z = clavLift;
  const armL = boneAt(names.armL, [0.15, 0, 0], clavL);
  const foreL = boneAt(names.foreL, [0.25, 0, 0], armL);
  const handL = boneAt(names.handL, [0.25, 0, 0], foreL);
  const clavR = boneAt(names.clavR, [-0.05, 0.1, 0], spine2);
  clavR.rotation.z = -clavLift;
  const armR = boneAt(names.armR, [-0.15, 0, 0], clavR);
  const foreR = boneAt(names.foreR, [-0.25, 0, 0], armR);
  const handR = boneAt(names.handR, [-0.25, 0, 0], foreR);
  for (const [i, f] of names.fingers.entries())
    boneAt(f, [i % 2 ? -0.05 : 0.05, 0, 0], i % 2 ? handR : handL);
  const thighL = boneAt(names.thighL, [0.1, -0.05, 0], hips);
  const legL = boneAt(names.legL, [0, -0.45, 0], thighL);
  const footL = boneAt(names.footL, [0, -0.45, 0], legL);
  const toeL = boneAt(names.toeL, [0, -0.05, 0.12], footL);
  const thighR = boneAt(names.thighR, [-0.1, -0.05, 0], hips);
  const legR = boneAt(names.legR, [0, -0.45, 0], thighR);
  const footR = boneAt(names.footR, [0, -0.45, 0], legR);
  boneAt(names.toeR, [0, -0.05, 0.12], footR);
  root.updateMatrixWorld(true);
  return { root, spine1, spine2, neck, clavL, armL, foreL, footL, toeL };
}

const RIG_SHAPES = {
  mixamo: {
    hips: "mixamorigHips",
    spine: "mixamorigSpine",
    spine1: "mixamorigSpine1",
    spine2: "mixamorigSpine2",
    neck: "mixamorigNeck",
    head: "mixamorigHead",
    clavL: "mixamorigLeftShoulder",
    clavR: "mixamorigRightShoulder",
    armL: "mixamorigLeftArm",
    armR: "mixamorigRightArm",
    foreL: "mixamorigLeftForeArm",
    foreR: "mixamorigRightForeArm",
    handL: "mixamorigLeftHand",
    handR: "mixamorigRightHand",
    thighL: "mixamorigLeftUpLeg",
    thighR: "mixamorigRightUpLeg",
    legL: "mixamorigLeftLeg",
    legR: "mixamorigRightLeg",
    footL: "mixamorigLeftFoot",
    footR: "mixamorigRightFoot",
    toeL: "mixamorigLeftToeBase",
    toeR: "mixamorigRightToeBase",
    fingers: Object.keys(MIXAMO_TO_MIXAMO).filter((k) => k.includes("Hand") && !k.endsWith("Hand")),
  },
  ue: {
    hips: "pelvis",
    spine: "spine_01",
    spine1: "spine_02",
    spine2: "spine_03",
    neck: "neck_01",
    head: "Head",
    clavL: "clavicle_l",
    clavR: "clavicle_r",
    armL: "upperarm_l",
    armR: "upperarm_r",
    foreL: "lowerarm_l",
    foreR: "lowerarm_r",
    handL: "hand_l",
    handR: "hand_r",
    thighL: "thigh_l",
    thighR: "thigh_r",
    legL: "calf_l",
    legR: "calf_r",
    footL: "foot_l",
    footR: "foot_r",
    toeL: "ball_l",
    toeR: "ball_r",
    fingers: Object.keys(UE_TO_MIXAMO).filter((k) => /_0[123]_[lr]$/.test(k)),
  },
  rigify: {
    hips: "DEF-hips",
    spine: "DEF-spine001",
    spine1: "DEF-spine002",
    spine2: "DEF-spine003",
    neck: "DEF-neck",
    head: "DEF-head",
    clavL: "DEF-shoulderL",
    clavR: "DEF-shoulderR",
    armL: "DEF-upper_armL",
    armR: "DEF-upper_armR",
    foreL: "DEF-forearmL",
    foreR: "DEF-forearmR",
    handL: "DEF-handL",
    handR: "DEF-handR",
    thighL: "DEF-thighL",
    thighR: "DEF-thighR",
    legL: "DEF-shinL",
    legR: "DEF-shinR",
    footL: "DEF-footL",
    footR: "DEF-footR",
    toeL: "DEF-toeL",
    toeR: "DEF-toeR",
    fingers: Object.keys(RIGIFY_TO_MIXAMO).filter((k) => /0[123][LR]$/.test(k)),
  },
} as const;

const dirBetween = (root: THREE.Object3D, from: THREE.Object3D, to: THREE.Object3D) => {
  root.updateMatrixWorld(true);
  return to
    .getWorldPosition(new THREE.Vector3())
    .sub(from.getWorldPosition(new THREE.Vector3()))
    .normalize();
};

describe("motionFor preserves MakeHuman axial/clavicle/foot rest anatomy while aligning limbs", () => {
  test.each(["mixamo", "ue", "rigify"] as const)(
    "%s preserves sloping clavicles, S-curve spine, and flat feet at rest while transferring shrug deltas and A-pose arm direction",
    (rigName) => {
      const shape = RIG_SHAPES[rigName];
      const src = humanoid(shape, 0);
      const dst = humanoid(RIG_SHAPES.mixamo, -0.55);
      dst.spine1.rotation.x = -0.35;
      dst.spine2.rotation.x = 0.25;
      dst.armL.rotation.z = -0.8;
      dst.toeL.position.set(0, -0.03, 0.12);
      src.toeL.position.set(0, -0.09, 0.11);
      src.clavL.position.set(0.05, 0.16, 0);
      src.root.updateMatrixWorld(true);
      dst.root.updateMatrixWorld(true);

      const dstRestClav = dirBetween(dst.root, dst.clavL, dst.armL);
      const dstRestSpine1 = dirBetween(dst.root, dst.spine1, dst.spine2);
      const dstRestSpine2 = dirBetween(dst.root, dst.spine2, dst.neck);
      const dstRestFoot = dirBetween(dst.root, dst.footL, dst.toeL);

      const shrug = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        THREE.MathUtils.degToRad(25),
      );
      const armRaise = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1),
        THREE.MathUtils.degToRad(20),
      );
      const clip = new THREE.AnimationClip("shrug", 1, [
        new THREE.QuaternionKeyframeTrack(
          `${shape.clavL}.quaternion`,
          [0, 1],
          [0, 0, 0, 1, ...shrug.toArray()],
        ),
        new THREE.QuaternionKeyframeTrack(
          `${shape.armL}.quaternion`,
          [0, 1],
          [0, 0, 0, 1, ...armRaise.toArray()],
        ),
      ]);

      const out = motionFor(dst.root, clip, src.root, rigName, 10);
      const srcMixer = new THREE.AnimationMixer(src.root);
      const dstMixer = new THREE.AnimationMixer(dst.root);
      for (const [m, c] of [
        [srcMixer, clip],
        [dstMixer, out],
      ] as const) {
        const a = m.clipAction(c);
        a.setLoop(THREE.LoopOnce, 1);
        a.clampWhenFinished = true;
        a.play();
      }

      srcMixer.setTime(0);
      dstMixer.setTime(0);
      expect(dirBetween(dst.root, dst.clavL, dst.armL).angleTo(dstRestClav)).toBeLessThan(1e-3);
      expect(dirBetween(dst.root, dst.spine1, dst.spine2).angleTo(dstRestSpine1)).toBeLessThan(
        1e-3,
      );
      expect(dirBetween(dst.root, dst.spine2, dst.neck).angleTo(dstRestSpine2)).toBeLessThan(1e-3);
      expect(dirBetween(dst.root, dst.footL, dst.toeL).angleTo(dstRestFoot)).toBeLessThan(1e-3);
      expect(
        dirBetween(dst.root, dst.armL, dst.foreL).angleTo(
          dirBetween(src.root, src.armL, src.foreL),
        ),
      ).toBeLessThan(1e-3);

      srcMixer.setTime(1);
      dstMixer.setTime(1);
      const expectedShrugDir = dstRestClav.clone().applyQuaternion(shrug);
      expect(dirBetween(dst.root, dst.clavL, dst.armL).angleTo(expectedShrugDir)).toBeLessThan(
        1e-3,
      );
      expect(dirBetween(dst.root, dst.spine2, dst.neck).angleTo(dstRestSpine2)).toBeLessThan(1e-3);
      expect(
        dirBetween(dst.root, dst.armL, dst.foreL).angleTo(
          dirBetween(src.root, src.armL, src.foreL),
        ),
      ).toBeLessThan(1e-3);
    },
  );
});
