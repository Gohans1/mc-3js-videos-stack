import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { setFace } from "../src/face";
import { type ActSpec, type Cue, perform, type Performer, type PerformOptions } from "../src/perform";

const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Pinky"] as const;
const SIDES = [
  ["Left", 1],
  ["Right", -1],
] as const;

const bone = (name: string, at: [number, number, number], parent: THREE.Object3D) => {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(...at);
  parent.add(b);
  return b;
};

const rig = () => {
  const person = new THREE.Group() as Performer;
  const hips = bone("mixamorigHips", [0, 0.95, 0], person);
  for (const [side, out] of SIDES) {
    const upper = bone(`mixamorig${side}UpLeg`, [0.09 * out, -0.05, 0], hips);
    const lower = bone(`mixamorig${side}Leg`, [0, -0.43, 0], upper);
    const foot = bone(`mixamorig${side}Foot`, [0, -0.43, 0], lower);
    bone(`mixamorig${side}ToeBase`, [0, -0.06, 0.13], foot);
    const hand = bone(`mixamorig${side}Hand`, [0.25 * out, -0.1, 0], hips);
    FINGERS.forEach((finger, i) => {
      let last: THREE.Object3D = hand;
      for (const k of [1, 2, 3]) {
        const knuckle: [number, number, number] =
          finger === "Thumb" ? [-0.03 * out, -0.03, 0.035] : [0, -0.09, 0.02 * (2.5 - i)];
        last = bone(`mixamorig${side}Hand${finger}${k}`, k === 1 ? knuckle : [0, -0.03, 0], last);
      }
    });
  }
  const geometry = new THREE.BoxGeometry(0.1, 0.1, 0.1);
  const zero = new Float32Array(geometry.getAttribute("position").count * 3);
  geometry.morphAttributes.position = [0, 1].map(() => new THREE.BufferAttribute(zero, 3));
  const face = new THREE.Mesh(geometry);
  face.morphTargetDictionary = { eyeBlinkLeft: 0, eyeBlinkRight: 1 };
  face.morphTargetInfluences = [0, 0];
  person.add(face);
  person.updateMatrixWorld(true);
  return { person, face };
};

const turn = (name: string, keys: [number, number, number][], times = [0, 1]) =>
  new THREE.QuaternionKeyframeTrack(
    `${name}.quaternion`,
    times,
    keys.flatMap((e) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...e)).toArray()),
  );

const fists = SIDES.flatMap(([side, out]) =>
  FINGERS.flatMap((finger) =>
    [1, 2, 3].map((k) => {
      const curl: [number, number, number] = [0, 0, -1.35 * out];
      return turn(`mixamorig${side}Hand${finger}${k}`, [curl, curl]);
    }),
  ),
);

const boxer = [
  new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0.903, 0, 0, 0.903, 0]),
  ...SIDES.flatMap(([side, out]) => {
    const pose: [string, [number, number, number]][] = [
      ["UpLeg", [-0.25 * out, 0, 0.22 * out]],
      ["Foot", [0.25 * out, 0, -0.22 * out]],
    ];
    return pose.map(([part, e]) => turn(`mixamorig${side}${part}`, [e, e]));
  }),
];

const hangLegsOffASidewaysSpine = (person: THREE.Object3D, tracks: THREE.KeyframeTrack[]) => {
  const spine = bone("mixamorigSpine", [0, 0.1, 0], person.getObjectByName("mixamorigHips")!);
  spine.rotation.z = Math.PI / 2;
  person.updateMatrixWorld(true);
  const back = spine.quaternion.clone().invert();
  for (const [side] of SIDES) spine.attach(person.getObjectByName(`mixamorig${side}UpLeg`)!);
  return tracks.map((track) => {
    if (!track.name.endsWith("UpLeg.quaternion")) return track;
    const moved = track.clone();
    for (let i = 0; i < moved.values.length; i += 4)
      new THREE.Quaternion().fromArray(moved.values, i).premultiply(back).toArray(moved.values, i);
    return moved;
  });
};

const swing = SIDES.map(([side, out]) =>
  turn(
    `mixamorig${side}UpLeg`,
    [
      [0.5 * out, 0, 0],
      [-0.5 * out, 0, 0],
      [0.5 * out, 0, 0],
    ],
    [0, 0.5, 1],
  ),
);

const clip = (name: string, tracks: THREE.KeyframeTrack[]): ActSpec => ({
  motion: new THREE.AnimationClip(name, 1, tracks),
});

const curls = (person: THREE.Object3D, side: "Left" | "Right") => {
  person.updateMatrixWorld(true);
  const at = (name: string) =>
    person.getObjectByName(`mixamorig${side}Hand${name}`)!.getWorldPosition(new THREE.Vector3());
  return FINGERS.slice(1).map((finger) => {
    const points = [at(""), at(`${finger}1`), at(`${finger}2`), at(`${finger}3`)];
    const along = points.slice(1).map((p, i) => p.clone().sub(points[i]!));
    return THREE.MathUtils.radToDeg(along[0]!.angleTo(along[1]!) + along[1]!.angleTo(along[2]!));
  });
};

const stand = (act: ActSpec, options: PerformOptions = {}, at: [number, number] = [0, 0]) => {
  const { person, face } = rig();
  const cues: Cue[] = [{ t: 0, at, act: "a", yaw: 0 }];
  return { person, face, show: perform(person, { a: act }, cues, options) };
};

