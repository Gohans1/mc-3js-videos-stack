import { describe, expect, it } from "bun:test";
import * as THREE from "three";

import { dress, undress, wardrobeOf } from "../src/wardrobe";

const bone = (name: string, x: number, y: number) => {
  const b = new THREE.Bone();
  b.name = `mixamorig${name}`;
  b.position.set(x, y, 0);
  return b;
};

function standingPerson(body?: THREE.BufferGeometry, material = "m002_body") {
  const person = new THREE.Group();
  person.name = "Extra";
  const bones = ["Left", "Right"].flatMap((side) => {
    const s = side === "Left" ? 1 : -1;
    return [
      bone(`${side}ForeArm`, 0.3 * s, 1.4),
      bone(`${side}Hand`, 0.6 * s, 1.4),
      bone(`${side}HandIndex1`, 0.65 * s, 1.4),
    ];
  });
  bones.push(bone("Head", 0, 1.7));
  person.add(...bones);
  person.updateMatrixWorld(true);
  if (body) {
    const skin = new THREE.SkinnedMesh(body, new THREE.MeshStandardMaterial({ name: material }));
    person.add(skin);
    skin.bind(new THREE.Skeleton(bones));
  }
  return { person, bones: new Map(bones.map((b) => [b.name.slice("mixamorig".length), b])) };
}

const at = (mesh: THREE.SkinnedMesh, i: number) => {
  mesh.updateMatrixWorld(true);
  mesh.skeleton.update();
  return mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
};

function garmentScene() {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([0.3, 1.4, 0, 0.6, 1.4, 0, 0, 1.7, 0], 3));
  const joint = [1, 2, 3].flatMap((b) => [b / 255, 0, 0, 0]);
  g.setAttribute("_joint", new THREE.Float32BufferAttribute(joint, 4));
  g.setAttribute("_weight", new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ name: "wool" }));
  mesh.name = "Field_jacket";
  mesh.userData.bones = "Hips,LeftForeArm,LeftHand,Head";
  return new THREE.Group().add(mesh);
}

describe("real-actor/wardrobe fitted garments", () => {
  it("binds each corner of a garment to the person's bone of that name, wherever they stand", () => {
    const { person, bones } = standingPerson();
    person.position.set(5, 0, 2);
    const worn = dress(person, wardrobeOf(garmentScene()), ["Field jacket"])["Field jacket"]![0]!;
    for (const [i, v] of at(worn, 1).toArray().entries()) expect(v).toBeCloseTo([5.6, 1.4, 2][i]!);
    bones.get("LeftHand")!.position.y = 1.9;
    person.updateMatrixWorld(true);
    expect(at(worn, 1).y).toBeCloseTo(1.9);
    expect(at(worn, 0).y).toBeCloseTo(1.4);
  });

  it("names the garments it has when asked for one it lacks", () => {
    const { person } = standingPerson();
    expect(() => dress(person, wardrobeOf(garmentScene()), ["Cape"])).toThrow(/Cape.*Field jacket/);
  });

  it("refuses to undress a person with no Rocketbox body instead of leaving them as they were", () => {
    const skin = new THREE.BufferGeometry();
    skin.setAttribute("position", new THREE.Float32BufferAttribute([0, 1.7, 0], 3));
    skin.setAttribute("skinIndex", new THREE.Uint16BufferAttribute([6, 0, 0, 0], 4));
    skin.setAttribute("skinWeight", new THREE.Float32BufferAttribute([1, 0, 0, 0], 4));
    const { person } = standingPerson(skin, "Human.body");
    expect(() => undress(person)).toThrow(/Extra.*Rocketbox/);
  });

  it("undress keeps only the skin with fingers on it, not a watch on the wrist", () => {
    const g = new THREE.BufferGeometry();
    const hand = [0.6, 1.4, 0, 0.65, 1.4, 0, 0.6, 1.45, 0];
    const watch = [0.6, 1.3, 0, 0.61, 1.3, 0, 0.6, 1.31, 0];
    const chest = [0, 1.7, 0, 0.1, 1.7, 0, 0, 1.75, 0];
    g.setAttribute("position", new THREE.Float32BufferAttribute([...hand, ...watch, ...chest], 3));
    const skin = [1, 2, 1, 1, 1, 1, 6, 6, 6].flatMap((b) => [b, 0, 0, 0]);
    g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skin, 4));
    g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(Array(9).fill([1, 0, 0, 0]).flat(), 4));
    g.setIndex([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    const { person } = standingPerson(g);
    undress(person);
    const body = person.children.find((o) => o instanceof THREE.SkinnedMesh) as THREE.SkinnedMesh;
    expect([...body.geometry.index!.array]).toEqual([0, 1, 2]);
  });
});
