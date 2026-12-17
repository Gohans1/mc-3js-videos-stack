import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import { extractAudioCues, formatCueSummary, toAudioJsonSfx } from "./audio.ts";
import { landOn, scoreRestTarget, shiftTrack, sweep } from "./direct.ts";
import { MATERIALS, mulberry32, roundNum, toQuat } from "./materials.ts";
import { bindInstancedMesh, bindMeshes, createPhysicsTrack, verifyRewind } from "./play.ts";
import type { BodyPose, PhysicsTrack } from "./types.ts";
import { SoundTimeline } from "../../live-studio/src/contract.ts";

function makeSampleTrack(): PhysicsTrack {
  const frames = 61;
  const posesA: number[] = [];
  const posesB: number[] = [];
  for (let i = 0; i < frames; i++) {
    const t = i / 60;
    const x = t * 2;
    const y = Math.max(0.2, 2 - 4.9 * t * t);
    const angle = t * Math.PI * 0.5;
    posesA.push(x, y, 0, 0, Math.sin(angle * 0.5), 0, Math.cos(angle * 0.5));
    if (i >= 15) {
      posesB.push(-1, 0.5 + (i - 15) * 0.01, 0.5, 0, 0, 0, 1);
    }
  }
  return {
    version: 1,
    hz: 60,
    duration: 1,
    frames,
    seed: 42,
    bodies: {
      boxA: { poses: posesA, restAt: 0.9 },
      splinter_0: {
        startFrame: 15,
        endFrame: 45,
        group: "splinters",
        scale: [0.2, 0.1, 0.05],
        poses: posesB,
        restAt: null,
      },
      splinter_1: {
        startFrame: 15,
        group: "splinters",
        scale: [0.15, 0.08, 0.04],
        poses: posesB.slice(0, 21),
        restAt: 0.6,
      },
    },
    events: [
      { t: 0.25, kind: "break", body: "door", other: "latch", speed: 3.1, impulse: 14, pos: [0.4, 1, 0] },
      { t: 0.6, kind: "contact", body: "boxA", other: "floor", speed: 5.5, impulse: 22, pos: [1.2, 0, 0] },
      { t: 0.61, kind: "contact", body: "splinter_0", other: "floor", speed: 1.2, impulse: 0.8, pos: [0.5, 0, 0] },
      { t: 0.62, kind: "contact", body: "splinter_1", other: "floor", speed: 7.4, impulse: 2.1, pos: [0.6, 0, 0] },
      { t: 0.63, kind: "contact", body: "splinter_0", other: "wall", speed: 4.0, impulse: 1.4, pos: [0.7, 0.2, 0] },
    ],
  };
}

