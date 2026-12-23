import * as THREE from "three";

import { type BlendMode, blendRigPose, type BoundaryState, createRigPose, mixPose, type RigPose } from "./blend";
import { legCorrector, type LegBones, type LegPoints, legPoints, legSampler } from "./foot-leg";
import { type FootFrame, footPlan, type FootState, type Frame, LEANS, PLAN_AHEAD, PLAN_HZ } from "./foot-plan";
import type { Standing } from "./planned-stop";

const ADULT_LEG = 0.86;
const LOW = 0.05;
const STILL_SPEED = 0.45;
const TREADMILL = 0.2;
const PLANTABLE = 0.6;
const STAYS = 0.04;
const STRAIGHT = 0.65;
const CROUCH = 0.4;
const KEPT = PLAN_AHEAD + 4;
const TOUCHDOWN = 0.04;
const TOUCHDOWN_WITHIN = 0.15;

export interface Sampler {
  boneIndex: number;
  kind: "pos" | "quat";
  interpolant: THREE.Interpolant;
}

export interface DrawSpec {
  leg: number;
  act: string;
  time: number;
  into: number;
  fade: number;
  mode: BlendMode;
  facing: number;
  yaw: number;
  shown: boolean;
  terrain: boolean;
  level: boolean;
  travels: boolean;
  under: readonly { act: string; time: number; share: number; legs: number }[];
  step: { lead: number; land: number; end: number | null; low: boolean } | null;
  ramping: boolean;
  clears: boolean;
}

export interface FootPlantSource {
  person: THREE.Object3D;
  legs: [LegBones, LegBones];
  indexOf: (node: THREE.Object3D) => number;
  restPose: RigPose;
  acts: ReadonlyMap<string, { samplers: Sampler[]; duration: number; once: boolean; feet: boolean }>;
  carried: (act: string, time: number, out: THREE.Vector3) => number;
  spec: (t: number, position: THREE.Vector3) => DrawSpec;
  boundary: (leg: number) => { outgoing: BoundaryState; targetAtSwitch: RigPose } | null;
  cuts: number[];
  start: number;
  natural: boolean;
  groundAt?: (x: number, z: number) => number;
}

const median = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1] ?? 0;

