import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

import {
  FORTNITE_DANCE_CREDIT,
  FORTNITE_DANCE_DURATION,
  fortniteDefaultDanceAct,
  fortniteDefaultDanceClip,
  fortniteDefaultDanceFace,
} from "../src/fortnite-dance";
import { perform } from "../src/perform";

const CAST_DIR = resolve(import.meta.dir, "../../../templates/real-film/assets/public/cast");
const CAST_FIXTURES = [
  { label: "Rocketbox Male_Adult_08", file: "Male_Adult_08.glb" },
  { label: "Rocketbox Female_Adult_08", file: "Female_Adult_08.glb" },
  { label: "MakeHuman man_young", file: "man_young.glb" },
  { label: "MakeHuman woman_asian", file: "woman_asian.glb" },
] as const;

async function loadGlb(path: string): Promise<THREE.Object3D> {
  const buf = readFileSync(path);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await new Promise<{ scene: THREE.Object3D }>((res, rej) =>
    loader.parse(ab, "", res, rej),
  );
  return gltf.scene;
}

function segmentSegmentDist(a0: THREE.Vector3, a1: THREE.Vector3, b0: THREE.Vector3, b1: THREE.Vector3) {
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

describe("real-actor/fortnite-dance", () => {
  test("exports CC BY attribution metadata and exact 6.833 s duration", () => {
    expect(FORTNITE_DANCE_DURATION).toBeCloseTo(6.8333, 3);
    expect(FORTNITE_DANCE_CREDIT.license).toContain("CC");
    expect(FORTNITE_DANCE_CREDIT.url).toContain("sketchfab.com");
  });

  test("fortniteDefaultDanceFace wraps periodically for negative and > duration timestamps within [0, 1]", () => {
    for (const t of [NaN, Infinity, -Infinity, -3.2, -0.5, 0, 0.38, 2.5, 5.5, 6.4, 6.833, 10.2]) {
      const weights = fortniteDefaultDanceFace(t);
      expect(Object.keys(weights).length).toBeGreaterThan(6);
      for (const [shape, value] of Object.entries(weights)) {
        expect(Number.isFinite(value), `${shape} at t=${t}`).toBe(true);
        expect(value, `${shape} >= 0`).toBeGreaterThanOrEqual(0);
        expect(value, `${shape} <= 1`).toBeLessThanOrEqual(1);
      }
    }
    const atBase = fortniteDefaultDanceFace(1.25);
    const atWrap = fortniteDefaultDanceFace(1.25 + FORTNITE_DANCE_DURATION);
    const atNeg = fortniteDefaultDanceFace(1.25 - FORTNITE_DANCE_DURATION);
    for (const key of Object.keys(atBase)) {
      expect(atWrap[key]).toBeCloseTo(atBase[key]!, 6);
      expect(atNeg[key]).toBeCloseTo(atBase[key]!, 6);
    }
  });

  test("throws cleanly and restores person transforms when rig is missing hips or bones", () => {
    const empty = new THREE.Group();
    empty.position.set(1, 2, 3);
    empty.rotation.set(0.2, 0.4, 0.6);
    expect(() => fortniteDefaultDanceClip(empty)).toThrow(/mixamorigHips/);
    expect(empty.position.toArray()).toEqual([1, 2, 3]);
    expect(empty.rotation.x).toBeCloseTo(0.2, 6);
    expect(empty.rotation.y).toBeCloseTo(0.4, 6);
    expect(empty.rotation.z).toBeCloseTo(0.6, 6);

    const hipsOnly = new THREE.Group();
    const hips = new THREE.Bone();
    hips.name = "mixamorigHips";
    hips.position.set(0, 0.9, 0);
    hipsOnly.add(hips);
    expect(() => fortniteDefaultDanceClip(hipsOnly)).toThrow(/only 1\//);
    expect(hips.position.y).toBeCloseTo(0.9, 6);
  });

  test("forwards options in fortniteDefaultDanceAct and respects ground/antiClip/clavicleScale flags", async () => {
    const actorPath = resolve(CAST_DIR, "Male_Adult_08.glb");
    expect(existsSync(actorPath)).toBe(true);
    const person = await loadGlb(actorPath);

    const baseClip = fortniteDefaultDanceClip(person);
    const noGroundClip = fortniteDefaultDanceClip(person, { ground: false });
    const noAntiClip = fortniteDefaultDanceClip(person, { antiClip: false });
    const fullClavClip = fortniteDefaultDanceClip(person, { clavicleScale: 1.0 });

    const act = fortniteDefaultDanceAct(person, {
      name: "Custom_Default_Dance",
      once: true,
      from: 0.2,
      to: 5.0,
      rate: 1.1,
      ground: false,
      antiClip: false,
      clavicleScale: 1.0,
    });
    expect(act.motion).toBeInstanceOf(THREE.AnimationClip);
    expect((act.motion as THREE.AnimationClip).name).toBe("Custom_Default_Dance");
    expect(act.once).toBe(true);
    expect(act.from).toBe(0.2);
    expect(act.to).toBe(5.0);
    expect(act.rate).toBe(1.1);

    const baseHips = baseClip.tracks.find((t) => t.name === "mixamorigHips.position")!;
    const noGroundHips = noGroundClip.tracks.find((t) => t.name === "mixamorigHips.position")!;
    let maxHipsDiff = 0;
    for (let i = 0; i < baseHips.values.length; i++) {
      maxHipsDiff = Math.max(maxHipsDiff, Math.abs(baseHips.values[i]! - noGroundHips.values[i]!));
    }
    expect(maxHipsDiff, "ground flag changes hips track").toBeGreaterThan(0.01);

    const baseArmR = baseClip.tracks.find((t) => t.name === "mixamorigRightArm.quaternion")!;
    const rawArmR = noAntiClip.tracks.find((t) => t.name === "mixamorigRightArm.quaternion")!;
    let maxArmDiff = 0;
    for (let i = 0; i < baseArmR.values.length; i += 4) {
      const qa = new THREE.Quaternion().fromArray(baseArmR.values, i);
      const qb = new THREE.Quaternion().fromArray(rawArmR.values, i);
      maxArmDiff = Math.max(maxArmDiff, qa.angleTo(qb));
    }
    expect(maxArmDiff, "antiClip flag changes arm clearance").toBeGreaterThan(0.05);

    const baseSh = baseClip.tracks.find((t) => t.name === "mixamorigLeftShoulder.quaternion")!;
    const fullSh = fullClavClip.tracks.find((t) => t.name === "mixamorigLeftShoulder.quaternion")!;
    let maxShDiff = 0;
    for (let i = 0; i < baseSh.values.length; i += 4) {
      const qa = new THREE.Quaternion().fromArray(baseSh.values, i);
      const qb = new THREE.Quaternion().fromArray(fullSh.values, i);
      maxShDiff = Math.max(maxShDiff, qa.angleTo(qb));
    }
    expect(maxShDiff, "clavicleScale flag changes shoulder track").toBeGreaterThan(0.08);
  });

  test("retargets cleanly across all 206 frames on Rocketbox and MakeHuman male/female rigs with zero clipping", async () => {
    for (const fixture of CAST_FIXTURES) {
      const path = resolve(CAST_DIR, fixture.file);
      expect(existsSync(path), `missing fixture ${path}`).toBe(true);
      const person = await loadGlb(path);
      const clip = fortniteDefaultDanceClip(person);

      expect(clip.duration).toBeCloseTo(FORTNITE_DANCE_DURATION, 4);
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

      const show = perform(person, { dance: { motion: clip } }, [
        { t: 0, at: [0, 0], act: "dance", yaw: 0 },
      ]);
      expect(show.warnings, `${fixture.label} perform warnings`).toEqual([]);

      const wp = (n: string) => person.getObjectByName(n)!.getWorldPosition(new THREE.Vector3());
      const wq = (n: string) => person.getObjectByName(n)!.getWorldQuaternion(new THREE.Quaternion());
      person.updateMatrixWorld(true);
      const restHeadQInv = wq("mixamorigHead").invert();

      let minToeY = Infinity;
      let minTorsoDist = Infinity;
      let minTorsoInfo = "";
      let minCrossedForearm = Infinity;
      let minCrossedFinger = Infinity;
      let minKneeDist = Infinity;
      let minShinDist = Infinity;
      let maxHeadPitchUpDeg = -90;

      const totalFrames = Math.round(FORTNITE_DANCE_DURATION * 30);
      for (let f = 0; f <= totalFrames; f++) {
        const t = Math.min(FORTNITE_DANCE_DURATION, f / 30);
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

        if (t >= 5.75) {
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

        const headFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(wq("mixamorigHead").multiply(restHeadQInv));
        const pitchUp = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(headFwd.y, -1, 1)));
        if (pitchUp > maxHeadPitchUpDeg) maxHeadPitchUpDeg = pitchUp;
      }

      expect(minToeY, `${fixture.label} toe above ground`).toBeGreaterThanOrEqual(-0.005);
      expect(minTorsoDist, `${fixture.label} torso clearance (${minTorsoInfo})`).toBeGreaterThan(0.14);
      expect(minCrossedForearm, `${fixture.label} crossed forearm clearance`).toBeGreaterThan(0.065);
      expect(minCrossedFinger, `${fixture.label} crossed right-finger clearance`).toBeGreaterThan(0.055);
      expect(minKneeDist, `${fixture.label} knee clearance`).toBeGreaterThan(0.185);
      expect(minShinDist, `${fixture.label} shin clearance`).toBeGreaterThan(0.105);
      expect(maxHeadPitchUpDeg, `${fixture.label} no skyward head stare`).toBeLessThan(20);

      for (const clapT of [0.38, 2.42]) {
        show.at(clapT);
        person.updateMatrixWorld(true);
        const pL = wp("mixamorigLeftHandMiddle1");
        const pR = wp("mixamorigRightHandMiddle1");
        const palmDist = pL.distanceTo(pR);
        expect(palmDist, `${fixture.label} clap@${clapT}s close enough`).toBeLessThan(0.07);
        expect(palmDist, `${fixture.label} clap@${clapT}s no slicing`).toBeGreaterThan(0.025);
      }

      const FINGER_TEST_RE = /^mixamorig(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[123]\.quaternion$/;
      let popCount = 0;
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
              span === 1 ? inner0 : Math.max(inner0, innerEnd, THREE.MathUtils.radToDeg(qa.angleTo(qb)));
            if (total >= 15 && inner0 > 4 * Math.max(flankL, 1) && innerEnd > 4 * Math.max(flankR, 1)) {
              popCount++;
              popList.push(`${track.name}@f${i}(${total.toFixed(1)}°)`);
            }
          }
        }
      }
      expect(popCount, `${fixture.label} 0 rotational pops: ${popList.join(", ")}`).toBe(0);
    }
  });

  test("clip is invariant to root transform (position/rotation/scale) and already-posed actors, and restores pose", async () => {
    const actorPath = resolve(CAST_DIR, "Male_Adult_08.glb");
    const baseActor = await loadGlb(actorPath);
    const baseClip = fortniteDefaultDanceClip(baseActor);

    const scaledActor = await loadGlb(actorPath);
    scaledActor.position.set(4, 1.5, -3);
    scaledActor.rotation.set(0.1, 1.2, -0.05);
    scaledActor.scale.setScalar(2.0);
    scaledActor.updateMatrixWorld(true);
    const scaledClip = fortniteDefaultDanceClip(scaledActor);

    expect(scaledActor.scale.x).toBeCloseTo(2.0, 6);
    expect(scaledActor.position.x).toBeCloseTo(4, 6);

    const baseHips = baseClip.tracks.find((t) => t.name === "mixamorigHips.position")!;
    const scaledHips = scaledClip.tracks.find((t) => t.name === "mixamorigHips.position")!;
    for (let i = 0; i < baseHips.values.length; i++) {
      expect(scaledHips.values[i]).toBeCloseTo(baseHips.values[i]!, 3);
    }

    const posedActor = await loadGlb(actorPath);
    const show = perform(posedActor, { dance: { motion: baseClip } }, [
      { t: 0, at: [0, 0], act: "dance", yaw: 0 },
    ]);
    show.at(2.0);
    const posedHips = posedActor.getObjectByName("mixamorigHips")!;
    posedHips.position.y += 30;
    posedActor.updateMatrixWorld(true);
    const beforeArmQ = posedActor.getObjectByName("mixamorigRightArm")!.quaternion.clone();
    const beforeHipsPos = posedHips.position.clone();

    const reClip = fortniteDefaultDanceClip(posedActor);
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
