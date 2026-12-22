import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

import {
  buildFortniteDanceClip,
  fortniteDanceAct,
  fortniteDanceClip,
  fortniteDanceFace,
  type FortniteDanceDefinition,
  type FortniteDanceId,
  type FortniteDanceOptions,
  genericDanceFace,
  getFortniteDance,
  listFortniteDances,
} from "../../src/fortnite-dances";
import { perform } from "../../src/perform";

const STARTER_CAST = resolve(import.meta.dir, "../../../../templates/real-film/assets/public/cast");
const FIXTURE_CAST = resolve(import.meta.dir, "../fixtures/cast");
export const castPath = (file: string) => resolve(file === "Male_Adult_08.glb" ? STARTER_CAST : FIXTURE_CAST, file);

export const CAST_FIXTURES = [
  { label: "Rocketbox Male_Adult_08", file: "Male_Adult_08.glb" },
  { label: "Rocketbox Female_Adult_08", file: "Female_Adult_08.glb" },
  { label: "MakeHuman man_young", file: "man_young.glb" },
  { label: "MakeHuman woman_asian", file: "woman_asian.glb" },
] as const;

const FINGER_TEST_RE =
  /^mixamorig(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[123]\.quaternion$/;

const glbBytesCache = new Map<string, Buffer>();

export async function loadCastFixture(file: string): Promise<THREE.Object3D> {
  const path = castPath(file);
  expect(existsSync(path), `missing fixture ${path}`).toBe(true);
  let buf = glbBytesCache.get(path);
  if (!buf) {
    buf = readFileSync(path);
    glbBytesCache.set(path, buf);
  }
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await new Promise<{ scene: THREE.Object3D }>((res, rej) =>
    loader.parse(ab, "", res, rej),
  );
  return gltf.scene;
}

export function segmentSegmentDist(
  a0: THREE.Vector3,
  a1: THREE.Vector3,
  b0: THREE.Vector3,
  b1: THREE.Vector3,
): number {
  const segA = new THREE.Line3(a0, a1);
  const segB = new THREE.Line3(b0, b1);
  let best = Infinity;
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  for (let i = 0; i <= 6; i++) {
    segA.at(i / 6, p);
    segB.closestPointToPoint(p, true, q);
    const d = p.distanceTo(q);
    if (d < best) best = d;
  }
  return best;
}

export function detectRotationalPops(clip: THREE.AnimationClip): string[] {
  const popList: string[] = [];
  for (const track of clip.tracks) {
    if (!track.name.endsWith(".quaternion") || FINGER_TEST_RE.test(track.name)) continue;
    const nFrames = track.values.length / 4;
    const steps: number[] = [0];
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    for (let f = 1; f < nFrames; f++) {
      qa.fromArray(track.values, (f - 1) * 4);
      qb.fromArray(track.values, f * 4);
      steps.push(THREE.MathUtils.radToDeg(qa.angleTo(qb)));
    }
    for (const span of [2, 1]) {
      for (let i = 2; i + span < nFrames - 1; i++) {
        const flankL = steps[i - 1]!;
        const flankR = steps[i + span]!;
        const inner0 = steps[i]!;
        const innerEnd = steps[i + span - 1]!;
        qa.fromArray(track.values, (i - 1) * 4);
        qb.fromArray(track.values, (i + span - 1) * 4);
        const total =
          span === 1
            ? inner0
            : Math.max(inner0, innerEnd, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
        if (total >= 15 && inner0 > 4 * Math.max(flankL, 1) && innerEnd > 4 * Math.max(flankR, 1)) {
          popList.push(`${track.name}@f${i}(${total.toFixed(1)}°)`);
        }
      }
    }
  }
  return popList;
}

export interface FortniteDanceTestOptions {
  minToeY?: number;
  minTorsoDist?: number;
  minKneeDist?: number;
  minShinDist?: number;
  maxHeadPitchUpDeg?: number;
  clapTimes?: readonly number[];
  crossedArmsAfter?: number;
  minCrossedForearm?: number;
  minCrossedFinger?: number;
  checkPeriodicFace?: boolean;
  expectAntiClipDelta?: boolean;
  expectClavicleDelta?: boolean;
  expectGroundDelta?: boolean;
}

export function describeFortniteDance(
  danceOrId: FortniteDanceId | FortniteDanceDefinition,
  opts: FortniteDanceTestOptions = {},
) {
  const isRegisteredId = typeof danceOrId === "string";
  const resolveDef = (): FortniteDanceDefinition =>
    isRegisteredId ? getFortniteDance(danceOrId) : danceOrId;
  const id = isRegisteredId ? danceOrId : danceOrId.id;

  const makeClip = (person: THREE.Object3D, clipOpts?: FortniteDanceOptions) =>
    isRegisteredId
      ? fortniteDanceClip(person, danceOrId, clipOpts)
      : buildFortniteDanceClip(person, danceOrId, clipOpts);

  const sampleFace = (t: number) => {
    if (isRegisteredId) return fortniteDanceFace(danceOrId, t);
    return danceOrId.face
      ? danceOrId.face(t)
      : genericDanceFace(t, danceOrId.data.duration, danceOrId.bpm);
  };

  const {
    minToeY: minToeThreshold = -0.005,
    minTorsoDist: minTorsoThreshold = 0.135,
    minKneeDist: minKneeThreshold = 0.175,
    minShinDist: minShinThreshold = 0.1,
    maxHeadPitchUpDeg: maxHeadThreshold = 22,
    clapTimes = [],
    crossedArmsAfter,
    minCrossedForearm: minCrossedForearmThreshold = 0.065,
    minCrossedFinger: minCrossedFingerThreshold = 0.055,
    checkPeriodicFace = true,
    expectAntiClipDelta = false,
    expectClavicleDelta = false,
    expectGroundDelta = false,
  } = opts;

  describe(`real-actor/fortnite-dances/${id}`, () => {
    test("defines valid metadata, packed data, and attribution credit", () => {
      const def = resolveDef();
      expect(def.id).toBe(id);
      expect(def.data.duration).toBeGreaterThan(0.5);
      expect(def.data.fps).toBeGreaterThanOrEqual(15);
      expect(def.data.frames).toBeGreaterThanOrEqual(10);
      expect(def.data.bones.length).toBe(52);
      expect(def.credit.license.length).toBeGreaterThan(0);
      expect(def.credit.url.length).toBeGreaterThan(0);
      if (isRegisteredId) {
        expect(listFortniteDances().some((m) => m.id === id)).toBe(true);
      }
    });

    test("face weights stay finite in [0, 1] and wrap cleanly", () => {
      const def = resolveDef();
      const dur = def.data.duration;
      const samples = [
        NaN,
        Infinity,
        -Infinity,
        -dur * 0.5,
        -0.25,
        0,
        dur * 0.25,
        dur * 0.5,
        dur * 0.75,
        dur,
        dur * 1.4,
      ];
      for (const t of samples) {
        const weights = sampleFace(t);
        expect(Object.keys(weights).length).toBeGreaterThan(4);
        for (const [shape, value] of Object.entries(weights)) {
          expect(Number.isFinite(value), `${shape} at t=${t}`).toBe(true);
          expect(value, `${shape} >= 0`).toBeGreaterThanOrEqual(0);
          expect(value, `${shape} <= 1`).toBeLessThanOrEqual(1);
        }
      }
      if (checkPeriodicFace && def.loop) {
        const base = sampleFace(dur * 0.31);
        const wrapped = sampleFace(dur * 0.31 + dur);
        const neg = sampleFace(dur * 0.31 - dur);
        for (const key of Object.keys(base)) {
          expect(wrapped[key]).toBeCloseTo(base[key]!, 5);
          expect(neg[key]).toBeCloseTo(base[key]!, 5);
        }
      }
    });

    test("throws cleanly and restores transforms on invalid rigs", () => {
      const empty = new THREE.Group();
      empty.position.set(1, 2, 3);
      empty.rotation.set(0.2, 0.4, 0.6);
      expect(() => makeClip(empty)).toThrow(/mixamorigHips/);
      expect(empty.position.toArray()).toEqual([1, 2, 3]);
      expect(empty.rotation.x).toBeCloseTo(0.2, 6);
      expect(empty.rotation.y).toBeCloseTo(0.4, 6);
      expect(empty.rotation.z).toBeCloseTo(0.6, 6);

      const hipsOnly = new THREE.Group();
      const hips = new THREE.Bone();
      hips.name = "mixamorigHips";
      hips.position.set(0, 0.9, 0);
      hipsOnly.add(hips);
      expect(() => makeClip(hipsOnly)).toThrow(/only 1\//);
      expect(hips.position.y).toBeCloseTo(0.9, 6);
    });

    test("respects clip options cleanly", async () => {
      const person = await loadCastFixture("Male_Adult_08.glb");
      const baseClip = makeClip(person);
      if (isRegisteredId) {
        const act = fortniteDanceAct(person, danceOrId, {
          name: `Custom_${id}`,
          once: true,
          from: 0.1,
          to: Math.min(2.0, baseClip.duration),
          rate: 1.1,
          ground: false,
          antiClip: false,
          clavicleScale: 1.0,
        });
        expect(act.motion).toBeInstanceOf(THREE.AnimationClip);
        expect((act.motion as THREE.AnimationClip).name).toBe(`Custom_${id}`);
        expect(act.once).toBe(true);
        expect(act.from).toBe(0.1);
        expect(act.rate).toBe(1.1);
      } else {
        const namedClip = makeClip(person, { name: `Custom_${id}` });
        expect(namedClip.name).toBe(`Custom_${id}`);
      }

      if (expectGroundDelta) {
        const noGround = makeClip(person, { ground: false });
        const a = baseClip.tracks.find((t) => t.name === "mixamorigHips.position")!;
        const b = noGround.tracks.find((t) => t.name === "mixamorigHips.position")!;
        let maxDiff = 0;
        for (let i = 0; i < a.values.length; i++) {
          maxDiff = Math.max(maxDiff, Math.abs(a.values[i]! - b.values[i]!));
        }
        expect(maxDiff).toBeGreaterThan(0.005);
      }

      if (expectAntiClipDelta) {
        const raw = makeClip(person, { antiClip: false });
        const a = baseClip.tracks.find((t) => t.name === "mixamorigRightArm.quaternion")!;
        const b = raw.tracks.find((t) => t.name === "mixamorigRightArm.quaternion")!;
        let maxDiff = 0;
        for (let i = 0; i < a.values.length; i += 4) {
          const qa = new THREE.Quaternion().fromArray(a.values, i);
          const qb = new THREE.Quaternion().fromArray(b.values, i);
          maxDiff = Math.max(maxDiff, qa.angleTo(qb));
        }
        expect(maxDiff).toBeGreaterThan(0.02);
      }

      if (expectClavicleDelta) {
        const fullClav = makeClip(person, { clavicleScale: 1.0 });
        const a = baseClip.tracks.find((t) => t.name === "mixamorigLeftShoulder.quaternion")!;
        const b = fullClav.tracks.find((t) => t.name === "mixamorigLeftShoulder.quaternion")!;
        let maxDiff = 0;
        for (let i = 0; i < a.values.length; i += 4) {
          const qa = new THREE.Quaternion().fromArray(a.values, i);
          const qb = new THREE.Quaternion().fromArray(b.values, i);
          maxDiff = Math.max(maxDiff, qa.angleTo(qb));
        }
        expect(maxDiff).toBeGreaterThan(0.02);
      }
    });

    test("retargets cleanly across all 4 Rocketbox/MakeHuman rigs with 0 pops and zero clipping", async () => {
      const def = resolveDef();
      const dur = def.data.duration;

      for (const fixture of CAST_FIXTURES) {
        const person = await loadCastFixture(fixture.file);
        const clip = makeClip(person);

        expect(clip.duration).toBeCloseTo(dur, 4);
        expect(clip.tracks.length).toBeGreaterThanOrEqual(52);

        for (const track of clip.tracks) {
          for (let k = 0; k < track.values.length; k++) {
            expect(Number.isFinite(track.values[k]!), `${fixture.label} ${track.name}`).toBe(true);
          }
          if (track.name.endsWith(".quaternion")) {
            for (let f = 0; f < track.values.length; f += 4) {
              const len = Math.hypot(
                track.values[f]!,
                track.values[f + 1]!,
                track.values[f + 2]!,
                track.values[f + 3]!,
              );
              expect(len, `${fixture.label} ${track.name} unit quat`).toBeCloseTo(1, 3);
            }
          }
        }

        const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
        const wq = (n: string) =>
          person.getObjectByName(n)!.getWorldQuaternion(new THREE.Quaternion());
        person.updateMatrixWorld(true);
        const restHeadQInv = wq("mixamorigHead").invert();

        const show = perform(person, { dance: { motion: clip } }, [
          { t: 0, at: [0, 0], act: "dance", yaw: 0 },
        ]);
        expect(show.warnings, `${fixture.label} perform warnings`).toEqual([]);

        let minToeY = Infinity;
        let minTorsoDist = Infinity;
        let minTorsoInfo = "";
        let minCrossedForearm = Infinity;
        let minCrossedFinger = Infinity;
        let minKneeDist = Infinity;
        let minShinDist = Infinity;
        let maxHeadPitchUpDeg = -90;

        const totalFrames = Math.round(dur * 30);
        for (let f = 0; f <= totalFrames; f++) {
          const t = Math.min(dur, f / 30);
          show.at(t);
          person.updateMatrixWorld(true);

          const toeY = Math.min(wp("mixamorigLeftToeBase").y, wp("mixamorigRightToeBase").y);
          if (toeY < minToeY) minToeY = toeY;

          const spineSeg = new THREE.Line3(wp("mixamorigSpine"), wp("mixamorigSpine2"));
          for (const boneName of ["mixamorigLeftHandMiddle2", "mixamorigRightHandMiddle2"]) {
            const p = wp(boneName);
            const d = p.distanceTo(spineSeg.closestPointToPoint(p, true, new THREE.Vector3()));
            if (d < minTorsoDist) {
              minTorsoDist = d;
              minTorsoInfo = `${boneName}@${t.toFixed(2)}s`;
            }
          }

          if (crossedArmsAfter !== undefined && t >= crossedArmsAfter) {
            const dFore = segmentSegmentDist(
              wp("mixamorigLeftForeArm"),
              wp("mixamorigLeftHand"),
              wp("mixamorigRightForeArm"),
              wp("mixamorigRightHand"),
            );
            if (dFore < minCrossedForearm) minCrossedForearm = dFore;

            const segL = new THREE.Line3(wp("mixamorigLeftForeArm"), wp("mixamorigLeftHand"));
            const midR = wp("mixamorigRightHandMiddle2");
            const dFin = midR.distanceTo(segL.closestPointToPoint(midR, true, new THREE.Vector3()));
            if (dFin < minCrossedFinger) minCrossedFinger = dFin;
          }

          const kneeDist = wp("mixamorigLeftLeg").distanceTo(wp("mixamorigRightLeg"));
          if (kneeDist < minKneeDist) minKneeDist = kneeDist;

          const shinDist = segmentSegmentDist(
            wp("mixamorigLeftLeg"),
            wp("mixamorigLeftFoot"),
            wp("mixamorigRightLeg"),
            wp("mixamorigRightFoot"),
          );
          if (shinDist < minShinDist) minShinDist = shinDist;

          const headFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(
            wq("mixamorigHead").multiply(restHeadQInv),
          );
          const pitchUp = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(headFwd.y, -1, 1)));
          if (pitchUp > maxHeadPitchUpDeg) maxHeadPitchUpDeg = pitchUp;
        }

        expect(minToeY, `${fixture.label} toe above ground`).toBeGreaterThanOrEqual(minToeThreshold);
        expect(minTorsoDist, `${fixture.label} torso clearance (${minTorsoInfo})`).toBeGreaterThan(
          minTorsoThreshold,
        );
        if (crossedArmsAfter !== undefined) {
          expect(minCrossedForearm, `${fixture.label} crossed forearm`).toBeGreaterThan(
            minCrossedForearmThreshold,
          );
          expect(minCrossedFinger, `${fixture.label} crossed finger`).toBeGreaterThan(
            minCrossedFingerThreshold,
          );
        }
        expect(minKneeDist, `${fixture.label} knee clearance`).toBeGreaterThan(minKneeThreshold);
        expect(minShinDist, `${fixture.label} shin clearance`).toBeGreaterThan(minShinThreshold);
        expect(maxHeadPitchUpDeg, `${fixture.label} head sky-stare`).toBeLessThan(maxHeadThreshold);

        for (const clapT of clapTimes) {
          show.at(clapT);
          person.updateMatrixWorld(true);
          const palmDist = wp("mixamorigLeftHandMiddle1").distanceTo(wp("mixamorigRightHandMiddle1"));
          expect(palmDist, `${fixture.label} clap@${clapT}s close enough`).toBeLessThan(0.07);
          expect(palmDist, `${fixture.label} clap@${clapT}s no slicing`).toBeGreaterThan(0.025);
        }

        const pops = detectRotationalPops(clip);
        expect(pops.length, `${fixture.label} 0 rotational pops: ${pops.join(", ")}`).toBe(0);
      }
    });

    test("is invariant to root transform and elevated hips, and restores pre-existing pose", async () => {
      const baseActor = await loadCastFixture("Male_Adult_08.glb");
      const baseClip = makeClip(baseActor);

      const scaledActor = await loadCastFixture("Male_Adult_08.glb");
      scaledActor.position.set(4, 1.5, -3);
      scaledActor.rotation.set(0.1, 1.2, -0.05);
      scaledActor.scale.setScalar(2.0);
      scaledActor.updateMatrixWorld(true);
      const scaledClip = makeClip(scaledActor);

      expect(scaledActor.scale.x).toBeCloseTo(2.0, 6);
      expect(scaledActor.position.x).toBeCloseTo(4, 6);

      const baseHips = baseClip.tracks.find((t) => t.name === "mixamorigHips.position")!;
      const scaledHips = scaledClip.tracks.find((t) => t.name === "mixamorigHips.position")!;
      for (let i = 0; i < baseHips.values.length; i++) {
        expect(scaledHips.values[i]).toBeCloseTo(baseHips.values[i]!, 3);
      }

      const posedActor = await loadCastFixture("Male_Adult_08.glb");
      const show = perform(posedActor, { dance: { motion: baseClip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);
      show.at(Math.min(1.5, baseClip.duration * 0.5));
      const posedHips = posedActor.getObjectByName("mixamorigHips")!;
      posedHips.position.y += 30;
      posedActor.updateMatrixWorld(true);
      const beforeArmQ = posedActor.getObjectByName("mixamorigRightArm")!.quaternion.clone();
      const beforeHipsPos = posedHips.position.clone();

      const reClip = makeClip(posedActor);
      const afterArmQ = posedActor.getObjectByName("mixamorigRightArm")!.quaternion;
      expect(afterArmQ.x).toBeCloseTo(beforeArmQ.x, 6);
      expect(afterArmQ.y).toBeCloseTo(beforeArmQ.y, 6);
      expect(afterArmQ.z).toBeCloseTo(beforeArmQ.z, 6);
      expect(afterArmQ.w).toBeCloseTo(beforeArmQ.w, 6);
      expect(posedHips.position.distanceTo(beforeHipsPos)).toBeLessThan(1e-5);

      const baseArm = baseClip.tracks.find((t) => t.name === "mixamorigRightArm.quaternion")!;
      const reArm = reClip.tracks.find((t) => t.name === "mixamorigRightArm.quaternion")!;
      for (let i = 0; i < baseArm.values.length; i += 4) {
        const qa = new THREE.Quaternion().fromArray(baseArm.values, i);
        const qb = new THREE.Quaternion().fromArray(reArm.values, i);
        expect(qa.angleTo(qb)).toBeLessThan(0.01);
      }

      const reHips = reClip.tracks.find((t) => t.name === "mixamorigHips.position")!;
      for (let i = 0; i < baseHips.values.length; i++) {
        expect(reHips.values[i]).toBeCloseTo(baseHips.values[i]!, 2);
      }
    });
  });
}
