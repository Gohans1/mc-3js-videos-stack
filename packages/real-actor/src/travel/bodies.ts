import * as THREE from "three";

import { dressKudu } from "../kudu";
import { type Lion, poseLion } from "../lion";
import { turnBone } from "./joints";
import { type CanineActor, poseCanine, type QuadrupedClipMix, type QuadrupedRig } from "../quadruped";

export type Gait = "walk" | "trot" | "run" | "sneak";
export const GAITS: readonly Gait[] = ["walk", "trot", "run", "sneak"];

export const FIELDS = [
  "x", "y", "z", "yaw", "pitch", "roll",
  "walk", "trot", "run", "sneak", "phase", "warp", "stride",
  "idle", "graze", "grazeTau", "turn", "turnTau", "turnLeft", "start", "startTau", "startGait",
  "jump", "jumpTau", "arc", "air", "dip", "spine",
  "neckSide", "neckDown", "quiet", "perk", "earL", "earR", "tail", "tailUp", "blink",
] as const;
export type BodyState = Record<(typeof FIELDS)[number], number>;

export interface Leg {
  upper: string;
  lower: string;
  end: string;
  paw: string;
}

export interface GaitShape {
  stride: number;
  lead: number;
}

export interface TurnClip {
  name: string;
  seconds: number;
  yaw: number[];
}

export interface AnimalBody {
  rig: QuadrupedRig;
  kind: "deer" | "cat" | "dog";
  hip: number;
  legs: Leg[];
  stand: number[];
  home: THREE.Vector3[];
  hinges: THREE.Vector3[];
  neck: string[];
  pelvis: string;
  gaits: Partial<Record<Gait, GaitShape>>;
  trotFrom: number;
  runFrom: number;
  turns?: { left: TurnClip; right: TurnClip };
  starts?: Partial<Record<Gait, { name: string; seconds: number }>>;
  jumps?: { off: number; down: number };
  pose(s: BodyState): void;
}

const GAIT_CLIPS: Record<"deer" | "cat", Partial<Record<Gait, string>>> = {
  deer: { walk: "Walk", trot: "Trot", run: "Run", sneak: "Sneak" },
  cat: { walk: "Walk", run: "Run_Gallop", sneak: "Walk" },
};
const SAMPLES = 48;
const PLANTED = 0.035;

const DEER_LEGS: Leg[] = ["LF", "RF", "LB", "RB"].map((s) => {
  const n = { LF: ["015", "016", "017", "018"], RF: ["031", "032", "033", "034"], LB: ["03", "04", "05", "06"], RB: ["07", "08", "09", "010"] }[s]!;
  const stem = `Rig${s}Leg`;
  return { upper: `${stem}1_${n[0]}`, lower: `${stem}2_${n[1]}`, end: `${stem}3_${n[2]}`, paw: `${stem}Ankle_${n[3]}` };
});
const PAW_LEGS: Leg[] = [
  ["upperarm.L", "forearm.L", "hand.L"],
  ["upperarm.R", "forearm.R", "hand.R"],
  ["thigh.L", "shin.L", "foot.L"],
  ["thigh.R", "shin.R", "foot.R"],
].map(([upper, lower, end]) => ({ upper: upper!, lower: lower!, end: end!, paw: end! }));

const rooted = (_clip: string, bone: THREE.Object3D) => bone.name.startsWith("RigRoot");
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
const frac = (x: number) => x - Math.floor(x);

function atRest<T>(rig: QuadrupedRig, work: () => T): T {
  const { position, rotation } = rig.root;
  const keep = { at: position.clone(), turn: rotation.clone() };
  position.set(0, 0, 0);
  rotation.set(0, 0, 0);
  const out = work();
  position.copy(keep.at);
  rotation.copy(keep.turn);
  rig.play([]);
  return out;
}

function paws(rig: QuadrupedRig, legs: Leg[], mix: QuadrupedClipMix): THREE.Vector3[] {
  rig.play(mix, rooted);
  rig.root.updateMatrixWorld(true);
  return legs.map((l) => rig.world(l.paw));
}

