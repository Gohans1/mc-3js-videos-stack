import { config, done, log } from "live-studio/lab";
import * as THREE from "three";

import { DEG, FPS, loadBody, loadClip, SIDES, type Body, type Side } from "./stage";
import { posturesOf, timelineOf, wrap, type Hand, type Moment, type Posture } from "./timeline";

const ON_FLOOR = 0.06;
const JOINTS: [bone: string, parent: string][] = [
  ["Spine2", "Hips"],
  ["Head", "Spine2"],
  ...SIDES.flatMap((side): [string, string][] => [
    [`${side}Arm`, "Spine2"],
    [`${side}ForeArm`, `${side}Arm`],
    [`${side}UpLeg`, "Hips"],
    [`${side}Leg`, `${side}UpLeg`],
  ]),
];

const { lab = {} } = (await config()) as { lab?: Record<string, string> };
const lib = lab.lib ?? "mixamo";
if (!lab.clips) throw new Error("name the clips: --lab lib=ual1 --lab clips=Walk_Loop,Idle_Loop");
const body = await loadBody(lab.who);

const angleOf = (cos: number) => Math.acos(THREE.MathUtils.clamp(cos, -1, 1)) * DEG;
const tilt = (bone: string) => angleOf(new THREE.Vector3(0, 1, 0).applyQuaternion(body.turn(bone)).y);

function postureNow({ at, low, standing }: Body, forward: THREE.Vector3, base: number): Posture {
  const root = at("Hips");
  const hips = root.y - base;
  const leg = (side: Side) => {
    const hip = at(`${side}UpLeg`);
    const knee = at(`${side}Leg`);
    const ankle = at(`${side}Foot`);
    const thigh = knee.clone().sub(hip);
    return {
      ankle,
      knee: knee.y - base,
      level: Math.asin(Math.min(1, Math.abs(thigh.y) / thigh.length())) * DEG < 35,
      fold: thigh.angleTo(ankle.clone().sub(knee)) * DEG,
    };
  };
  const [left, right] = [leg("Left"), leg("Right")];
  const lean = tilt("Spine2");
  const level = left.level && right.level;
  const kneeDown = Math.min(left.knee, right.knee) < 0.2;
  const handsDown = Math.min(low("LeftHand"), low("RightHand")) - base < ON_FLOOR;
  if (lean > 55 && kneeDown && handsDown && hips > 0.3) return "allFours";
  if (lean > 55 && at("Head").y - root.y < 0.3 && (hips < 0.45 || level)) return "lie";
  if (hips < 0.4 * standing && low("trunk") - base < 0.1) return "sitFloor";
  if (kneeDown) return "kneel";
  const fold = Math.min(left.fold, right.fold);
  if (hips > 0.92 * standing || (hips > 0.85 * standing && fold < 35)) return "stand";
  const feetAhead = left.ankle.add(right.ankle).multiplyScalar(0.5).sub(root).dot(forward);
  if (level && Math.max(left.fold, right.fold) < 115 && feetAhead > 0.2) return "sitSeat";
  return "crouch";
}

function forwardNow(): THREE.Vector3 {
  const hips = body.turn("Hips");
  const front = new THREE.Vector3(0, 0, 1).applyQuaternion(hips).setY(0);
  const across = new THREE.Vector3(1, 0, 0)
    .applyQuaternion(hips)
    .setY(0)
    .cross(new THREE.Vector3(0, 1, 0));
  return (front.lengthSq() > across.lengthSq() ? front : across).normalize();
}

