import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { pickPart, scatterModel } from "../src/assets";

function makeSkinnedMesh(name: string, bones: THREE.Bone[]): THREE.SkinnedMesh {
  const geom = new THREE.BoxGeometry(1, 1, 1);
  const count = geom.getAttribute("position").count;
  geom.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
  const weights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) weights[i * 4] = 1;
  geom.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
  const mesh = new THREE.SkinnedMesh(geom, new THREE.MeshStandardMaterial());
  mesh.name = name;
  mesh.bind(new THREE.Skeleton(bones));
  return mesh;
}

describe("pickPart extracts a named kit piece into an identity wrapper", () => {
  test("preserves cm-scale and +90deg X rotation when caller positions, rotates, and scales the wrapper", () => {
    const pack = new THREE.Group();
    pack.name = "LadyFern";
    const part = new THREE.Group();
    part.name = "SM_wdvlditia_VarA";
    part.scale.setScalar(0.01);
    part.rotation.x = Math.PI / 2;
    const geom = new THREE.BoxGeometry(180, 190, 100);
    geom.translate(20, -10, -50);
    part.add(new THREE.Mesh(geom));
    pack.add(part);

    const picked = pickPart(pack, "SM_wdvlditia_VarA");
    expect(picked.name).toBe("SM_wdvlditia_VarA");
    expect(picked.position.toArray()).toEqual([0, 0, 0]);
    expect(picked.scale.toArray()).toEqual([1, 1, 1]);

    picked.position.set(1, 0, -1);
    picked.rotation.y = 0.8;
    picked.scale.setScalar(0.8);
    picked.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(picked, true);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    expect(size.y).toBeCloseTo(0.8, 3);
    expect(size.x).toBeGreaterThan(1);
    expect(size.x).toBeLessThan(3);
    expect(box.min.y).toBeCloseTo(0, 3);
    expect(center.x).toBeCloseTo(1, 3);
    expect(center.z).toBeCloseTo(-1, 3);
  });

  test("preserves meshopt quantization translation.y and scale without sinking the piece underground", () => {
    const pack = new THREE.Group();
    pack.name = "LadyFernSlim";
    const part = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    part.name = "SM_wdvlditia_VarA";
    part.position.set(-0.067, 0.455, -0.12);
    part.scale.setScalar(0.972);
    pack.add(part);

    const picked = pickPart(pack, "SM_wdvlditia_VarA");
    picked.position.set(2, 0, -3);
    picked.rotation.y = 0.5;
    picked.scale.setScalar(0.8);
    picked.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(picked, true);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    expect(size.y).toBeCloseTo(0.972 * 0.8, 4);
    expect(box.min.y).toBeCloseTo((0.455 - 0.972 / 2) * 0.8, 4);
    expect(center.x).toBeCloseTo(2, 4);
    expect(center.z).toBeCloseTo(-3, 4);
  });

  test("centers grid-offset kit pieces on XZ by default and preserves offset when centerXZ is false", () => {
    const makeKit = () => {
      const kit = new THREE.Group();
      kit.name = "RockKit";
      const rock = new THREE.Mesh(new THREE.BoxGeometry(1, 0.8, 1));
      rock.name = "rock_a";
      rock.position.set(-2.8, 0.1, -2.12);
      kit.add(rock);
      return kit;
    };

    const centered = pickPart(makeKit(), "rock_a");
    centered.position.set(1, 0, -1);
    centered.updateMatrixWorld(true);
    const cBox = new THREE.Box3().setFromObject(centered, true);
    const cCenter = cBox.getCenter(new THREE.Vector3());
    expect(cCenter.x).toBeCloseTo(1, 4);
    expect(cCenter.z).toBeCloseTo(-1, 4);
    expect(cBox.min.y).toBeCloseTo(-0.3, 4);

    const uncentered = pickPart(makeKit(), "rock_a", { centerXZ: false });
    uncentered.position.set(1, 0, -1);
    uncentered.updateMatrixWorld(true);
    const uBox = new THREE.Box3().setFromObject(uncentered, true);
    const uCenter = uBox.getCenter(new THREE.Vector3());
    expect(uCenter.x).toBeCloseTo(1 - 2.8, 4);
    expect(uCenter.z).toBeCloseTo(-1 - 2.12, 4);
    expect(uBox.min.y).toBeCloseTo(-0.3, 4);
  });

  test("copies animations from the source model onto the picked wrapper", () => {
    const pack = new THREE.Group();
    pack.name = "AnimatedKit";
    const part = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    part.name = "Flap";
    const clip = new THREE.AnimationClip("Swing", 1, [
      new THREE.NumberKeyframeTrack("Flap.rotation[y]", [0, 1], [0, Math.PI / 2]),
    ]);
    pack.animations = [clip];
    pack.add(part);

    const picked = pickPart(pack, "Flap");
    expect(picked.animations).toEqual([clip]);
  });

  test("throws an error listing available named mesh parts when the requested part is missing", () => {
    const kit = new THREE.Group();
    kit.name = "RockKit";
    const a = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    a.name = "rock_a";
    const b = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    b.name = "rock_b";
    const empty = new THREE.Group();
    empty.name = "EmptyNode";
    kit.add(a, b, empty);

    expect(() => pickPart(kit, "rock_missing")).toThrow(/RockKit.*rock_missing.*rock_a.*rock_b/i);
  });

  test("rejects a non-mesh node and lists available mesh-bearing parts", () => {
    const model = new THREE.Group();
    model.name = "FloodLights";
    const curve = new THREE.Group();
    curve.name = "flood_lights_cable_a_curve";
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5));
    lamp.name = "flood_lights_head";
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.2, 1.5, 0.2));
    stand.name = "flood_lights_stand";
    model.add(curve, lamp, stand);

    expect(() => pickPart(model, "flood_lights_cable_a_curve")).toThrow(
      /"flood_lights_cable_a_curve" has no mesh geometry.*flood_lights_head.*flood_lights_stand/i,
    );
  });

  test("rejects a SkinnedMesh bound to a sibling armature even when centerXZ is false", () => {
    const cannon = new THREE.Group();
    cannon.name = "Cannon";
    const rig = new THREE.Group();
    rig.name = "rig_cannon_01";
    const rootBone = new THREE.Bone();
    rootBone.name = "root_bone";
    rig.add(rootBone);
    const ball = makeSkinnedMesh("cannon_01_ball_01", [rootBone]);
    cannon.add(rig, ball);

    expect(() => pickPart(cannon, "cannon_01_ball_01")).toThrow(
      /cannon_01_ball_01.*sibling rig.*loadModel/i,
    );
    expect(() => pickPart(cannon, "cannon_01_ball_01", { centerXZ: false })).toThrow(
      /cannon_01_ball_01.*sibling rig.*loadModel/i,
    );
  });

  test("rejects a group containing a descendant SkinnedMesh bound to bones outside the picked group", () => {
    const model = new THREE.Group();
    model.name = "BenchVice";
    const armature = new THREE.Group();
    armature.name = "Armature";
    const bone = new THREE.Bone();
    armature.add(bone);
    const jawGroup = new THREE.Group();
    jawGroup.name = "jaw_group";
    jawGroup.add(makeSkinnedMesh("jaw_mesh", [bone]));
    model.add(armature, jawGroup);

    expect(() => pickPart(model, "jaw_group")).toThrow(/jaw_group.*sibling rig.*loadModel/i);
  });

  test("allows picking a self-contained rigged group whose skeleton bones are inside the picked subtree", () => {
    const pack = new THREE.Group();
    pack.name = "RiggedProps";
    const prop = new THREE.Group();
    prop.name = "SelfContainedCannon";
    const rootBone = new THREE.Bone();
    rootBone.name = "root_bone";
    const body = makeSkinnedMesh("cannon_body", [rootBone]);
    prop.add(rootBone, body);
    pack.add(prop);

    const picked = pickPart(pack, "SelfContainedCannon");
    picked.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(picked, true);
    expect(box.isEmpty()).toBe(false);
    expect(picked.getObjectByName("cannon_body")).toBeInstanceOf(THREE.SkinnedMesh);
  });

  test("returns independent copies on repeated picks without mutating the kit or baking model transforms", () => {
    const kit = Object.assign(new THREE.Group(), { name: "FernKit" });
    kit.position.set(10, 5, -4);
    kit.rotation.y = 1.1;
    const holder = new THREE.Group();
    holder.scale.setScalar(0.01);
    const part = Object.assign(new THREE.Mesh(new THREE.BoxGeometry(100, 200, 100)), {
      name: "VarA",
    });
    part.position.set(50, 100, -30);
    kit.add(holder.add(part));

    const [first, second] = [pickPart(kit, "VarA"), pickPart(kit, "VarA")];
    expect(kit.getObjectByName("VarA")).toBe(part);
    expect(first).not.toBe(second);
    first.position.set(3, 0, -2);
    first.updateMatrixWorld(true);
    second.updateMatrixWorld(true);
    const b1 = new THREE.Box3().setFromObject(first, true);
    const b2 = new THREE.Box3().setFromObject(second, true);
    const c2 = b2.getCenter(new THREE.Vector3());
    expect(b1.getCenter(new THREE.Vector3()).x).toBeCloseTo(3, 4);
    expect([c2.x, c2.z, b2.min.y]).toEqual([
      expect.closeTo(0, 4),
      expect.closeTo(0, 4),
      expect.closeTo(0, 4),
    ]);
    expect(b2.getSize(new THREE.Vector3()).y).toBeCloseTo(2, 4);
  });

  test("keeps all kit variants intact for scatterModel after picking a hero piece", () => {
    const kit = Object.assign(new THREE.Group(), { name: "FernKit" });
    for (const name of ["VarA", "VarB", "VarC"])
      kit.add(Object.assign(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.6, 0.4)), { name }));
    pickPart(kit, "VarA");
    const field = scatterModel(kit, { count: 9, radius: 2, variants: true });
    expect(field.children.map((c) => c.name)).toEqual(["VarA", "VarB", "VarC"]);
    expect(field.children.reduce((n, c) => n + (c as THREE.InstancedMesh).count, 0)).toBe(9);
  });
});
