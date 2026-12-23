import * as THREE from "three";

import { findLegs } from "./foot-leg";
import { bindPose } from "./natural-bind";

export const SQUARE_STANCE_CLIPS: ReadonlySet<string> = new Set([
  "Idle_Loop",
  "Idle_Talking_Loop",
  "Idle_FoldArms_Loop",
  "Idle_TalkingPhone_Loop",
  "Idle_Torch_Loop",
  "Idle_No_Loop",
  "Yes",
]);

const FPS = 30;
const FEET_PER_HIPS = 1.42;
const STAGGER = 0.012;
const KNEE_BEND = THREE.MathUtils.degToRad(8);
const BOB = 0.5;
const POLE_OUT = 0.12;
const UP = new THREE.Vector3(0, 1, 0);
const AT_EASE = "Idle_Loop";
const leanBack = (degrees: number) =>
  new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    -THREE.MathUtils.degToRad(degrees),
  );
const UPRIGHT = [
  ["Spine1", leanBack(5)],
  ["Spine2", leanBack(5)],
  ["Neck", leanBack(4)],
] as const;
const LEFT_UPPER_ARM = new THREE.Vector3(0.303, -0.95, 0.08).normalize();
const LEFT_FOREARM = new THREE.Vector3(0.079, -0.95, 0.29).normalize();