function hinges(rig: QuadrupedRig, legs: Leg[], mixes: QuadrupedClipMix[]): THREE.Vector3[] {
  return atRest(rig, () => {
    const most = legs.map(() => new THREE.Vector3());
    for (const mix of mixes) {
      paws(rig, legs, mix);
      legs.forEach((l, k) => {
        const a = rig.world(l.upper);
        const b = rig.world(l.lower);
        const c = rig.world(l.end);
        const thigh = b.clone().sub(a);
        const shank = c.sub(b);
        const axis = thigh.clone().cross(shank).divideScalar(thigh.length() * shank.length() || 1);
        if (axis.lengthSq() > most[k]!.lengthSq()) most[k]!.copy(axis);
      });
    }
    return most.map((axis) => axis.normalize());
  });
}

function measureGait(rig: QuadrupedRig, legs: Leg[], hip: number, clip: string, seconds: number): GaitShape {
  return atRest(rig, () => {
    const rows = Array.from({ length: SAMPLES }, (_, i) => paws(rig, legs, [[clip, (i / SAMPLES) * seconds, 1]]));
    const speeds: number[] = [];
    let lead = 0;
    legs.forEach((_, k) => {
      const low = Math.min(...rows.map((r) => r[k]!.y));
      const down = rows.map((r) => r[k]!.y < low + PLANTED * hip);
      const own: number[] = [];
      for (let i = 0; i < SAMPLES; i++) {
        const j = (i + 1) % SAMPLES;
        if (k === 0 && !down[i] && down[j]) lead = j / SAMPLES;
        if (down[i] && down[j]) own.push(((rows[i]![k]!.z - rows[j]![k]!.z) * SAMPLES) / seconds);
      }
      if (own.length) speeds.push(median(own));
    });
    const travelled = rig.bones.has("RigRoot_01") ? rig.travel(clip, "RigRoot_01").metres : 0;
    const stride = travelled > 0.1 * hip ? travelled : Math.max(0, median(speeds)) * seconds;
    return { stride: stride > 0.1 * hip ? stride : hip, lead };
  });
}

function turnClip(rig: QuadrupedRig, name: string, seconds: number): TurnClip {
  return atRest(rig, () => {
    const heading = (i: number) => {
      rig.play([[name, (i / SAMPLES) * seconds * 0.999, 1]], rooted);
      rig.root.updateMatrixWorld(true);
      const spine = rig.world("RigChest_013").sub(rig.world("RigPelvis_02"));
      return Math.atan2(spine.x, spine.z);
    };
    const first = heading(0);
    const yaw = Array.from({ length: SAMPLES + 1 }, (_, i) => THREE.MathUtils.euclideanModulo(heading(i) - first + Math.PI, Math.PI * 2) - Math.PI);
    return { name, seconds, yaw };
  });
}

export function turnYaw(clip: TurnClip, tau: number): number {
  const f = THREE.MathUtils.clamp(tau / clip.seconds, 0, 1) * (clip.yaw.length - 1);
  const i = Math.min(clip.yaw.length - 2, Math.floor(f));
  return THREE.MathUtils.lerp(clip.yaw[i]!, clip.yaw[i + 1]!, f - i);
}

export function turnTau(clip: TurnClip, share: number): number {
  const full = clip.yaw.at(-1)!;
  let most = 0;
  for (let i = 1; i < clip.yaw.length; i++) {
    const next = Math.max(most, clip.yaw[i]! / full);
    if (next >= share) return ((i - 1 + (next > most ? (share - most) / (next - most) : 0)) / (clip.yaw.length - 1)) * clip.seconds;
    most = next;
  }
  return clip.seconds;
}

function jumpClip(rig: QuadrupedRig, stand: string, seconds: number) {
  return atRest(rig, () => {
    const rest = paws(rig, DEER_LEGS, [[stand, 0, 1]]).map((p) => p.y);
    const height = rig.world("RigPelvis_02").y;
    const steps = SAMPLES * 2;
    const rows = Array.from({ length: steps + 1 }, (_, i) => {
      const at = paws(rig, DEER_LEGS, [["JumpStand", (i / steps) * seconds * 0.999, 1]]);
      return { pelvis: rig.world("RigPelvis_02").y, low: Math.min(...at.map((p, k) => p.y - rest[k]!)) };
    });
    const apex = rows.reduce((best, r, i) => (r.pelvis > rows[best]!.pelvis ? i : best), 0);
    const touches = (r: { low: number }) => r.low < 0.03 * height;
    const lows = rows.map((r) => r.low);
    return {
      off: (rows.slice(0, apex).findLastIndex(touches) / steps) * seconds,
      down: ((apex + rows.slice(apex).findIndex(touches)) / steps) * seconds,
      low(tau: number) {
        const f = THREE.MathUtils.clamp(tau / seconds, 0, 1) * steps;
        const i = Math.min(steps - 1, Math.floor(f));
        return THREE.MathUtils.lerp(lows[i]!, lows[i + 1]!, f - i);
      },
    };
  });
}

