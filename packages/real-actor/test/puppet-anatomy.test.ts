import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { pointAt } from "../src/gestures";
import { perform, type Performer } from "../src/perform";
import { puppet } from "../src/puppet";

const rad = THREE.MathUtils.degToRad;
const SIDES = [
  ["Left", 1],
  ["Right", -1],
] as const;

function bone(name: string, at: [number, number, number], parent: THREE.Object3D) {
  const made = new THREE.Bone();
  made.name = `mixamorig${name}`;
  made.position.set(...at);
  parent.add(made);
  return made;
}

function body({ half = 0.16, deep = 0.11 } = {}) {
  const person = new THREE.Group() as Performer;
  const hips = bone("Hips", [0, 0.95, 0], person);
  const spine = bone("Spine", [0, 0.1, 0], hips);
  const chest = bone("Spine2", [0, 0.25, 0], spine);
  const neck = bone("Neck", [0, 0.2, 0], chest);
  const head = bone("Head", [0, 0.1, 0], neck);
  for (const [side, out] of SIDES) {
    const leg = bone(`${side}UpLeg`, [0.09 * out, -0.05, 0], hips);
    const knee = bone(`${side}Leg`, [0, -0.43, 0], leg);
    bone(`${side}ToeBase`, [0, -0.06, 0.13], bone(`${side}Foot`, [0, -0.43, 0], knee));
    const arm = bone(`${side}Arm`, [0.2 * out, 0.15, 0], chest);
    const hand = bone(`${side}Hand`, [0.25 * out, 0, 0], bone(`${side}ForeArm`, [0.28 * out, 0, 0], arm));
    for (const [i, finger] of ["Thumb", "Index", "Middle", "Ring", "Pinky"].entries()) {
      const first = bone(`${side}Hand${finger}1`, [0.07 * out, 0, (2 - i) * 0.018], hand);
      bone(`${side}Hand${finger}3`, [0.022 * out, 0, 0], bone(`${side}Hand${finger}2`, [0.03 * out, 0, 0], first));
    }
  }
  person.updateMatrixWorld(true);

  const bones: THREE.Bone[] = [];
  person.traverse((o) => o instanceof THREE.Bone && bones.push(o));
  const points: number[] = [];
  const owners: number[] = [];
  const ring = (owner: THREE.Bone, y: number, a: number, b: number) => {
    for (let k = 0; k < 24; k++) {
      points.push(a * Math.cos((k / 24) * Math.PI * 2), y, b * Math.sin((k / 24) * Math.PI * 2));
      owners.push(bones.indexOf(owner), 0, 0, 0);
    }
  };
  for (let y = 1.0; y <= 1.45; y += 0.05) ring(y < 1.25 ? spine : chest, y, half, deep);
  for (let y = -0.1; y <= 0.1; y += 0.025) {
    const r = Math.sqrt(Math.max(0.1 ** 2 - y ** 2, 0));
    ring(head, 1.72 + y, r, r);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
  geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(owners, 4));
  geometry.setAttribute(
    "skinWeight",
    new THREE.Float32BufferAttribute(owners.map((_, i) => (i % 4 === 0 ? 1 : 0)), 4),
  );
  const mesh = new THREE.SkinnedMesh(geometry);
  person.add(mesh);
  person.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  const inside = (p: THREE.Vector3) =>
    p.y < 1 || p.y > 1.45 ? 0 : Math.max(0, (1 - Math.hypot(p.x / half, p.z / deep)) * Math.min(half, deep));
  return { person, inside };
}

const at = (person: THREE.Object3D, name: string) =>
  person.getObjectByName(`mixamorig${name}`)!.getWorldPosition(new THREE.Vector3());
const turned = (person: THREE.Object3D, name: string) =>
  person.getObjectByName(`mixamorig${name}`)!.getWorldQuaternion(new THREE.Quaternion());
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function worstStep(person: THREE.Object3D, bones: string[], steps: number, pose: (u: number) => void) {
  const rest: [THREE.Object3D, THREE.Quaternion][] = [];
  person.traverse((o) => o instanceof THREE.Bone && rest.push([o, o.quaternion.clone()]));
  let worst = 0;
  let last: THREE.Quaternion[] | undefined;
  for (let i = 0; i <= steps; i++) {
    for (const [b, q] of rest) b.quaternion.copy(q);
    person.updateMatrixWorld(true);
    pose(i / steps);
    const now = bones.map((name) => turned(person, name));
    if (last) worst = Math.max(worst, ...now.map((q, k) => THREE.MathUtils.radToDeg(q.angleTo(last![k]!))));
    last = now;
  }
  return worst;
}