export function createFootPlant(source: FootPlantSource) {
  const { person, legs, restPose, acts, groundAt } = source;
  const chain = [
    ...new Set(legs.flatMap((leg) => leg.chain.map((node) => source.indexOf(node)))),
  ].filter((i) => i >= 0);
  const local = new Map(chain.map((full, i) => [full, i]));
  const sample = legSampler(person, legs, (node) => local.get(source.indexOf(node)) ?? -1);
  const pick = <T extends RigPose>(from: T, out = createRigPose(chain.length)) => {
    chain.forEach((full, i) => {
      out.pos.set(from.pos.subarray(full * 3, full * 3 + 3), i * 3);
      out.quat.set(from.quat.subarray(full * 4, full * 4 + 4), i * 4);
    });
    return out;
  };
  const rest = pick(restPose);
  const pickVectors = (from: Float32Array) =>
    Float32Array.from(chain.flatMap((full) => Array.from(from.subarray(full * 3, full * 3 + 3))));
  const legSamplers = new Map(
    [...acts].map(([name, act]) => [
      name,
      act.samplers.flatMap((s) => {
        const boneIndex = local.get(s.boneIndex);
        return boneIndex === undefined ? [] : [{ ...s, boneIndex }];
      }),
    ]),
  );
  const boundaries = new Map<number, { outgoing: BoundaryState; targetAtSwitch: RigPose } | null>();
  const boundaryOf = (leg: number) => {
    let found = boundaries.get(leg);
    if (found === undefined) {
      const full = source.boundary(leg);
      found = full && {
        outgoing: {
          pose: pick(full.outgoing.pose),
          vel: pickVectors(full.outgoing.vel),
          angVel: pickVectors(full.outgoing.angVel),
        },
        targetAtSwitch: pick(full.targetAtSwitch),
      };
      boundaries.set(leg, found);
    }
    return found;
  };

  const now = createRigPose(chain.length);
  const spare = createRigPose(chain.length);
  const blended = createRigPose(chain.length);
  const poseOf = (act: string, time: number, now: RigPose) => {
    now.pos.set(rest.pos);
    now.quat.set(rest.quat);
    for (const { boneIndex, kind, interpolant } of legSamplers.get(act)!) {
      const v = interpolant.evaluate(time);
      if (kind === "pos") {
        now.pos[boneIndex * 3] = v[0]!;
        now.pos[boneIndex * 3 + 1] = v[1]!;
        now.pos[boneIndex * 3 + 2] = v[2]!;
      } else {
        now.quat[boneIndex * 4] = v[0]!;
        now.quat[boneIndex * 4 + 1] = v[1]!;
        now.quat[boneIndex * 4 + 2] = v[2]!;
        now.quat[boneIndex * 4 + 3] = v[3]!;
      }
    }
    return now;
  };

  const scaleNow = () => `${person.scale.x} ${person.scale.y} ${person.scale.z}`;
  let builtFor = "";
  let reach = 1;
  let scale = 1;
  const clips = new Map<string, ReturnType<typeof analyse>>();
  const plans: (ReturnType<typeof footPlan> | undefined)[] = [];

  function analyse(name: string) {
    const act = acts.get(name)!;
    const n = Math.max(2, Math.round(act.duration * PLAN_HZ));
    const toes: [THREE.Vector3[], THREE.Vector3[]] = [[], []];
    const hips: THREE.Vector3[] = [];
    const out = legPoints();
    const root = new THREE.Vector3();
    let upright = true;
    for (let k = 0; k <= n; k++) {
      const time = Math.min((k / n) * act.duration, act.duration - 1e-4);
      const yaw = source.carried(name, time, root);
      sample(poseOf(name, time, now), root, yaw, out);
      upright &&= standing(out, root.y);
      toes[0].push(out[0].toe.clone());
      toes[1].push(out[1].toe.clone());
      hips.push(out[0].hip.clone().add(out[1].hip).multiplyScalar(0.5));
    }
    const dt = act.duration / n;
    const floor: [number, number] = [0, 0];
    const speeds = toes.map((track, side) => {
      floor[side] = Math.min(...track.map((p) => p.y));
      return track.map((p, k) => {
        const [a, b] = k ? [k - 1, k] : act.once ? [0, 1] : [n - 1, n];
        return {
          x: (track[b]!.x - track[a]!.x) / dt,
          z: (track[b]!.z - track[a]!.z) / dt,
          low: p.y - floor[side]! < LOW * scale,
        };
      });
    });
    const low = speeds.flat().filter((s) => s.low);
    let mx = act.once ? 0 : median(low.map((s) => s.x));
    let mz = act.once ? 0 : median(low.map((s) => s.z));
    if (Math.hypot(mx, mz) < TREADMILL * scale) mx = mz = 0;
    const still = speeds.map((track) =>
      track.map((s) => s.low && Math.hypot(s.x - mx, s.z - mz) < STILL_SPEED * scale),
    );
    const held = still.flat().filter(Boolean).length;
    const grounded =
      act.feet && Math.min(...floor) > -0.07 * reach && Math.min(...floor) < 0.2 * reach;
    const gait = grounded && Boolean(mx || mz) && held >= PLANTABLE * low.length;
    const stays =
      grounded &&
      toes.every((track) => {
        const cx = median(track.map((p) => p.x));
        const cz = median(track.map((p) => p.z));
        return track.every((p) => Math.hypot(p.x - cx, p.z - cz) < STAYS * scale);
      });
    const strikeOf = (side: number) => {
      const speed = Math.hypot(mx, mz);
      const ahead = toes[side]!.map(
        (p, k) => -((p.x - hips[k]!.x) * mx + (p.z - hips[k]!.z) * mz) / speed,
      );
      const reaching = ahead.indexOf(Math.max(...ahead.slice(0, n)));
      let k = reaching;
      while (
        k < reaching + TOUCHDOWN_WITHIN * n &&
        toes[side]![k % n]!.y - floor[side]! >= TOUCHDOWN * scale
      )
        k++;
      const at = toes[side]![k % n]!.y - floor[side]! < TOUCHDOWN * scale ? k % n : reaching;
      return { phase: at / n, ahead: ahead[at]! };
    };
    return {
      strikes: !act.once && (mx || mz) ? ([strikeOf(0), strikeOf(1)] as const) : null,
      upright,
      grounded,
      plants: (travels: boolean) => upright && (travels ? gait : stays),
      floor,
      still: (side: number, time: number) => {
        const track = still[side]!;
        const k = Math.round(time / dt);
        let votes = 0;
        for (let j = k - 2; j <= k + 2; j++)
          votes += track[act.once ? THREE.MathUtils.clamp(j, 0, n) : (j + n) % n] ? 1 : 0;
        return votes >= 3;
      },
    };
  }
  const clipOf = (name: string) => {
    let found = clips.get(name);
    if (!found) clips.set(name, (found = analyse(name)));
    return found;
  };

  const measure = () => {
    if (builtFor === scaleNow()) return;
    builtFor = scaleNow();
    clips.clear();
    plans.length = 0;
    const [leg] = sample(rest, new THREE.Vector3(), 0, legPoints());
    reach = leg.hip.distanceTo(leg.knee) + leg.knee.distanceTo(leg.ankle);
    scale = reach / ADULT_LEG;
  };

  const standing = ([l, r]: [LegPoints, LegPoints], ground: number) => {
    const x = (l.hip.x + r.hip.x) / 2 - l.ankle.x;
    const z = (l.hip.z + r.hip.z) / 2 - l.ankle.z;
    const ax = r.ankle.x - l.ankle.x;
    const az = r.ankle.z - l.ankle.z;
    const u = THREE.MathUtils.clamp((x * ax + z * az) / Math.max(ax * ax + az * az, 1e-8), 0, 1);
    return (
      Math.hypot(x - ax * u, z - az * u) < 0.35 * reach &&
      Math.min(l.hip.y, r.hip.y) - ground > (source.natural ? CROUCH : STRAIGHT) * reach &&
      Math.min(l.knee.y, r.knee.y) - ground > 0.22 * reach
    );
  };

  const footFrame = (): FootFrame => ({
    toe: new THREE.Vector3(),
    heel: new THREE.Vector3(),
    hip: new THREE.Vector3(),
    lift: 0,
    above: 0,
    sunk: 0,
    still: false,
  });
  const points = legPoints();

  const segmentPlan = (segment: number) => {
    let plan = plans[segment];
    if (plan) return plan;
    const from = segment ? source.cuts[segment - 1]! : source.start;
    const last = (source.cuts[segment] ?? Infinity) - 1e-6;
    const kept = Array.from({ length: KEPT }, () => ({
      i: -1,
      frame: {
        feet: [footFrame(), footFrame()],
        ground: 0,
        facing: 0,
        ok: false,
        terrain: false,
        travels: false,
        act: "",
        step: null,
        ramping: false,
        clears: false,
        plants: false,
      } as Frame,
    }));
    const root = new THREE.Vector3();
    const read = (i: number): Frame => {
      const slot = kept[i % KEPT]!;
      const { frame } = slot;
      if (slot.i === i) return frame;
      slot.i = i;
      const spec = source.spec(Math.min(from + i / PLAN_HZ, last), root);
      const clip = clipOf(spec.act);
      let pose = poseOf(spec.act, spec.time, now);
      for (const { act, time, legs } of spec.under) mixPose(pose, poseOf(act, time, spare), legs);
      const boundary = spec.into < spec.fade ? boundaryOf(spec.leg) : null;
      if (boundary)
        pose = blendRigPose(
          spec.mode,
          boundary.outgoing,
          boundary.targetAtSwitch,
          pose,
          spec.into,
          spec.fade,
          blended,
        );
      const out = sample(pose, root, spec.yaw, points);
      const standsOn = spec.under.map(({ act, legs }) => ({ floor: clipOf(act).floor, legs }));
      frame.feet.forEach((foot, side) => {
        const { toe, ankle, hip } = out[side]!;
        foot.toe.copy(toe);
        foot.heel.subVectors(ankle, toe);
        foot.hip.copy(hip);
        foot.lift = toe.y - root.y - clip.floor[side]!;
        const floor = standsOn.reduce(
          (low, { floor: next, legs }) => THREE.MathUtils.lerp(low, next[side]!, legs),
          clip.floor[side]!,
        );
        foot.above = toe.y - root.y - floor;
        foot.sunk = standsOn.length ? Math.max(0, -foot.above) : 0;
        foot.still = clip.still(side, spec.time);
      });
      frame.ground = root.y;
      frame.facing = spec.facing;
      frame.terrain = spec.terrain;
      frame.travels = spec.travels;
      frame.act = spec.act;
      frame.ramping = spec.ramping;
      frame.clears = spec.clears;
      const { step } = spec;
      frame.step = step && {
        lead: step.lead,
        land: step.land * PLAN_HZ,
        end: step.end === null ? null : step.end * PLAN_HZ,
        low: step.low,
      };
      frame.plants = clip.plants(spec.travels);
      frame.ok = spec.shown && spec.level && (step !== null || frame.plants) && standing(out, root.y);
      return frame;
    };
    plan = plans[segment] = footPlan(read, scale, reach, source.natural, groundAt);
    return plan;
  };

  const correct = [legCorrector(legs[0]), legCorrector(legs[1])];
  const toe = new THREE.Vector3();
  const left = new THREE.Vector3();
  const rightHip = new THREE.Vector3();
  const up = new THREE.Vector3();
  const turn = new THREE.Quaternion();
  const toParent = new THREE.Matrix4();
  const identity = new THREE.Matrix4();
  const before: FootState = { dx: 0, dy: 0, dz: 0, yaw: 0 };
  const after: FootState = { dx: 0, dy: 0, dz: 0, yaw: 0 };

  return {
    replan() {
      plans.length = 0;
    },
    strikes(act: string) {
      measure();
      return clipOf(act).strikes;
    },
    standing(act: string, time: number): Standing {
      measure();
      const out = sample(poseOf(act, time, now), new THREE.Vector3(), 0, legPoints());
      const hips = (out[0].hip.z + out[1].hip.z) / 2;
      const height = Math.min(out[0].hip.y, out[1].hip.y);
      return {
        ahead: [out[0].toe.z - hips, out[1].toe.z - hips],
        drop: Math.max(0, 1 - height / reach),
        plants: clipOf(act).grounded && out.every(({ toe }) => Math.abs(toe.z - hips) < LEANS * reach),
      };
    },
    apply(t: number) {
      measure();
      const segment = source.cuts.findLastIndex((cut) => cut <= t) + 1;
      const from = segment ? source.cuts[segment - 1]! : source.start;
      const x = Math.max(0, (t - from) * PLAN_HZ);
      const plan = segmentPlan(segment);
      const i = Math.floor(x);
      const f = x - i;
      const parent = person.parent?.matrixWorld ?? identity;
      toParent.copy(parent).invert();
      left
        .setFromMatrixPosition(legs[0].upper.matrixWorld)
        .sub(rightHip.setFromMatrixPosition(legs[1].upper.matrixWorld))
        .normalize();
      for (let side = 0; side < 2; side++) {
        const b = plan(i + 1, side, after);
        const a = plan(i, side, before);
        const mix = (from: number, to: number) => from + (to - from) * f;
        const dx = mix(a.dx, b.dx);
        const dy = mix(a.dy, b.dy);
        const dz = mix(a.dz, b.dz);
        const yaw = mix(a.yaw, b.yaw);
        if (!dx && !dy && !dz && !yaw) continue;
        toe.setFromMatrixPosition(legs[side]!.toe.matrixWorld).applyMatrix4(toParent);
        toe.set(toe.x + dx, toe.y + dy, toe.z + dz);
        turn.setFromAxisAngle(up.set(0, 1, 0).transformDirection(parent), yaw);
        correct[side]!(toe.applyMatrix4(parent), turn, left);
      }
    },
  };
}