describe("materials and math helpers", () => {
  test("mulberry32 is deterministic for equal seeds", () => {
    const a = mulberry32(1337);
    const b = mulberry32(1337);
    const seqA = [a(), a(), a(), a(), a()];
    const seqB = [b(), b(), b(), b(), b()];
    expect(seqA).toEqual(seqB);
    expect(seqA.every((v) => v >= 0 && v < 1)).toBe(true);
  });

  test("roundNum normalizes negative zero and respects precision", () => {
    expect(Object.is(roundNum(-1e-9, 5), 0)).toBe(true);
    expect(roundNum(1.2345678, 4)).toBe(1.2346);
  });

  test("toQuat converts Euler XYZ and normalizes quaternions", () => {
    const q = toQuat([0, Math.PI * 0.5, 0]);
    expect(q[1]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(q[3]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(MATERIALS.wood.density).toBeGreaterThan(0);
    expect(MATERIALS.metal.density).toBeGreaterThan(MATERIALS.wood.density);
  });
});

describe("createPhysicsTrack and runtime player", () => {
  test("interpolates position/quaternion and clamps cleanly at bounds", () => {
    const player = createPhysicsTrack(makeSampleTrack());
    const out: BodyPose = { pos: [0, 0, 0], quat: [0, 0, 0, 1], visible: false };

    const pStart = player.sample("boxA", -0.5, out);
    expect(pStart).toBe(out);
    expect(pStart.visible).toBe(true);
    expect(pStart.pos[0]).toBeCloseTo(0, 5);
    expect(pStart.pos[1]).toBeCloseTo(2, 5);

    const pMid = player.sample("boxA", 0.5, out);
    expect(pMid.pos[0]).toBeCloseTo(1, 5);
    expect(pMid.quat[1]).toBeCloseTo(Math.sin(Math.PI * 0.125), 4);
    expect(pMid.quat[3]).toBeCloseTo(Math.cos(Math.PI * 0.125), 4);

    const pEnd = player.sample("boxA", 5.0, out);
    expect(pEnd.pos[0]).toBeCloseTo(2, 5);
    expect(pEnd.pos[1]).toBeCloseTo(0.2, 5);
  });

  test("handles startFrame, endFrame, and trimmed trailing rest poses", () => {
    const player = createPhysicsTrack(makeSampleTrack());
    expect(player.sample("splinter_0", 0.1).visible).toBe(false);
    expect(player.sample("splinter_0", 0.25).visible).toBe(true);
    expect(player.sample("splinter_0", 0.75).visible).toBe(false);

    const trimmed = player.sample("splinter_1", 0.9);
    expect(trimmed.visible).toBe(true);
    expect(trimmed.pos[1]).toBeCloseTo(0.52, 4);
  });

  test("apply supports full, positionOnly, and rotationOnly modes", () => {
    const player = createPhysicsTrack(makeSampleTrack());
    const rotOnlyObj = new THREE.Group();
    rotOnlyObj.position.set(5, 6, 7);
    player.apply("boxA", 0.5, rotOnlyObj, { mode: "rotationOnly" });
    expect(rotOnlyObj.position.toArray()).toEqual([5, 6, 7]);
    expect(rotOnlyObj.quaternion.y).toBeCloseTo(Math.sin(Math.PI * 0.125), 4);

    const posOnlyObj = new THREE.Group();
    posOnlyObj.quaternion.set(0, 0, 1, 0);
    player.apply("boxA", 0.5, posOnlyObj, { mode: "positionOnly", offset: [1, -1, 2] });
    expect(posOnlyObj.position.x).toBeCloseTo(2, 5);
    expect(posOnlyObj.position.y).toBeCloseTo(-0.225, 4);
    expect(posOnlyObj.quaternion.z).toBe(1);
  });

  test("bindMeshes validates names upfront and updates all bound targets", () => {
    const player = createPhysicsTrack(makeSampleTrack());
    const meshA = new THREE.Object3D();
    const meshB = new THREE.Object3D();
    expect(() => bindMeshes(player, { missing_body: meshA })).toThrow(/missing_body/);

    const update = bindMeshes(player, {
      boxA: meshA,
      splinter_0: { target: meshB, offset: [0, 1, 0] },
    });
    update(0.5);
    expect(meshA.position.x).toBeCloseTo(1, 5);
    expect(meshB.visible).toBe(true);
    expect(meshB.position.y).toBeCloseTo(1.65, 4);
  });

  test("bindInstancedMesh hides inactive instances and applies body scales", () => {
    const player = createPhysicsTrack(makeSampleTrack());
    const inst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial(),
      3,
    );
    const update = bindInstancedMesh(player, "splinters", inst);
    expect(inst.frustumCulled).toBe(false);

    const mat = new THREE.Matrix4();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    update(0.1);
    inst.getMatrixAt(0, mat);
    mat.decompose(pos, quat, scale);
    expect(scale.x).toBeGreaterThan(0);
    expect(scale.x).toBeLessThanOrEqual(1e-3);
    expect(pos.y).toBeLessThan(-1e4);

    update(0.3);
    inst.getMatrixAt(0, mat);
    mat.decompose(pos, quat, scale);
    expect(pos.x).toBeCloseTo(-1, 5);
    expect(scale.x).toBeCloseTo(0.2, 5);

    expect(inst.count).toBe(2);
  });

  test("verifyRewind passes on deterministic draw and throws on stateful drift", () => {
    const player = createPhysicsTrack(makeSampleTrack());
    const box = new THREE.Object3D();
    verifyRewind(
      (t) => player.apply("boxA", t, box),
      () => `${box.position.x.toFixed(5)}:${box.quaternion.y.toFixed(5)}`,
      [0, 0.25, 0.5, 0.9],
    );

    let counter = 0;
    expect(() =>
      verifyRewind(
        () => {
          counter++;
        },
        () => counter,
        [0, 0.5, 1],
      ),
    ).toThrow(/verifyRewind failed/);
  });
});

describe("direct art-direction helpers and audio extraction", () => {
  test("landOn shifts events, restAt, and timeOffset and is idempotent", () => {
    const track = makeSampleTrack();
    const shifted = landOn(track, 1.5, { kind: "contact", body: "boxA" });
    expect(shifted.timeOffset).toBeCloseTo(0.9, 5);
    const hit = shifted.events.find((e) => e.body === "boxA" && e.kind === "contact");
    expect(hit?.t).toBeCloseTo(1.5, 4);
    expect(shifted.bodies.boxA?.restAt).toBeCloseTo(1.8, 4);

    const shiftedAgain = landOn(shifted, 1.5, { kind: "contact", body: "boxA" });
    expect(shiftedAgain.timeOffset).toBeCloseTo(0.9, 5);

    const player = createPhysicsTrack(shifted);
    expect(player.sample("boxA", 0.5).visible).toBe(true);
    expect(player.sample("boxA", 0.5).pos[0]).toBeCloseTo(0, 5);
    expect(player.sample("boxA", 1.4).pos[0]).toBeCloseTo(1, 5);
  });

  test("shiftTrack shifts all timestamps cleanly", () => {
    const shifted = shiftTrack(makeSampleTrack(), 0.25);
    expect(shifted.timeOffset).toBeCloseTo(0.25, 5);
    expect(shifted.events[0]!.t).toBeCloseTo(0.5, 4);
  });

  test("sweep ranks candidates by scoreRestTarget", async () => {
    const base = makeSampleTrack();
    const res = await sweep(
      [0.4, 1.0, 2.0],
      (endX) => {
        const clone: PhysicsTrack = {
          ...base,
          bodies: {
            boxA: {
              ...base.bodies.boxA!,
              poses: [endX, 0.2, 0, 0, 0, 0, 1],
              restAt: endX > 1.5 ? 2.5 : 0.8,
            },
          },
        };
        return clone;
      },
      (track) => scoreRestTarget(track.bodies.boxA, [1.0, 0], { maxRestAt: 1.5 }),
    );
    expect(res.best.candidate).toBe(1.0);
    expect(res.best.score).toBe(0);
  });

  test("extractAudioCues debounces, caps keeping loudest hits, and passes SoundTimeline schema", () => {
    const track = makeSampleTrack();
    const cues = extractAudioCues(track, [
      {
        name: "wood-break",
        kind: "break",
        minGap: 0.05,
        minGain: -10,
        maxGain: -1,
        rateJitter: 0.08,
        track: "sfx-main",
      },
      {
        name: "debris-hit",
        kind: "contact",
        group: "splinters",
        minGap: 0.005,
        maxCount: 1,
        minSpeed: 1,
        maxSpeed: 8,
        minGain: -20,
        maxGain: -4,
        track: "sfx-main",
      },
    ]);

    expect(cues.length).toBe(2);
    expect(cues[0]!.name).toBe("wood-break");
    expect(cues[0]!.spatial?.at).toEqual([0.4, 1, 0]);
    expect(cues[1]!.name).toBe("debris-hit");
    expect(cues[1]!.event.body).toBe("splinter_1");

    const sfxRows = toAudioJsonSfx(cues);
    const parsed = SoundTimeline.parse({
      beds: [],
      sfx: sfxRows,
      tracks: [{ id: "sfx-main", name: "SFX", role: "impact" }],
    });
    expect(parsed.sfx.length).toBe(2);
    expect(formatCueSummary(cues)).toContain("wood-break");

    const player = createPhysicsTrack(track);
    expect(player.eventsIn(0.6, 0.62, { kind: "contact" }).length).toBe(3);
    expect(player.firstEvent({ kind: "break" })?.tag).toBeUndefined();
    expect(player.firstEvent({ kind: "contact", minSpeed: 7 })?.body).toBe("splinter_1");
  });
});
