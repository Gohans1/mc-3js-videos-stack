import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { bendActor } from "../src/characters";
import { bend, bendBone } from "../src/ik";
import { puppet } from "../src/puppet";

type Body = "rocketbox" | "makehuman";

function rig(body: Body) {
  const person = new THREE.Group();
  const bones = new Map<string, THREE.Bone>();
  const add = (name: string, pos: [number, number, number], parent: THREE.Object3D) => {
    const bone = new THREE.Bone();
    bone.name = `mixamorig${name}`;
    bone.position.set(...pos);
    parent.add(bone);
    bones.set(name, bone);
    return bone;
  };
  const hips = add("Hips", [0, 1, 0], person);
  const spine = add("Spine", [0, 0.1, 0], hips);
  const spine1 = add("Spine1", [0, 0.12, 0], spine);
  const spine2 = add("Spine2", [0, 0.12, 0], spine1);
  const neck = add("Neck", [0, 0.2, 0], spine2);
  add("Head", [0, 0.1, 0], neck);
  for (const [side, s] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const upLeg =
      body === "rocketbox"
        ? add(`${side}UpLeg`, [0.1 * s, -0.15, 0], spine)
        : add(`${side}UpLeg`, [0.1 * s, -0.05, 0], hips);
    const leg = add(`${side}Leg`, [0, -0.45, 0], upLeg);
    add(`${side}Foot`, [0, -0.45, 0.02], leg);
    const shoulder =
      body === "rocketbox"
        ? add(`${side}Shoulder`, [0.04 * s, -0.04, 0], neck)
        : add(`${side}Shoulder`, [0.04 * s, 0.15, 0], spine2);
    const arm = add(`${side}Arm`, [0.14 * s, 0, 0], shoulder);
    const fore = add(`${side}ForeArm`, [0.28 * s, 0, 0], arm);
    const hand = add(`${side}Hand`, [0.26 * s, 0, 0], fore);
    add(`${side}HandMiddle1`, [0.08 * s, 0, 0], hand);
    add(`${side}HandIndex1`, [0.08 * s, 0, 0.03], hand);
  }
  person.updateMatrixWorld(true);
  return { person, bone: (name: string) => bones.get(name)! };
}

function world(node: THREE.Object3D): number[] {
  node.updateWorldMatrix(true, false);
  return [...node.matrixWorld.elements];
}

function expectStill(now: number[], was: number[]) {
  now.forEach((n, i) => expect(n).toBeCloseTo(was[i]!, 6));
}

const moved = (node: THREE.Object3D, was: number[]) =>
  new THREE.Vector3()
    .setFromMatrixPosition(new THREE.Matrix4().fromArray(world(node)))
    .distanceTo(new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(was)));

const actorOf = (person: THREE.Object3D) => ({
  person,
  bend: {
    Spine: bendBone(person, "Spine"),
    Spine1: bendBone(person, "Spine1"),
    Spine2: bendBone(person, "Spine2"),
  } as Parameters<typeof bendActor>[0]["bend"],
});

const BENDERS: [string, (person: THREE.Object3D) => void][] = [
  ["puppet.spine", (person) => puppet(person).spine(0.62, 0.2, 0.1)],
  ["bend", (person) => bend(person, 0.62, 0.1, 0.2)],
  ["bendActor", (person) => bendActor(actorOf(person), 0.62, 0.1, 0.2)],
];
const CASES = BENDERS.flatMap(([name, run]) =>
  (["rocketbox", "makehuman"] as const).map((body) => [name, body, run] as const),
);