export function standSquarely(
  person: THREE.Object3D,
  clip: THREE.AnimationClip,
  personFromParent: THREE.Matrix4,
) {
  const legs = findLegs(person);
  const hips = person.getObjectByName("mixamorigHips");
  if (!legs || !hips) return;
  const bind = bindPose(person);
  const head = person.getObjectByName("mixamorigHead");

  const count = Math.max(2, Math.round(clip.duration * FPS) + 1);
  const times = Float32Array.from({ length: count }, (_, i) => (i / (count - 1)) * clip.duration);
  const sampled = (name: string, still: number[]) => {
    const track = clip.tracks.find((t) => t.name === name) as
      | (THREE.KeyframeTrack & { createInterpolant: () => THREE.Interpolant })
      | undefined;
    const interpolant = track?.createInterpolant();
    return Array.from(times, (t) => (interpolant ? [...interpolant.evaluate(t)] : still));
  };
  const turns = (bone: THREE.Object3D) =>
    sampled(`${bone.name}.quaternion`, bind.local(bone).quaternion.toArray()).map((v) =>
      new THREE.Quaternion().fromArray(v),
    );

  const scale = new THREE.Vector3();
  const parentTurn = new THREE.Quaternion();
  personFromParent.decompose(new THREE.Vector3(), parentTurn, scale);
  const size = scale.x;
  const hipsTurns = turns(hips).map((q) => q.premultiply(parentTurn));
  const hipsSpots = sampled(`${hips.name}.position`, hips.position.toArray()).map((v) =>
    new THREE.Vector3().fromArray(v).applyMatrix4(personFromParent),
  );

  const linked = new Map<THREE.Object3D, Link>();
  const link = (bone: THREE.Object3D) => {
    const known = linked.get(bone);
    if (known) return known;
    const made = {
      at: bind.local(bone).position.multiplyScalar(size),
      turns: turns(bone),
      parentBind: bind.turn(bone.parent!),
    };
    linked.set(bone, made);
    return made;
  };
  const fromHips = (bone: THREE.Object3D) => {
    const path: Link[] = [];
    for (let o = bone; o !== hips && o.parent; o = o.parent) path.unshift(link(o));
    return path;
  };
  const posed = (path: Link[], f: number, from: THREE.Quaternion) => {
    const at = new THREE.Vector3();
    const turn = from.clone();
    for (const step of path) {
      at.add(step.at.clone().applyQuaternion(turn));
      turn.multiply(step.turns[f]!);
    }
    return { at, turn };
  };
  const bound = (path: Link[]) =>
    path.reduce(
      (at, step) => at.add(step.at.clone().applyQuaternion(step.parentBind)),
      new THREE.Vector3(),
    );

  const sides = legs.map((leg, side) => {
    const [thigh, shin, foot, toe] = [leg.upper, leg.lower, leg.foot, leg.toe].map((bone) => ({
      bone,
      at: link(bone).at,
      turn: bind.turn(bone),
      local: bind.local(bone).quaternion,
    })) as [Joint, Joint, Joint, Joint];
    const [toHip, toAnkle, toToe] = [leg.upper, leg.foot, leg.toe].map(fromHips) as [
      Link[],
      Link[],
      Link[],
    ];
    return { thigh, shin, foot, toe, toHip, toAnkle, toToe, out: side ? -1 : 1 };
  });

  const [left, right] = [sides[0]!, sides[1]!];
  const hipLine = posed(left.toHip, 0, hipsTurns[0]!).at.sub(
    posed(right.toHip, 0, hipsTurns[0]!).at,
  );
  const unturn = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(hipLine.z, hipLine.x));
  const hipHalf = bound(left.toHip).distanceTo(bound(right.toHip)) / 2;
  const floor = Math.min(
    ...sides.flatMap((leg) =>
      hipsSpots.map((spot, f) => spot.y + posed(leg.toToe, f, hipsTurns[f]!).at.y),
    ),
  );

  const goals = sides.map((leg) => {
    const sole = -leg.toe.at.clone().applyQuaternion(leg.foot.turn).y;
    const reach = leg.shin.at.length() + leg.foot.at.length();
    return new THREE.Vector3(
      leg.out * hipHalf * FEET_PER_HIPS,
      floor + sole,
      bound(leg.toAnkle).z + leg.out * STAGGER * reach,
    );
  });

  const mean = hipsSpots
    .reduce((sum, p) => sum.add(p), new THREE.Vector3())
    .divideScalar(count);
  const top = Math.max(...hipsSpots.map((p) => p.y));
  const spots = hipsSpots.map(
    (p) => new THREE.Vector3(p.x - mean.x, top + (p.y - top) * BOB, p.z - mean.z),
  );
  const newHips = hipsTurns.map((q) => q.clone().premultiply(unturn));
  const lift = Math.min(
    ...sides.flatMap((leg, side) => {
      const a = leg.shin.at.length();
      const b = leg.foot.at.length();
      const most = Math.sqrt(a * a + b * b + 2 * a * b * Math.cos(KNEE_BEND));
      return spots.map((spot, f) => {
        const joint = posed(leg.toHip, f, newHips[f]!).at;
        const goal = goals[side]!;
        const flat = Math.hypot(goal.x - spot.x - joint.x, goal.z - spot.z - joint.z);
        return goal.y + Math.sqrt(Math.max(most * most - flat * flat, 0)) - joint.y - spot.y;
      });
    }),
  );
  for (const spot of spots) spot.y += lift;

  const written = new Map<string, number[]>();
  const write = (bone: THREE.Object3D, q: THREE.Quaternion) => {
    const name = `${bone.name}.quaternion`;
    if (!written.has(name)) written.set(name, []);
    q.toArray(written.get(name)!, written.get(name)!.length);
  };
  const swung = (from: Joint, child: Joint, to: THREE.Vector3) =>
    new THREE.Quaternion()
      .setFromUnitVectors(child.at.clone().applyQuaternion(from.turn).normalize(), to.normalize())
      .multiply(from.turn);
  const neck = head ? fromHips(head).slice(0, -1) : [];
  const headTurns = head && turns(head);
  const chestDrawn = Array.from(times, (_, f) => posed(neck, f, hipsTurns[f]!).turn);
  const eased: THREE.Object3D[] = [];
  const swingBone = (bone: THREE.Object3D, swing: THREE.Quaternion) => {
    const above = fromHips(bone).slice(0, -1);
    link(bone).turns.forEach((local, f) => {
      const parent = posed(above, f, newHips[f]!).turn;
      local.premultiply(parent.clone().invert().multiply(swing).multiply(parent));
    });
    eased.push(bone);
  };
  const aim = (bone: THREE.Object3D, tip: THREE.Object3D, target: THREE.Vector3) => {
    const [from, to] = [fromHips(bone), fromHips(tip)];
    const mean = times.reduce(
      (sum, _, f) =>
        sum.add(posed(to, f, newHips[f]!).at.sub(posed(from, f, newHips[f]!).at).normalize()),
      new THREE.Vector3(),
    );
    swingBone(bone, new THREE.Quaternion().setFromUnitVectors(mean.normalize(), target));
  };
  if (clip.name.split("+")[0] === AT_EASE) {
    const find = (name: string) => person.getObjectByName(`mixamorig${name}`);
    for (const [name, back] of UPRIGHT) {
      const bone = find(name);
      if (bone) swingBone(bone, back);
    }
    for (const [side, mirror] of [
      ["Left", 1],
      ["Right", -1],
    ] as const) {
      const [arm, fore, hand] = [find(`${side}Arm`), find(`${side}ForeArm`), find(`${side}Hand`)];
      if (!arm || !fore || !hand) continue;
      const mirrored = (v: THREE.Vector3) => v.clone().setX(v.x * mirror);
      aim(arm, fore, mirrored(LEFT_UPPER_ARM));
      aim(fore, hand, mirrored(LEFT_FOREARM));
    }
  }
  const fromPerson = personFromParent.clone().invert();
  const parentInverse = parentTurn.clone().invert();
  const places: number[] = [];

  for (let f = 0; f < count; f++) {
    const hipsTurn = newHips[f]!;
    const spot = spots[f]!;
    write(hips, hipsTurn.clone().premultiply(parentInverse));
    spot.clone().applyMatrix4(fromPerson).toArray(places, f * 3);
    if (head && headTurns) {
      const chest = posed(neck, f, hipsTurn).turn;
      write(head, chest.invert().multiply(chestDrawn[f]!).multiply(headTurns[f]!));
    }
    for (const bone of eased) write(bone, link(bone).turns[f]!);
    sides.forEach(({ thigh, shin, foot, toe, toHip, out }, side) => {
      const { at: hip, turn: pelvis } = posed(toHip.slice(0, -1), f, hipsTurn);
      hip.add(thigh.at.clone().applyQuaternion(pelvis)).add(spot);
      const goal = goals[side]!;
      const a = shin.at.length();
      const b = foot.at.length();
      const along = goal.clone().sub(hip);
      const d = Math.min(along.length(), (a + b) * 0.9999);
      along.normalize();
      const pole = new THREE.Vector3(out * POLE_OUT, 0, 1);
      pole.addScaledVector(along, -pole.dot(along)).normalize();
      const cos = THREE.MathUtils.clamp((a * a + d * d - b * b) / (2 * a * d), -1, 1);
      const knee = hip
        .clone()
        .addScaledVector(along, a * cos)
        .addScaledVector(pole, a * Math.sqrt(1 - cos * cos));
      const thighTurn = swung(thigh, shin, knee.clone().sub(hip));
      const shinTurn = swung(shin, foot, goal.clone().sub(knee));
      write(thigh.bone, pelvis.invert().multiply(thighTurn));
      write(shin.bone, thighTurn.clone().invert().multiply(shinTurn));
      write(foot.bone, shinTurn.clone().invert().multiply(foot.turn));
      write(toe.bone, toe.local);
    });
  }

  const tracks = [...written].map(
    ([name, values]) => new THREE.QuaternionKeyframeTrack(name, times, values),
  );
  const position = `${hips.name}.position`;
  clip.tracks = [
    ...clip.tracks.filter((t) => t.name !== position && !written.has(t.name)),
    ...tracks,
    new THREE.VectorKeyframeTrack(position, times, places),
  ];
}

interface Link {
  at: THREE.Vector3;
  turns: THREE.Quaternion[];
  parentBind: THREE.Quaternion;
}

interface Joint {
  bone: THREE.Object3D;
  at: THREE.Vector3;
  turn: THREE.Quaternion;
  local: THREE.Quaternion;
}