function shares(s: BodyState) {
  let left = 1;
  const take = (w: number) => {
    const got = left * THREE.MathUtils.clamp(w, 0, 1);
    left -= got;
    return got;
  };
  const jump = take(s.jump);
  const turn = take(s.turn);
  const start = take(s.start);
  const total = s.walk + s.trot + s.run + s.sneak;
  const moving = take(total);
  const gait = (g: Gait) => (total > 0 ? (moving * s[g]) / total : 0);
  const graze = take(s.graze);
  return { jump, turn, start, gait, graze, stand: left };
}

type Draft = Omit<AnimalBody, "hip" | "stand" | "home" | "hinges"> & { rest: QuadrupedClipMix } & ThisType<AnimalBody>;

function deerBody(rig: QuadrupedRig, clips: Map<string, number>): Draft {
  const stand = ["Stand_Breathing_01", "Stand_Idle_02", "Take 001"].find((c) => clips.has(c))!;
  const starts: AnimalBody["starts"] = {};
  for (const [g, name] of [["walk", "Trans_Stand_to_WalkSlow"], ["trot", "Trans_Stand_to_Trot"], ["run", "Trans_Stand_to_Run"]] as const) {
    if (clips.has(name)) starts[g] = { name, seconds: clips.get(name)! };
  }
  const turns = clips.has("Trans_TurnL") && clips.has("Trans_TurnR") && rig.bones.has("RigChest_013")
    ? (() => {
        const a = turnClip(rig, "Trans_TurnL", clips.get("Trans_TurnL")!);
        const b = turnClip(rig, "Trans_TurnR", clips.get("Trans_TurnR")!);
        return a.yaw.at(-1)! > 0 ? { left: a, right: b } : { left: b, right: a };
      })()
    : undefined;
  const leap = clips.has("JumpStand") ? jumpClip(rig, stand, clips.get("JumpStand")!) : undefined;
  return {
    rig,
    kind: "deer",
    legs: DEER_LEGS,
    neck: ["RigNeck1_019", "RigNeck2_020", "RigNeck3_021", "RigHead_00"].filter((b) => rig.bones.has(b)),
    pelvis: "RigPelvis_02",
    gaits: {},
    trotFrom: 0.5,
    runFrom: 2.5,
    turns,
    starts,
    jumps: leap,
    rest: [[stand, 0, 1]],
    pose(s) {
      const w = shares(s);
      const mix: [string, number, number][] = [[stand, s.idle, w.stand]];
      if (clips.has("Stand_Eating_01")) mix.push(["Stand_Eating_01", s.grazeTau, w.graze]);
      else mix[0]![2] += w.graze;
      for (const g of GAITS) {
        const shape = this.gaits[g];
        const share = w.gait(g);
        if (shape && share > 0) mix.push([GAIT_CLIPS.deer[g]!, frac(s.phase + shape.lead) * clips.get(GAIT_CLIPS.deer[g]!)!, share]);
      }
      let yaw = s.yaw;
      if (turns && w.turn > 0) {
        const clip = s.turnLeft > 0.5 ? turns.left : turns.right;
        mix.push([clip.name, Math.min(s.turnTau, clip.seconds * 0.999), w.turn]);
        yaw -= turnYaw(clip, s.turnTau) * w.turn;
      }
      const starting = starts[GAITS[Math.round(s.startGait)]!];
      if (starting && w.start > 0) mix.push([starting.name, Math.min(s.startTau, starting.seconds * 0.999), w.start]);
      let y = s.y;
      if (leap && w.jump > 0) {
        mix.push(["JumpStand", Math.min(s.jumpTau, clips.get("JumpStand")! * 0.999), w.jump]);
        y -= leap.low(s.jumpTau) * w.jump;
      }
      rig.root.position.set(s.x, y, s.z);
      rig.root.rotation.set(s.pitch, yaw, s.roll, "YXZ");
      rig.play(mix.filter(([name]) => clips.has(name)), rooted);
      rig.root.updateMatrixWorld(true);
      bend(rig, ["RigSpine1_011", "RigSpine2_012", "RigChest_013"], "RigPelvis_02", s);
      dressKudu(rig, { earFlick: [s.earL, s.earR], tail: [s.tailUp, s.tail] });
      rig.root.updateMatrixWorld(true);
    },
  };
}

