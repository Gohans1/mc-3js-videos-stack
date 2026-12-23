import { describe, expect, test } from "bun:test";

import * as THREE from "three";

import { buildCrowd } from "../src/crowd";
import { type ActSpec, perform, type PerformOptions } from "../src/perform";
import { motionRigOf } from "../src/person";
import {
  bone,
  boxer,
  clip,
  curls,
  fists,
  frames,
  hangLegsOffASidewaysSpine,
  rig,
  stand,
  swing,
  turn,
} from "./natural-rig";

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

  test("a hand keeps the clip's grip only while something under it shows", () => {
    const { person, show } = stand(clip("Idle_Loop", fists));
    const holder = new THREE.Group();
    const prop = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05));
    holder.add(prop);
    person.getObjectByName("mixamorigRightHand")!.add(holder);
    const grips = () => {
      show.at(0.5);
      return curls(person, "Right")[0]! > 130;
    };
    expect(grips()).toBe(true);
    prop.visible = false;
    expect(grips()).toBe(false);
    prop.visible = true;
    holder.visible = false;
    expect(grips()).toBe(false);
  });

  test("fingers never jump when a cue ends before its fade does", () => {
    const { person } = rig();
    const show = perform(
      person,
      { idle: clip("Idle_Loop", fists), punch: clip("Punch_Jab", fists) },
      [
        { t: 0, at: [0, 0], act: "idle" },
        { t: 1, at: [0, 0], act: "punch" },
        { t: 1.05, at: [0, 0], act: "idle" },
      ],
    );
    let last: number | undefined;
    let jump = 0;
    for (let t = 0.9; t < 1.5; t += 0.001) {
      show.at(t);
      const curl = curls(person, "Left")[0]!;
      jump = Math.max(jump, Math.abs(curl - (last ?? curl)));
      last = curl;
    }
    expect(jump).toBeLessThan(2);
  });

  test.each(["Idle_Loop", "Idle_FoldArms_Loop"])("%s stands squarely on the floor, not like a boxer", (name) => {
    const feet = (options: PerformOptions) => {
      const { person } = rig();
      const act = clip(name, hangLegsOffASidewaysSpine(person, boxer));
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

  test("squaring a stance keeps the breathing, the hips forward and the eyes where they were", () => {
    const stance = (natural: boolean, act: string) => {
      const { person } = rig();
      const spine = bone("mixamorigSpine", [0, 0.2, 0], person.getObjectByName("mixamorigHips")!);
      const head = bone("mixamorigHead", [0, 0.4, 0], spine);
      person.updateMatrixWorld(true);
      const tracks = [
        ...boxer.slice(1),
        new THREE.VectorKeyframeTrack(
          "mixamorigHips.position",
          [0, 0.5, 1],
          [0, 0.9, 0, 0, 0.94, 0, 0, 0.9, 0],
        ),
        turn("mixamorigHips", [
          [0, 0.6, 0],
          [0, 0.6, 0],
        ]),
        turn("mixamorigHead", [
          [0.2, -0.5, 0],
          [0.2, -0.5, 0],
        ]),
      ];
      const show = perform(person, { a: clip(act, tracks) }, [{ t: 0, at: [0, 0], act: "a" }], {
        feet: "clip",
        seed: 0,
        natural,
      });
      const samples = frames.slice(0, 31).map((t) => {
        show.at(t);
        const at = (name: string) =>
          person.getObjectByName(`mixamorig${name}`)!.getWorldPosition(new THREE.Vector3());
        const thigh = at("LeftLeg").sub(at("LeftUpLeg"));
        return {
          hips: at("Hips").y,
          back: Math.abs(at("LeftFoot").z - at("RightFoot").z),
          knee: THREE.MathUtils.radToDeg(thigh.angleTo(at("LeftFoot").sub(at("LeftLeg")))),
          gaze: new THREE.Vector3(0, 0, 1).applyQuaternion(
            head.getWorldQuaternion(new THREE.Quaternion()),
          ),
          facing: person.getObjectByName("mixamorigHips")!.rotation.y,
        };
      });
      return samples;
    };
    for (const act of ["Idle_Loop", "Idle_Talking_Loop"]) {
      const [drawn, square] = [stance(false, act), stance(true, act)];
      const bob = square.map((s) => s.hips);
      expect(Math.max(...bob) - Math.min(...bob)).toBeGreaterThan(0.01);
      expect(square[0]!.back).toBeLessThan(0.05);
      expect(square[0]!.knee).toBeGreaterThan(4);
      expect(Math.abs(square[0]!.facing)).toBeLessThan(0.05);
      expect(square[0]!.gaze.angleTo(drawn[0]!.gaze)).toBeLessThan(0.02);
    }
  });

  test("turning natural acting off also leaves the feet to the clip", () => {
    const thigh = (options: PerformOptions) => {
      const { person } = rig();
      const show = perform(
        person,
        { a: clip("Stand", []) },
        [
          { t: 0, at: [0, 0], act: "a", yaw: 0 },
          { t: 0.5, at: [0, 0], act: "a", yaw: 0.8 },
        ],
        options,
      );
      show.at(0.6);
      return person.getObjectByName("mixamorigLeftUpLeg")!.quaternion.toArray();
    };
    expect(thigh({})).not.toEqual(thigh({ feet: "clip" }));
    expect(thigh({ natural: false })).toEqual(thigh({ natural: false, feet: "clip" }));
  });

  test("a crowd built with natural acting off keeps the clip's hands", async () => {
    const curl = async (natural: boolean) => {
      const crowd = await buildCrowd(
        {
          gaits: [{ file: "a", act: "walk", stride: 1.2 }],
          lasts: 1,
          areas: [{ tries: 1, x0: -1, x1: 1, z0: -1, z1: 1, headings: [0] }],
          paces: [1],
        },
        async () => rig().person,
        { walk: clip("Walk_Loop", fists) },
        { natural },
      );
      return curls(crowd.copies.children[0]!, "Left")[0]!;
    };
    expect(await curl(true)).toBeLessThan(75);
    expect(await curl(false)).toBeGreaterThan(130);
  });

  const wave = (turns: number) => {
    const p = THREE.MathUtils.euclideanModulo(turns, 1);
    return p < 0.5 ? 0.5 - 2 * p : 2 * p - 1.5;
  };
  const setOff = (x: number, far: number, options: PerformOptions = {}, walk = "walk") => {
    const { person } = rig();
    const acts = {
      idle: clip("Idle_Loop", fists),
      [walk]: { ...clip("Walk_Loop", swing), speed: 1.2 },
    };
    const show = perform(
      person,
      acts,
      [
        { t: 0, at: [x, 0], act: "idle", yaw: 0 },
        { t: 1, at: [x, 0], act: walk },
        { t: 2, at: [x, far / 2], act: walk },
        { t: 3.2, at: [x, far], act: "idle" },
      ],
      { feet: "clip", quiet: true, ...options },
    );
    return [1.7, 1.9, 2.9].map((t) => {
      show.at(t);
      return {
        thigh: person.getObjectByName("mixamorigLeftUpLeg")!.rotation.x,
        walked: person.position.z,
      };
    });
  };

  test("setting off from standing leads with either foot, and not all at once", () => {
    const people = Array.from({ length: 24 }, (_, i) => setOff(i, 2 + (i % 4) * 0.3));
    const leads = people.map((samples) => {
      const expected = samples.map((s) => wave(s.walked / 1.2));
      const clearest = expected.reduce((a, v, i) => (Math.abs(v) > Math.abs(expected[a]!) ? i : a), 0);
      const lead = Math.sign(samples[clearest]!.thigh * expected[clearest]!);
      samples.forEach((s, i) => expect(s.thigh).toBeCloseTo(lead * expected[i]!, 4));
      return lead;
    });
    expect(new Set(leads)).toEqual(new Set([1, -1]));
    const early = Array.from({ length: 24 }, (_, i) => setOff(i, 2)[0]!.walked.toFixed(3));
    expect(new Set(early).size).toBeGreaterThan(8);
    for (const [i, [first, next]] of people.entries())
      expect((next!.walked - first!.walked) / 0.2).toBeCloseTo((2 + (i % 4) * 0.3) / 2, 6);
    expect(setOff(1, 2, { seed: 3 })).toEqual(setOff(1, 2, { seed: 3 }));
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

  const firstFrame = (act: ActSpec, x: number, name = "a") => {
    const { person } = rig();
    const show = perform(person, { [name]: act }, [{ t: 0, at: [x, 0], act: name }], {
      feet: "clip",
    });
    show.at(0);
    return person.getObjectByName("mixamorigLeftUpLeg")!.rotation.x.toFixed(4);
  };

  test("crowds idle and cheer out of step, other loops start on their cue", () => {
    const fromFile = () => {
      const source = rig().person;
      return {
        motion: {
          source,
          clips: [new THREE.AnimationClip("mixamo.com", 1, swing)],
          rig: motionRigOf(source),
          file: "motion/mixamo/Breathing_Idle_c9c.fbx",
        },
      };
    };
    const together = (act: () => ActSpec, name?: string) =>
      new Set([0, 1, 2].map((x) => firstFrame(act(), x, name))).size === 1;
    expect(together(() => clip("Clapping", swing))).toBe(false);
    expect(together(() => clip("Cheering_Loop", swing))).toBe(false);
    expect(together(() => clip("Dance_Loop", swing))).toBe(true);
    expect(together(() => clip("Salute", swing))).toBe(true);
    expect(together(() => clip("Loop", swing), "clapping")).toBe(false);
    expect(together(fromFile)).toBe(false);
    expect(together(() => ({ ...clip("Dance_Loop", swing), sync: false }))).toBe(false);
    expect(together(() => ({ ...clip("Clapping", swing), sync: true }))).toBe(true);
    expect(setOff(1, 2)).not.toEqual(setOff(5, 2));
    const march = (x: number) => setOff(x, 2, {}, "march");
    expect(march(1)).toEqual(march(5));
  });

  test("the same person gets the same phase however often the film is built", () => {
    const { person } = rig();
    const bob = clip("Clapping", [
      ...swing,
      new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0.95, 0, 0.1, 0.8, 0]),
    ]);
    const thigh = () => {
      const show = perform(person, { a: bob }, [{ t: 0, at: [0, 0], act: "a" }], {
        feet: "clip",
      });
      show.at(0);
      const seen = person.getObjectByName("mixamorigLeftUpLeg")!.rotation.x;
      show.at(0.5);
      show.dispose();
      return seen;
    };
    expect(thigh()).toBeCloseTo(thigh(), 6);
  });
});
