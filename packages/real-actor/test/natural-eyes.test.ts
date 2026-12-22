import { describe, expect, spyOn, test } from "bun:test";

import * as THREE from "three";

import { bakeVatActor } from "../src/crowd";
import * as realisticEyes from "../src/eyes";
import { setFace } from "../src/face";
import { type ActSpec, perform } from "../src/perform";
import { registerLazyMorphPair, stripAllMorphs } from "../src/person";
import { clip, fists, frames, lidsAt, rig, shutFrame, stand } from "./natural-rig";

describe("blinking by default", () => {
  test("people blink, except when the film switches natural acting off", () => {
    const { face, show } = stand(clip("Idle_Loop", fists));
    const lids = frames.map((t) => lidsAt(show, face, t)[0]);
    expect(lids.some((lid) => lid > 0.9)).toBe(true);
    expect(lids.filter((lid) => lid > 0.5).length).toBeLessThan(frames.length / 10);

    const off = stand(clip("Idle_Loop", fists), { natural: false });
    expect(lidsAt(off.show, off.face, shutFrame())).toEqual([0, 0]);
  });

  test("realistic eyes are shaded by the blink", () => {
    const seen: number[] = [];
    const eyes = spyOn(realisticEyes, "getRealisticEyesHandle").mockReturnValue({
      setBlinkOcclusion: (left: number) => seen.push(left),
    } as unknown as ReturnType<typeof realisticEyes.getRealisticEyesHandle>);
    const { face, show } = stand(clip("Idle_Loop", fists));
    const shut = lidsAt(show, face, shutFrame())[0];
    expect(seen.at(-1)).toBe(shut);
    eyes.mockRestore();
  });

  test("setFace overrides exactly the eye keys it is given, for that frame only", () => {
    const shut = shutFrame();
    const { person, face, show } = stand(clip("Idle_Loop", fists));
    show.at(shut);
    setFace(person, {});
    expect(Math.min(...face.morphTargetInfluences!)).toBeGreaterThan(0.9);

    setFace(person, { eyeBlinkLeft: 0.25 });
    expect(face.morphTargetInfluences![0]).toBe(0.25);
    expect(face.morphTargetInfluences![1]).toBeGreaterThan(0.9);
    expect(Math.min(...lidsAt(show, face, shut))).toBeGreaterThan(0.9);

    const later = lidsAt(show, face, 20);
    show.at(2);
    setFace(person, { eyeBlinkLeft: 1, eyeBlinkRight: 1 });
    expect(lidsAt(show, face, 20)).toEqual(later);
  });

  test("a second performer on the same person leaves the first one blinking", () => {
    const { person, face, show } = stand(clip("Idle_Loop", fists));
    perform(person, { a: clip("Idle_Loop", fists) }, [{ t: 40, at: [0, 0], act: "a" }]);
    const shuts = frames.some((t) => {
      show.at(t);
      setFace(person, {});
      return face.morphTargetInfluences![0]! > 0.9;
    });
    expect(shuts).toBe(true);
  });

  test("setFace still works after the face shapes are stripped", () => {
    const { person, show } = stand(clip("Idle_Loop", fists));
    stripAllMorphs(person);
    show.at(shutFrame());
    setFace(person, {});
    expect(() => setFace(person, { eyeBlinkLeft: 1 })).toThrow(/no face shape eyeBlinkLeft/);
  });

  test("the dead and the fallen do not blink, unless the act says so", () => {
    const hips = (name: string, to: number) =>
      clip(name, [
        new THREE.VectorKeyframeTrack("mixamorigHips.position", [0, 1], [0, 0.95, 0, 0, to, 0]),
      ]);
    const blinks = (act: ActSpec, name = "a") => {
      const { person, face } = rig();
      const show = perform(person, { [name]: act }, [{ t: 0, at: [0, 0], act: name }]);
      return frames.some((t) => lidsAt(show, face, t)[0] > 0.5);
    };
    expect(blinks({ ...hips("Fall", 0.15), once: true })).toBe(false);
    expect(blinks({ ...hips("Death01", 0.95), once: true })).toBe(false);
    expect(blinks(hips("Dead_Idle", 0.15))).toBe(false);
    expect(blinks(clip("Lie", []), "dying")).toBe(false);
    expect(blinks({ ...hips("Sit_Down", 0.5), once: true })).toBe(true);
    expect(blinks(clip("Deadlift", []))).toBe(true);
    expect(blinks({ ...hips("Fall", 0.15), once: true, blink: true })).toBe(true);
    expect(blinks({ ...clip("Idle_Loop", []), blink: false })).toBe(false);
  });

  test("a corpse act closes no eyes left over from an earlier performer", () => {
    const { person, face } = rig();
    const dead = perform(person, { a: { ...clip("Idle_Loop", []), blink: false } }, [
      { t: 0, at: [0, 0], act: "a" },
    ]);
    const alive = perform(person, { a: clip("Idle_Loop", []) }, [{ t: 0, at: [0, 0], act: "a" }]);
    lidsAt(alive, face, shutFrame());
    expect(lidsAt(dead, face, 0)).toEqual([0, 0]);
  });

  test("baking a crowd actor never loads or bakes its blinks", () => {
    const { person, face } = rig();
    const full = face.geometry;
    const bare = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    registerLazyMorphPair(bare, full, face.morphTargetDictionary!);
    const bones: THREE.Bone[] = [];
    person.traverse((o) => {
      if (o instanceof THREE.Bone) bones.push(o);
    });
    const count = bare.getAttribute("position").count;
    bare.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint16Array(count * 4), 4));
    bare.setAttribute(
      "skinWeight",
      new THREE.BufferAttribute(new Float32Array(count * 4).map((_, i) => +(i % 4 === 0)), 4),
    );
    const skin = new THREE.SkinnedMesh(bare, new THREE.MeshStandardMaterial());
    skin.bind(new THREE.Skeleton(bones));
    person.remove(face);
    person.add(skin);

    bakeVatActor(person, { idle: clip("Idle_Loop", fists) });
    expect(skin.geometry).toBe(bare);
  });

  test("an act whose clip moves the lids keeps them", () => {
    const { person, face } = rig();
    face.name = "Face";
    const squint = new THREE.NumberKeyframeTrack(
      "Face.morphTargetInfluences[eyeBlinkLeft]",
      [0, 1],
      [0.8, 0.8],
    );
    const show = perform(person, { idle: clip("Idle_Loop", fists), squint: clip("Squint", [squint]) }, [
      { t: 0, at: [0, 0], act: "idle" },
      { t: 1, at: [0, 0], act: "squint" },
      { t: 2, at: [0, 0], act: "idle" },
      { t: 3, at: [0, 0], act: "squint" },
    ]);
    for (const t of [1.5, 2.5, 3.5, 3.6])
      expect(lidsAt(show, face, t)[0]).toBeCloseTo(t > 2 && t < 3 ? 0 : 0.8, 1);
  });
});