function bend(rig: QuadrupedRig, spine: string[], pelvis: string, s: BodyState): void {
  if (s.dip && rig.bones.has(pelvis)) rig.shift(pelvis, 0, -s.dip / Math.max(1e-6, rig.root.scale.y), 0);
  for (const bone of spine) turnBone(rig, bone, 0, s.spine / spine.length);
}

function catBody(rig: QuadrupedRig, clips: Map<string, number>): Draft {
  const run = clips.has("Run_Gallop") ? "Run_Gallop" : "Walk";
  return {
    rig,
    kind: "cat",
    legs: PAW_LEGS,
    neck: ["neck_01", "neck_02", "neck_03", "head"].filter((b) => rig.bones.has(b)),
    pelvis: "pelvis",
    gaits: {},
    trotFrom: 0.8,
    runFrom: 0.8,
    rest: [["Idle_Breathe", 0, 1]],
    pose(s) {
      const w = shares(s);
      const clipsNow: [string, number, number][] = [["Idle_Breathe", s.idle, w.stand + w.graze + w.turn + w.start]];
      for (const g of GAITS) {
        const shape = this.gaits[g];
        const share = w.gait(g);
        if (shape && share > 0) clipsNow.push([GAIT_CLIPS.cat[g]!, frac(s.phase + shape.lead) * clips.get(GAIT_CLIPS.cat[g]!)!, share]);
      }
      if (w.jump > 0) clipsNow.push([run, (0.15 + 0.5 * THREE.MathUtils.clamp(s.arc, 0, 1)) * clips.get(run)!, w.jump]);
      const crouch = s.sneak + s.dip / (0.35 * this.hip);
      const pose = {
        clips: clipsNow,
        at: [s.x, s.y, s.z] as const,
        yaw: s.yaw,
        pitch: s.pitch,
        crouch: crouch > 1e-4 ? ([0.22 * crouch, 0.18 * crouch] as const) : undefined,
        jaw: 0,
        lids: 0.2 + 0.8 * s.blink,
        ears: 0.15 + 0.5 * Math.max(s.earL, s.earR),
        tail: [s.tail, -0.3 + s.tailUp] as const,
      };
      if ("fury" in rig) poseLion(rig as Lion, pose);
      else {
        rig.root.position.set(s.x, s.y, s.z);
        rig.root.rotation.set(s.pitch, s.yaw, 0, "YXZ");
        rig.play(clipsNow);
      }
      rig.root.rotation.z = s.roll;
      rig.root.updateMatrixWorld(true);
      bend(rig, ["spine_01", "spine_02", "spine_03"], "pelvis", "fury" in rig ? { ...s, dip: 0 } : s);
      rig.root.updateMatrixWorld(true);
    },
  };
}

const DOG_GAITS = {
  walk: { lands: [0.25, 0.75, 0, 0.5], duty: 0.65, lift: 0.1 },
  trot: { lands: [0.5, 0, 0, 0.5], duty: 0.45, lift: 0.16 },
  run: { lands: [0.5, 0.62, 0, 0.12], duty: 0.3, lift: 0.22 },
  sneak: { lands: [0.25, 0.75, 0, 0.5], duty: 0.75, lift: 0.07 },
} as const;

