import * as THREE from "three";

import type { QuadrupedRig } from "../quadruped";
import { animalBody, type BodyState, GAITS, type Gait } from "./bodies";
import { type FootSamples, plantFeet } from "./feet";
import { reachLeg, turnBone } from "./joints";
import { livenUp, weightShift } from "./life";
import { bakeMotion, HZ } from "./motion";
import type { AnimalCue } from "./path";

export type { AnimalAct, AnimalCue } from "./path";

export interface TravelOptions {
  ground?: (x: number, z: number) => number;
  seed?: number;
  dress?: (rig: QuadrupedRig) => void;
}

export interface AnimalMoment {
  x: number;
  y: number;
  z: number;
  yaw: number;
  gait: Gait | null;
}

export interface Travel {
  at(t: number): AnimalMoment;
  where(t: number): AnimalMoment;
}

const seedOf = (text: string) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i)).reduce((a, code) => (a * 31 + code) % 100_003, 7);
const NECK_SHARE = [1, 1.2, 1.2, 1.4];

export function travel(rig: QuadrupedRig, cues: readonly AnimalCue[], o: TravelOptions = {}): Travel {
  const body = animalBody(rig);
  const ground = o.ground ?? (() => 0);
  const motion = bakeMotion(body, cues, ground);
  const seed = o.seed ?? seedOf(`${rig.root.name} ${cues[0]!.at.join(" ")}`);
  const h = body.hip;
  const forward = new THREE.Vector3();
  const home = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const nudge = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  const paws = body.legs.map(() => new THREE.Vector3());
  const pose = (t: number): BodyState => {
    const s = motion.state(t);
    livenUp(s, t, seed, body.kind !== "deer");
    body.pose(s);
    o.dress?.(rig);
    forward.set(Math.sin(s.yaw), 0, Math.cos(s.yaw));
    body.legs.forEach((leg, k) => {
      const paw = paws[k]!.copy(rig.world(leg.paw));
      if (Math.abs(s.warp - 1) < 1e-3) return;
      home.copy(body.home[k]!).applyAxisAngle(up, s.yaw);
      home.x += s.x;
      home.z += s.z;
      paw.addScaledVector(forward, (s.warp - 1) * (paw.x - home.x) * forward.x + (s.warp - 1) * (paw.z - home.z) * forward.z);
    });
    return s;
  };

  const travels = () => {
    const first = { ...motion.state(motion.from) };
    for (let i = 1; i < motion.samples; i++) {
      const s = motion.state(motion.from + i / HZ);
      if (Math.abs(s.x - first.x) + Math.abs(s.z - first.z) + Math.abs(s.yaw - first.yaw) + Math.abs(s.y - first.y) + s.dip > 1e-3) return true;
    }
    return false;
  };
  let plant: ReturnType<typeof plantFeet> | null | undefined;
  const bake = () => {
    if (!travels()) return null;
    const samples: FootSamples = {
      paws: body.legs.map(() => new Float32Array(motion.samples * 3)),
      lifted: body.legs.map(() => new Uint8Array(motion.samples)),
    };
    for (let i = 0; i < motion.samples; i++) {
      const s = pose(motion.from + i / HZ);
      const air = s.air > 0.5;
      paws.forEach((paw, k) => {
        paw.toArray(samples.paws[k]!, i * 3);
        samples.lifted[k]![i] = air || paw.y - ground(paw.x, paw.z) - body.stand[k]! > 0.035 * h ? 1 : 0;
      });
    }
    return plantFeet(samples, {
      ground,
      stand: body.stand,
      give: 0.03 * h,
      radius: 0.11 * h,
      step: Math.round(0.2 * Math.sqrt(h) * HZ),
      lift: 0.09 * h,
    });
  };

  const stand = (k: number, spot: THREE.Vector3) => {
    const leg = body.legs[k]!;
    const paw = rig.world(leg.paw);
    if (spot.distanceToSquared(paw) < 1e-8) return;
    nudge.copy(spot).sub(paw);
    reachLeg(rig, leg.upper, leg.lower, leg.end, rig.world(leg.end).add(nudge), body.hinges[k]!);
  };

  const where = (t: number): AnimalMoment => {
    const s = motion.state(t);
    const gait = GAITS.reduce<Gait | null>((best, g) => (s[g] > (best ? s[best] : 0.05) ? g : best), null);
    return { x: s.x, y: s.y, z: s.z, yaw: s.yaw, gait };
  };

  return {
    where,
    at(t) {
      if (plant === undefined) plant = bake();
      const s = pose(t);
      if (plant) {
        const f = THREE.MathUtils.clamp((t - motion.from) * HZ, 0, motion.samples - 1);
        for (let k = 0; k < body.legs.length; k++) stand(k, plant(k, f, paws[k]!, goal));
        rig.root.updateMatrixWorld(true);
      }
      const sway = s.quiet * 0.012 * h;
      if (sway > 1e-5) {
        const held = body.legs.map((leg) => rig.world(leg.paw));
        const [side, ahead] = weightShift(t, seed);
        const size = Math.max(1e-6, rig.root.scale.y);
        rig.shift(body.pelvis, (side * sway) / size, 0, (ahead * sway) / size);
        rig.root.updateMatrixWorld(true);
        held.forEach((spot, k) => stand(k, spot));
      }
      const total = body.neck.reduce((a, _, i) => a + NECK_SHARE[i]!, 0);
      body.neck.forEach((bone, i) => turnBone(rig, bone, (s.neckDown * NECK_SHARE[i]!) / total, (s.neckSide * NECK_SHARE[i]!) / total));
      rig.root.updateMatrixWorld(true);
      return where(t);
    },
  };
}
