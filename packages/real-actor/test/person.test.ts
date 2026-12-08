import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { dressPerson } from "../src/person";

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
  test("hair named after its style still gets a cut-out edge, clothes stay solid", () => {
    const { person, parts } = makehumanPerson();
    dressPerson(person);
    expect(material(parts.hair).alphaHash).toBe(true);
    expect(material(parts.brows).alphaHash).toBe(true);
    expect(material(parts.shirt).alphaHash).toBe(false);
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
});