function dogBody(rig: CanineActor): Draft {
  return {
    rig,
    kind: "dog",
    legs: PAW_LEGS,
    neck: ["neck_01", "neck_02", "head"].filter((b) => rig.bones.has(b)),
    pelvis: "pelvis",
    gaits: {},
    trotFrom: 0.5,
    runFrom: 2.5,
    rest: [],
    pose(s) {
      const size = rig.root.scale.y;
      const frame = new THREE.Matrix4().compose(
        new THREE.Vector3(s.x, s.y, s.z),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(s.pitch, s.yaw, 0, "YXZ")),
        rig.root.scale,
      );
      const total = s.walk + s.trot + s.run + s.sneak;
      const air = THREE.MathUtils.clamp(s.air, 0, 1);
      let sink = 0;
      const targets = PAW_LEGS.map((_, k) => {
        const local = this.home[k]!.clone();
        for (const g of GAITS) {
          if (s[g] <= 0) continue;
          const { lands, lift, ...gait } = DOG_GAITS[g];
          const duty = Math.min(gait.duty, (0.8 * this.hip) / Math.max(1e-6, s.stride));
          if (k === 0) sink += s[g] * (this.hip - Math.sqrt(this.hip ** 2 - (s.stride * duty * 0.5) ** 2));
          const u = frac(s.phase - lands[k]!);
          const swing = u < duty ? 0 : (u - duty) / (1 - duty);
          const z = u < duty ? 0.5 - u / duty : THREE.MathUtils.smoothstep(swing, 0, 1) - 0.5;
          local.z += s[g] * s.stride * duty * z;
          local.y += s[g] * lift * this.hip * Math.sin(Math.PI * swing) * Math.min(1, total * 2);
        }
        local.divide(rig.root.scale);
        return [local.applyMatrix4(frame), 1 - air] as const;
      });
      const gallop = s.run * Math.sin(frac(s.phase) * Math.PI * 2);
      poseCanine(rig, {
        at: [s.x, s.y, s.z],
        yaw: s.yaw,
        pitch: s.pitch + 0.06 * gallop,
        crouch: (s.dip + sink + 0.12 * this.hip * s.sneak) / Math.max(1e-6, rig.kind.size * size),
        leap: s.arc >= 0 ? air * Math.sin(Math.PI * THREE.MathUtils.clamp(s.arc, 0, 1)) : 0,
        arch: [s.spine, 0.22 * gallop],
        ears: 0.3 + 0.6 * Math.max(s.earL, s.earR),
        tail: [s.tail, -0.2 + s.tailUp],
        jaw: 0,
        breath: s.idle * 1.4,
        blink: s.blink,
        paws: { FL: targets[0]!, FR: targets[1]!, BL: targets[2]!, BR: targets[3]! },
      });
      rig.root.rotation.z = s.roll;
      rig.root.updateMatrixWorld(true);
    },
  };
}

const built = new WeakMap<QuadrupedRig, { scale: number; body: AnimalBody }>();

export function animalBody(rig: QuadrupedRig): AnimalBody {
  const scale = rig.root.scale.y;
  const known = built.get(rig);
  if (known && known.scale === scale) return known.body;
  const clips = new Map(rig.model.animations.map((c) => [c.name, c.duration]));
  const draft = DEER_LEGS.every((l) => rig.bones.has(l.paw))
    ? deerBody(rig, clips)
    : "kind" in rig && PAW_LEGS.every((l) => rig.bones.has(l.paw))
      ? dogBody(rig as CanineActor)
      : PAW_LEGS.every((l) => rig.bones.has(l.paw)) && clips.has("Walk") && clips.has("Idle_Breathe")
        ? catBody(rig, clips)
        : null;
  if (!draft) throw new Error(`travel does not know the legs of ${rig.root.name}: ${[...rig.bones.keys()].join(" ")}`);
  const { rest, ...body } = draft;
  const measured = atRest(rig, () => {
    const at = paws(rig, body.legs, rest);
    return { home: at, hip: rig.world(body.pelvis).y };
  });
  const walk = clips.get("Walk");
  const bent: QuadrupedClipMix[] = body.kind !== "dog" && walk ? Array.from({ length: 16 }, (_, i) => [["Walk", (i / 16) * walk, 1]]) : [rest];
  const full: AnimalBody = { ...body, hip: measured.hip, home: measured.home, hinges: hinges(rig, body.legs, bent), stand: measured.home.map((p) => p.y) };
  const names: Partial<Record<Gait, string>> = full.kind === "dog" ? {} : GAIT_CLIPS[full.kind];
  for (const g of GAITS) {
    const clip = names[g];
    if (full.kind === "dog") full.gaits[g] = { stride: 0, lead: 0 };
    else if (clip && clips.has(clip)) full.gaits[g] = measureGait(rig, full.legs, full.hip, clip, clips.get(clip)!);
  }
  built.set(rig, { scale, body: full });
  return full;
}