describe("a puppet moves like a body", () => {
  test("a wrist asked to fold back on itself stops at the end of its range", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;

    hand.to(v(-0.35, 1.3, 0.35), v(0, 0, -1), v(0, -1, 0));

    const forearm = at(person, "RightHand").sub(at(person, "RightForeArm"));
    expect(forearm.angleTo(hand.basis().along)).toBeLessThan(rad(82));
  });

  test("turning the palm steadily all the way round never flips the forearm over", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;

    const worst = worstStep(person, ["RightForeArm", "RightHand"], 180, (u) =>
      hand.to(v(-0.35, 1.2, 0.35), v(0, 0, 1), v(Math.sin(u * 6.283), -Math.cos(u * 6.283), 0)),
    );

    expect(worst).toBeLessThan(15);
  });

  test("the head follows a thing going behind it without leaving the neck's range or snapping across", () => {
    const { person } = body();
    const pup = puppet(person);
    let farthest = 0;

    const worst = worstStep(person, ["Neck", "Head"], 180, (u) => {
      const look = pup.aim(v(Math.sin(u * 6.283), 1.72, Math.cos(u * 6.283)));
      pup.headTo(look.yaw, look.pitch);
      farthest = Math.max(farthest, turned(person, "Head").angleTo(new THREE.Quaternion()));
    });

    expect(farthest).toBeLessThan(rad(82));
    expect(worst).toBeLessThan(10);
  });

  test("a hand sent into its own chest stays outside it, as it does when not held to a body's limits", () => {
    const reach = (natural: boolean) => {
      const { person, inside } = body();
      puppet(person, { natural }).hands.Right.to(v(-0.03, 1.3, 0.02), v(1, 0, 0), v(0, 0, -1));
      return inside(at(person, "RightHand"));
    };

    expect(reach(false)).toBeGreaterThan(0.05);
    expect(reach(true)).toBeLessThan(0.005);
  });

  test("touch lays a fingertip on a point and says how far short it fell of one out of reach", () => {
    const { person } = body();
    const hand = puppet(person).hands.Right;
    const near = v(-0.25, 1.3, 0.45);

    expect(hand.touch(near, { with: "fingertip", along: v(0, 0, 1), palm: v(0, -1, 0) })).toBeLessThan(0.01);
    expect(hand.touch(v(-0.2, 1.4, 2), { along: v(0, 0, 1), lean: false })).toBeGreaterThan(1);
  });

  test("pointing at a thing that circles the body never throws the arm from one side to the other", () => {
    const { person } = body();
    const pup = puppet(person);

    const worst = worstStep(person, ["RightArm", "RightForeArm"], 360, (u) =>
      pointAt(pup, "Right", v(2 * Math.sin(u * 6.283), 1.3, 2 * Math.cos(u * 6.283))),
    );

    expect(worst).toBeLessThan(15);
  });

  test("a clip drawn for a slimmer body keeps its arms outside a fattened one, at any time in any order", () => {
    const play = (natural: boolean) => {
      const { person, inside } = body({ half: 0.34, deep: 0.24 });
      person.userData.fattened = 1.45;
      const down = SIDES.map(([side, out]) => {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rad(-80) * out)).toArray();
        return new THREE.QuaternionKeyframeTrack(`mixamorig${side}Arm.quaternion`, [0, 2], [...q, ...q]);
      });
      const show = perform(
        person,
        { a: { motion: new THREE.AnimationClip("Idle_Loop", 2, down) } },
        [{ t: 0, at: [0, 0], act: "a", yaw: 0 }],
        { natural, quiet: true },
      );
      return (t: number) => {
        show.at(t);
        person.updateMatrixWorld(true);
        return { deep: inside(at(person, "LeftForeArm")), arm: turned(person, "LeftArm").toArray() };
      };
    };

    const kept = play(true);
    const first = kept(0.5);
    kept(1.5);

    expect(play(false)(0.5).deep).toBeGreaterThan(0.04);
    expect(first.deep).toBeLessThan(0.01);
    expect(kept(0.5).arm).toEqual(first.arm);
  });
});