function momentNow(origin: THREE.Vector3, energy: number): Moment {
  const forward = forwardNow();
  const base = body.low("all");
  const gaze = new THREE.Vector3(0, 0, 1).applyQuaternion(body.turn("Head"));
  const pitch = Math.asin(THREE.MathUtils.clamp(gaze.y, -1, 1)) * DEG;
  gaze.setY(0).normalize();
  const hand = (side: Side): Hand => {
    const at = body.palm(side);
    return { at, onFloor: body.low(`${side}Hand`) - base < ON_FLOOR, atHead: body.toHead(at) < 0.1 };
  };
  const neck = body.at("Head").y;
  return {
    posture: postureNow(body, forward, base),
    root: body.at("Hips").sub(origin),
    forward,
    yaw: Math.atan2(forward.x, forward.z) * DEG,
    pitch,
    gazeYaw:
      Math.abs(pitch) > 60
        ? 0
        : Math.atan2(forward.clone().cross(gaze).y, forward.dot(gaze)) * DEG,
    chest: body.at("Spine2"),
    neck,
    crown: neck + body.crown,
    base,
    hands: [hand("Right"), hand("Left")],
    energy,
  };
}

const jointsNow = () =>
  JOINTS.map(([bone, parent]) => body.quat(parent).invert().multiply(body.quat(bone)));
const degreesApart = (a: THREE.Quaternion[], b: THREE.Quaternion[]) =>
  a.map((q, i) => q.angleTo(b[i]!) * DEG);
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);
const round = (x: number, digits = 2) => +x.toFixed(digits);

async function measure(ref: string) {
  const clip = await loadClip(body, ref);
  try {
    clip.show(0);
    const origin = body.at("Hips").setY(0);
    const first = jointsNow();
    let before = first;
    const looks: number[] = [];
    const tilts: number[] = [];
    const lifted: boolean[] = [];
    const grounded: boolean[] = [];
    const moments = Array.from({ length: clip.frames }, (_, i) => {
      clip.show(i);
      const joints = jointsNow();
      const energy = i ? mean(degreesApart(joints, before)) * FPS : 0;
      before = joints;
      const neck = body.turn("Spine2").invert().multiply(body.turn("Head"));
      looks.push(wrap(2 * Math.atan2(neck.y, neck.w) * DEG));
      tilts.push(tilt("Spine2"));
      grounded.push(Math.min(body.low("LeftHand"), body.low("RightHand")) < ON_FLOOR);
      const moment = momentNow(origin, energy);
      lifted.push(moment.base > 0.1);
      return moment;
    });
    moments[0]!.energy = moments[1]?.energy ?? 0;
    const start = moments[0]!;
    const last = moments.at(-1)!;
    const seconds = (test: (m: Moment, i: number) => boolean) =>
      round(moments.filter(test).length / FPS);
    const heights = moments.map((m) => m.root.y / body.standing);
    let turn = 0;
    for (let i = 1; i < moments.length; i++) turn += wrap(moments[i]!.yaw - moments[i - 1]!.yaw);
    const across = new THREE.Vector3(0, 1, 0).cross(start.forward);
    return {
      ref,
      dur: round(clip.duration),
      ...posturesOf(moments),
      travel: [round(last.root.dot(across)), round(last.root.dot(start.forward))],
      reach: round(Math.max(...moments.map((m) => Math.hypot(m.root.x, m.root.z)))),
      turn: round(turn, 0),
      loop: [
        round(Math.max(...degreesApart(before, first)), 0),
        round(last.root.distanceTo(start.root) * 100, 0),
      ],
      energy: round(mean(moments.slice(1).map((m) => m.energy)), 0),
      look: round(Math.max(...looks) - Math.min(...looks), 0),
      hips: [round(Math.min(...heights)), round(mean(heights))],
      head: seconds((m) => m.hands.some((h) => h.atHead)),
      up: seconds((m) => m.hands.some((h) => h.at.y > m.crown)),
      ground: seconds((_, i) => grounded[i]!),
      air: seconds((_, i) => lifted[i]!),
      bend: seconds(
        (m, i) => (m.posture === "stand" || m.posture === "crouch") && tilts[i]! > 50,
      ),
      tl: timelineOf(moments),
    };
  } finally {
    clip.leave();
  }
}

for (const name of lab.clips.split(",")) {
  const ref = `${lib}/${name}`;
  const row = await measure(ref).catch((e: unknown) => ({
    ref,
    error: e instanceof Error ? e.message : String(e),
  }));
  await log(`ROW ${JSON.stringify(row)}`);
}
await done();