describe("a bent body keeps what hangs on the wrong bone", () => {
  test.each(CASES)("%s leaves the feet of a %s body and takes the chest", (_, body, run) => {
    const { person, bone } = rig(body);
    const feet = [world(bone("LeftFoot")), world(bone("RightFoot"))];
    const shoulder = world(bone("LeftShoulder"));
    run(person);
    expectStill(world(bone("LeftFoot")), feet[0]!);
    expectStill(world(bone("RightFoot")), feet[1]!);
    expect(moved(bone("LeftShoulder"), shoulder)).toBeGreaterThan(0.1);
  });

  test("headTo turns a Rocketbox head without carrying the collarbones", () => {
    const { person, bone } = rig("rocketbox");
    const shoulders = [world(bone("LeftShoulder")), world(bone("RightShoulder"))];
    const head = world(bone("Head"));
    puppet(person).headTo(0.9, 0.3);
    expectStill(world(bone("LeftShoulder")), shoulders[0]!);
    expectStill(world(bone("RightShoulder")), shoulders[1]!);
    expect(world(bone("Head"))).not.toEqual(head);
  });

  test("MakeHuman thighs and collarbones are not rewritten", () => {
    const { person, bone } = rig("makehuman");
    const names = ["LeftUpLeg", "RightUpLeg", "LeftShoulder", "RightShoulder"];
    const local = () => names.map((n) => [...bone(n).position, ...bone(n).quaternion.toArray()]);
    const was = local();
    const pup = puppet(person);
    pup.spine(0.62);
    pup.headTo(0.9, 0.3);
    expect(local()).toEqual(was);
  });

  test.each<[string, (person: THREE.Object3D) => void]>([
    ["bend", (p) => bend(p, 0.62, 0, 0, { legsFollow: true })],
    ["bendActor", (p) => bendActor(actorOf(p), 0.62, 0, 0, { legsFollow: true })],
  ])("%s with legsFollow keeps the old swing for a film posed by eye", (_, run) => {
    const { person, bone } = rig("rocketbox");
    const foot = world(bone("LeftFoot"));
    run(person);
    expect(moved(bone("LeftFoot"), foot)).toBeGreaterThan(0.1);
  });

  test("bending twice in one frame still leaves the feet", () => {
    const { person, bone } = rig("rocketbox");
    const foot = world(bone("LeftFoot"));
    bend(person, 0.3);
    bend(person, 0.3);
    expectStill(world(bone("LeftFoot")), foot);
  });

  test("a spine the film turns between two bends in one frame keeps the legs where it left them", () => {
    const { person, bone } = rig("rocketbox");
    bend(person, 0.5);
    bendBone(person, "Spine")(new THREE.Vector3(1, 0, 0), 0.2);
    const foot = world(bone("LeftFoot"));
    bend(person, 0.05);
    expectStill(world(bone("LeftFoot")), foot);
  });

  test("a neck the film turns between two head turns keeps the collarbones where it left them", () => {
    const { person, bone } = rig("rocketbox");
    const pup = puppet(person);
    pup.headTo(0.9, 0.3);
    bendBone(person, "Neck")(new THREE.Vector3(1, 0, 0), 0.3);
    const shoulder = world(bone("LeftShoulder"));
    pup.headTo(0.2, 0);
    expectStill(world(bone("LeftShoulder")), shoulder);
  });

  test("a thigh posed between two bends stays where it was posed", () => {
    const { person, bone } = rig("rocketbox");
    bend(person, 0.5);
    bendBone(person, "LeftUpLeg")(new THREE.Vector3(1, 0, 0), 0.3);
    const foot = world(bone("LeftFoot"));
    bend(person, 0.2);
    expectStill(world(bone("LeftFoot")), foot);
  });

  test("a rig that resets only rotations each frame gets the same pose every time", () => {
    const { person, bone } = rig("rocketbox");
    const rest = ["Spine", "Spine1", "Spine2", "LeftUpLeg", "RightUpLeg"].map(
      (n) => [bone(n), bone(n).quaternion.clone()] as const,
    );
    const foot = world(bone("LeftFoot"));
    for (const angle of [0.6, 0.2, 0.9, 0]) {
      for (const [b, q] of rest) b.quaternion.copy(q);
      bend(person, angle);
      expectStill(world(bone("LeftFoot")), foot);
    }
  });
});