describe("natural acting by default", () => {
  test("everyday clips show relaxed hands, grips and punches keep the clip's fingers", () => {
    const idle = stand(clip("Idle_Loop", fists));
    idle.show.at(0.5);
    const [left, right] = [curls(idle.person, "Left"), curls(idle.person, "Right")];
    for (const hand of [left, right]) {
      expect(Math.min(...hand)).toBeGreaterThan(20);
      expect(Math.max(...hand)).toBeLessThan(75);
      expect(hand).toEqual([...hand].sort((a, b) => a - b));
    }
    expect(Math.abs(left[0]! - right[0]!)).toBeGreaterThan(0.5);

    idle.person
      .getObjectByName("mixamorigRightHand")!
      .add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05)));
    idle.show.at(0.6);
    expect(curls(idle.person, "Right")[0]).toBeGreaterThan(130);
    expect(curls(idle.person, "Left")[0]).toBeLessThan(75);

    for (const kept of [
      stand(clip("Punch_Jab", fists)),
      stand(clip("Idle_Loop", fists), { natural: false }),
      stand({ ...clip("Idle_Loop", fists), natural: false }),
    ]) {
      kept.show.at(0.5);
      expect(curls(kept.person, "Left")[0]).toBeGreaterThan(130);
    }
  });

  test("an idle that stands like a boxer stands squarely on the floor instead", () => {
    const feet = (options: PerformOptions) => {
      const { person } = rig();
      const act = clip("Idle_Loop", hangLegsOffASidewaysSpine(person, boxer));
      const show = perform(person, { a: act }, [{ t: 0, at: [0, 0], act: "a", yaw: 0 }], {
        feet: "clip",
        ...options,
      });
      show.at(0.5);
      const at = (name: string) =>
        person.getObjectByName(`mixamorig${name}`)!.getWorldPosition(new THREE.Vector3());
      const [left, right] = [at("LeftFoot"), at("RightFoot")];
      const thigh = at("LeftLeg").sub(at("LeftUpLeg"));
      const shin = at("LeftFoot").sub(at("LeftLeg"));
      return {
        apart: Math.abs(left.x - right.x),
        back: Math.abs(left.z - right.z),
        heights: [left.y, right.y],
        knee: THREE.MathUtils.radToDeg(thigh.angleTo(shin)),
      };
    };
    expect(feet({ natural: false }).back).toBeGreaterThan(0.3);
    const natural = feet({});
    expect(natural.apart).toBeGreaterThan(0.18);
    expect(natural.apart).toBeLessThan(0.3);
    expect(natural.back).toBeLessThan(0.05);
    for (const height of natural.heights) expect(height).toBeCloseTo(0.04, 2);
    expect(natural.knee).toBeLessThan(20);
  });

  test("people are out of step unless a seed or the act says otherwise", () => {
    const thigh = (act: ActSpec, x: number, options: PerformOptions = {}) => {
      const { person } = rig();
      const show = perform(
        person,
        { a: { ...act, speed: 1.2 } },
        [
          { t: 0, at: [x, 0], act: "a" },
          { t: 4, at: [x, 4.8], act: "a" },
        ],
        { feet: "clip", quiet: true, ...options },
      );
      show.at(1.3);
      return person.getObjectByName("mixamorigLeftUpLeg")!.rotation.x;
    };
    const walk = clip("Walk_Loop", swing);
    expect(Math.abs(thigh(walk, 0) - thigh(walk, 1))).toBeGreaterThan(0.01);
    expect(thigh(walk, 0)).toBe(thigh(walk, 0));
    expect(thigh(walk, 0, { seed: 3 })).toBeCloseTo(thigh(walk, 1, { seed: 3 }), 6);
    expect(thigh(walk, 0, { natural: false })).toBeCloseTo(thigh(walk, 1, { natural: false }), 6);
    const drill = { ...walk, natural: false };
    expect(thigh(drill, 0)).toBeCloseTo(thigh(walk, 1, { natural: false }), 6);

    const [dance, idle] = [clip("Dance_Loop", swing), clip("Sitting_Idle_Loop", swing)];
    const standing = (act: ActSpec, x: number) => {
      const { person, show } = stand(act, { feet: "clip" }, [x, 0]);
      show.at(0);
      return person.getObjectByName("mixamorigLeftUpLeg")!.rotation.x;
    };
    expect(Math.abs(standing(idle, 0) - standing(idle, 1))).toBeGreaterThan(0.01);
    expect(standing({ ...idle, natural: false }, 1)).toBeCloseTo(0.5, 4);
    expect(standing(dance, 1)).toBeCloseTo(0.5, 4);
  });

  test("people blink, and a film that drives the eyes keeps control of them", () => {
    const frames = Array.from({ length: 900 }, (_, i) => i / 30);
    const { person, face, show } = stand(clip("Idle_Loop", fists));
    const lids = frames.map((t) => {
      show.at(t);
      return face.morphTargetInfluences![0]!;
    });
    const shut = frames[lids.findIndex((lid) => lid > 0.9)]!;
    expect(shut).toBeGreaterThanOrEqual(0);
    expect(lids.filter((lid) => lid > 0.5).length).toBeLessThan(frames.length / 10);

    show.at(shut);
    setFace(person, {});
    expect(face.morphTargetInfluences![0]).toBeGreaterThan(0.9);
    show.at(shut);
    setFace(person, { eyeBlinkLeft: 0.25, eyeBlinkRight: 0.25 });
    show.at(shut + 1 / 30);
    expect(face.morphTargetInfluences![0]).toBe(0.25);

    const asleep = stand(clip("Idle_Loop", fists));
    asleep.face.morphTargetInfluences![0] = 1;
    for (const t of frames) asleep.show.at(t);
    expect(asleep.face.morphTargetInfluences![0]).toBe(1);

    const off = stand(clip("Idle_Loop", fists), { natural: false });
    off.show.at(shut);
    expect(off.face.morphTargetInfluences![0]).toBe(0);
  });
});
