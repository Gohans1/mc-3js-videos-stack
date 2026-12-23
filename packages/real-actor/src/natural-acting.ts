import { hash } from "film-kit/hash";
import * as THREE from "three";

import { postureAt, type Posture as Stance } from "./clip-facts";
import { getRealisticEyesHandle } from "./eyes";
import type { FaceWeights } from "./expressions";
import type { DrawSpec } from "./foot-plant";
import { bindPose } from "./natural-bind";
import { forgetFace, LIDS, performedFace, showFace } from "./natural-blink";
import { type Gaze, type LookAt, type LookKey, lookTrack, EYE_STYLE, restlessEyes } from "./natural-gaze";
import { type Family, type Mood, moodFromNames, type MoodKey, moodTrack } from "./natural-mood";
import { ensureFaceMorphs, getLazyMorphRecord } from "./person";

export interface Beat {
  t: number;
  face?: Mood;
  look?: LookAt;
}

export interface ActingAct {
  names: (string | undefined)[];
  asDrawn: boolean;
  drivesFace: boolean;
}

type Still = (act: string) => boolean;

interface Stage {
  person: THREE.Object3D;
  cues: (Beat & { act?: string })[];
  acts: Map<string, ActingAct>;
  pose: (act: string) => void;
  still: Still;
  seed: number;
  groundAt?: (x: number, z: number) => number;
}

const rad = THREE.MathUtils.degToRad;
const clamp = THREE.MathUtils.clamp;
const UP = new THREE.Vector3(0, 1, 0);
const AHEAD = new THREE.Vector3(0, 0, 1);
const LEFT = new THREE.Vector3(1, 0, 0);

const EYE_TURN = { side: rad(20), up: rad(10), down: rad(12) };
const EYE_REACH = { side: rad(22), up: rad(12), down: rad(18) };
const HEAD = { free: rad(10), share: 0.85, most: rad(65), pitch: 0.6, down: rad(30) };
const CHEST = { free: rad(55), share: 0.4, most: rad(20) };
const BEHIND = { from: rad(100), gone: rad(165) };
const TURNS_BODY = rad(50);
const ARRIVING_TURN = 0.55;
const LEAD_SECONDS = 0.45;
const SEEN = 0.2;

const EYE_KEYS = ["Left", "Right"].flatMap((side) =>
  ["In", "Out", "Up", "Down"].map((way) => `eyeLook${way}${side}`),
);
const WIDE = ["eyeWideLeft", "eyeWideRight"] as const;
const SQUINT = ["eyeSquintLeft", "eyeSquintRight"] as const;

const performers = new WeakMap<THREE.Object3D, (t: number, out: THREE.Vector3) => THREE.Vector3>();

const ss = (x: number, a: number, b: number) => THREE.MathUtils.smootherstep(x, a, b);
const share = (angle: number, { free, share: k, most }: typeof HEAD | typeof CHEST) =>
  Math.sign(angle) * Math.min(most, Math.max(0, Math.abs(angle) - free) * k);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

const isTarget = (look: LookAt | undefined): look is Exclude<LookAt, string> =>
  look !== undefined && typeof look !== "string";

export function createActing({ person, cues, acts, pose, still, seed, groundAt }: Stage) {
  const bone = (name: string) => person.getObjectByName(`mixamorig${name}`);
  const head = bone("Head");
  const neck = bone("Neck");
  const hips = bone("Hips")!;
  const spine = ["Spine1", "Spine2"].flatMap((name) => bone(name) ?? []);
  const shoulders = [bone("LeftShoulder"), bone("RightShoulder")];
  const arms = ["LeftArm", "RightArm"].flatMap((name) => bone(name) ?? []);
  const carried = shoulders.flatMap((s) => (s && s.parent === neck ? s : []));
  const bind = bindPose(person);
  const rest = new THREE.Quaternion();
  for (let o = head; o && o !== person; o = o.parent ?? undefined)
    rest.premultiply(bind.local(o).quaternion);
  const back = rest.clone().invert();

  const stances = new Map<string, { posture: Stance; eyes: number }>();
  const tall = person.getWorldScale(new THREE.Vector3()).y;
  const hipsAt = new THREE.Vector3();
  const headAt = new THREE.Vector3();
  const posed = (act: string) => {
    pose(act);
    person.updateMatrixWorld(true);
    return hips.getWorldPosition(hipsAt).y - person.getWorldPosition(headAt).y;
  };
  const measure = () => {
    const standing = posed("") || 1;
    for (const name of acts.keys()) {
      const low = posed(name) / standing;
      let height = 1.5;
      let upright: number | undefined;
      if (head) {
        height = person.worldToLocal(head.getWorldPosition(headAt)).y * person.scale.y;
        head.getWorldPosition(headAt).sub(hipsAt);
        upright = headAt.y / (headAt.length() || 1);
      }
      stances.set(name, { posture: postureAt(0.95 * low, upright), eyes: height + 0.07 * tall });
    }
    posed("");
  };
  const eyesOf = (act: string) => stances.get(act)!.eyes;

  const middles = new WeakMap<THREE.Object3D, THREE.Vector3>();
  const middleOf = (object: THREE.Object3D) => {
    let at = middles.get(object);
    if (!at) {
      object.updateWorldMatrix(true, true);
      const box = new THREE.Box3().setFromObject(object);
      at = box.isEmpty() ? new THREE.Vector3() : object.worldToLocal(box.getCenter(new THREE.Vector3()));
      middles.set(object, at);
    }
    return at;
  };
  const parentPoint = new THREE.Vector3();
  const resolve = (look: Exclude<LookAt, string>, t: number, eyes: number, out: THREE.Vector3) => {
    const spot = typeof look === "function" ? look(t) : look;
    if (spot instanceof THREE.Object3D) {
      const performed = performers.get(spot);
      if (performed) return performed(t, out);
      const theirs = spot.getObjectByName("mixamorigHead");
      const seen = theirs ?? spot;
      seen.updateWorldMatrix(true, false);
      return theirs ? out.setFromMatrixPosition(seen.matrixWorld) : seen.localToWorld(out.copy(middleOf(spot)));
    }
    if (spot instanceof THREE.Vector3) out.copy(spot);
    else if (spot.length === 3) out.set(spot[0], spot[1], spot[2]);
    else out.set(spot[0], (groundAt?.(spot[0], spot[1]) ?? 0) + eyes, spot[1]);
    return person.parent ? out.applyMatrix4(person.parent.matrixWorld) : out;
  };

  const moves = cues.filter((c): c is Beat & { act: string } => c.act !== undefined);
  const lookKeys: LookKey[] = cues.flatMap((c) => (c.look === undefined ? [] : { t: c.t, look: c.look }));
  if (lookKeys[0] && lookKeys[0].t > moves[0]!.t) lookKeys.unshift({ t: moves[0]!.t, look: "ahead" });
  const lookAt = (t: number) => lookKeys.findLast((k) => k.t <= t)?.look;

  const bodyYaw = (cue: Beat & { act: string }, from: THREE.Vector3, yaw: number, arriving: boolean) => {
    const look = lookAt(cue.t);
    const act = acts.get(cue.act)!;
    const still = { yaw, turning: 0 };
    if (!isTarget(look) || act.asDrawn || stances.get(cue.act)!.posture !== "stand") return still;
    resolve(look, cue.t + 0.3, eyesOf(cue.act), parentPoint);
    if (person.parent) person.parent.worldToLocal(parentPoint);
    const x = parentPoint.x - from.x;
    const z = parentPoint.z - from.z;
    const toward = Math.atan2(x, z);
    const off = wrap(toward - yaw);
    if (Math.hypot(x, z) < 0.3 || Math.abs(off) < TURNS_BODY) return still;
    const to = toward - Math.sign(off) * rad(15);
    const turning = 0.45 + (1.35 * Math.abs(wrap(to - yaw))) / Math.PI;
    return { yaw: to, turning: arriving ? Math.min(ARRIVING_TURN, turning) : turning };
  };

  const moodKeys: MoodKey[] = [];
  let specAt: (t: number, here: THREE.Vector3) => DrawSpec;
  let cuts: readonly number[] = [];
  let looks: ReturnType<typeof lookTrack>;
  let mood: ReturnType<typeof moodTrack> | null = null;

  const here = new THREE.Vector3();
  const eyeAt = (t: number, out: THREE.Vector3) => {
    const spec = specAt(t, here);
    out.copy(here);
    out.y += eyesOf(spec.act);
    out.x += 0.08 * tall * Math.sin(spec.yaw);
    out.z += 0.08 * tall * Math.cos(spec.yaw);
    return person.parent ? out.applyMatrix4(person.parent.matrixWorld) : out;
  };

  const eye = new THREE.Vector3();
  const target = new THREE.Vector3();
  const frame = new THREE.Quaternion();
  const seeing = (look: Exclude<LookAt, string>, t: number): Gaze => {
    const spec = specAt(t, here);
    resolve(look, t, eyesOf(spec.act), target);
    eyeAt(t, eye);
    target.sub(eye);
    if (person.parent) target.applyQuaternion(person.parent.getWorldQuaternion(frame).invert());
    target.applyAxisAngle(UP, -spec.yaw);
    const flat = Math.hypot(target.x, target.z);
    const distance = target.length();
    const yaw = Math.atan2(target.x, target.z);
    const front = 1 - ss(Math.abs(yaw), BEHIND.from, BEHIND.gone);
    const clear = ss(distance, 0.15, 0.45);
    return {
      yaw: yaw * ss(flat, 0.1, 0.35),
      pitch: clamp(Math.atan2(target.y, flat), -rad(50), rad(50)) * clear,
      weight: front * clear,
    };
  };

  let morphs = false;
  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const shapes = o.morphTargetDictionary ?? getLazyMorphRecord(o.geometry)?.dictionary;
    if (shapes && "eyeBlinkLeft" in shapes) morphs = true;
  });
  const family: Family = bone("LeftEye") ? "rocketbox" : "makehuman";
  const headBow = family === "makehuman" ? 0.5 : 1;
  const salt = 1 + Math.floor(seed * 1e5);
  const resting: FaceWeights = {};
  for (const [name, least, spread] of [
    ["eyeSquint", 0.04, 0.07],
    ["mouthSmile", 0.01, 0.07],
    ["mouthPress", 0, 0.06],
  ] as const) {
    const value = least + spread * hash(name.length, salt);
    resting[`${name}Left`] = value;
    resting[`${name}Right`] = value * (0.9 + 0.2 * hash(name.length, salt + 1));
  }

  const restless = restlessEyes(seed, (t) => EYE_STYLE[mood?.feelingAt(t) ?? "calm"]);

  type Slot = { weights: number[]; index: number; name: string };
  let slots: Slot[] | null = null;
  let written: string[] = [];
  const findSlots = () => {
    const found: Slot[] = [];
    person.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || !o.morphTargetInfluences) return;
      for (const name of written) {
        const index = o.morphTargetDictionary?.[name];
        if (index !== undefined) found.push({ weights: o.morphTargetInfluences, index, name });
      }
    });
    return found.length ? found : null;
  };

  const start = (path: typeof specAt, hard: readonly number[]) => {
    specAt = path;
    cuts = hard;
    performers.set(person, eyeAt);
    for (const { look } of lookKeys) if (look instanceof THREE.Object3D) middleOf(look);
    looks = lookTrack(lookKeys, seed, seeing);
    const first = moves[0]!.t;
    let asked: Mood | undefined;
    for (const cue of cues) {
      const act = cue.act === undefined ? undefined : acts.get(cue.act)!;
      const next = cue.face ?? (act && !act.asDrawn ? moodFromNames(...act.names) : undefined);
      if (next === undefined || JSON.stringify(next) === JSON.stringify(asked)) continue;
      asked = next;
      const seen =
        cue.t > first && cue.look !== undefined && cue.look !== "ahead" ? looks.lands(cue.t) + SEEN : 0;
      if (!moodKeys.length && cue.t > first) moodKeys.push({ t: first, mood: "neutral", posture: false });
      moodKeys.push({ t: cue.t + seen, mood: next, posture: cue.face !== undefined });
    }
    const alive = [...acts.keys()].some((name) => !still(name));
    if (!morphs || !(alive || moodKeys.length || lookKeys.length)) return;
    moodKeys.sort((a, b) => a.t - b.t);
    mood = moodTrack(moodKeys, seed, family);
    written = [...new Set([...mood.names, ...Object.keys(resting), ...EYE_KEYS, ...LIDS, ...WIDE, ...SQUINT])];
    ensureFaceMorphs(person);
  };

  const self = new THREE.Quaternion();
  const q = new THREE.Quaternion();
  const world = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const spin = (part: THREE.Object3D, about: THREE.Vector3, angle: number) => {
    if (!angle) return;
    q.setFromAxisAngle(axis.copy(about).applyQuaternion(self), angle);
    part.getWorldQuaternion(world).premultiply(q);
    part.parent!.getWorldQuaternion(q).invert();
    part.quaternion.copy(q.multiply(world));
    part.updateWorldMatrix(false, true);
  };
  const faced = new THREE.Vector3();
  const headFacing = () => {
    head!.getWorldQuaternion(world).premultiply(q.copy(self).invert()).multiply(back);
    faced.copy(AHEAD).applyQuaternion(world);
    return { yaw: Math.atan2(faced.x, faced.z), pitch: Math.asin(clamp(faced.y, -1, 1)) };
  };
  const armsWere = arms.map(() => new THREE.Quaternion());
  const keptAt = carried.map(() => new THREE.Matrix4());
  const local = new THREE.Matrix4();
  const spare = new THREE.Vector3();
  const posture = [0, 0, 0];

  const turnHead = (yaw: number, down: number) => {
    carried.forEach((s, i) => keptAt[i]!.copy(s.matrixWorld));
    const parts = neck ? ([[neck, 0.4], [head!, 0.6]] as const) : ([[head!, 1]] as const);
    for (const [part, k] of parts) {
      spin(part, LEFT, down * k);
      spin(part, UP, yaw * k);
    }
    carried.forEach((s, i) => {
      local.copy(neck!.matrixWorld).invert().multiply(keptAt[i]!).decompose(s.position, s.quaternion, spare);
      s.updateWorldMatrix(false, true);
    });
  };

  const face: FaceWeights = {};
  const apply = (t: number, spec: DrawSpec) => {
    const act = acts.get(spec.act)!;
    const stance = stances.get(spec.act)!.posture;
    const standing = stance === "stand";
    const headOn = looks.head(t);
    const eyesOn = looks.eyes(t);
    mood?.postureAt(t, posture);
    const bend = stance === "lying" || !mood ? 0 : 1;
    const spineBend = standing ? rad(posture[0]!) * bend : 0;
    const shrug = standing ? rad(posture[2]!) * bend : 0;
    const down = rad(posture[1]!) * bend * headBow;
    const weight = head ? headOn.weight : 0;

    let looking = { yaw: 0, pitch: 0 };
    if (head && (weight > 0 || spineBend || shrug || down)) {
      person.updateMatrixWorld(true);
      person.getWorldQuaternion(self);
      if (spineBend || shrug) {
        arms.forEach((arm, i) => arm.getWorldQuaternion(armsWere[i]!));
        for (const part of spine) spin(part, LEFT, spineBend / spine.length);
        shoulders.forEach((s, i) => s && spin(s, AHEAD, i ? -shrug : shrug));
        arms.forEach((arm, i) => {
          arm.parent!.getWorldQuaternion(q).invert();
          arm.quaternion.copy(q.multiply(armsWere[i]!));
          arm.updateWorldMatrix(false, true);
        });
      }
      if (standing && weight > 0) {
        const chest = share(headOn.yaw, CHEST) * weight;
        for (const part of spine) spin(part, UP, chest / spine.length);
      }
      const from = weight > 0 ? headFacing() : looking;
      const yaw = weight * (share(headOn.yaw, HEAD) - 0.8 * from.yaw);
      const pitch = weight * (clamp(headOn.pitch * HEAD.pitch, -HEAD.down, HEAD.down) - 0.8 * from.pitch);
      turnHead(yaw, down - pitch);
      if (weight > 0) looking = headFacing();
    }

    if (!mood) return;
    const style = EYE_STYLE[mood.feelingAt(t)];
    const free = !act.asDrawn && !still(spec.act);
    const roam = free ? restless(t) : [0, 0];
    let lead = 0;
    if (free) {
      const until = cuts.find((cut) => cut > t) ?? Infinity;
      const soon = specAt(Math.min(t + LEAD_SECONDS, until - 1e-4), here).facing;
      lead = clamp(wrap(soon - spec.facing), -rad(35), rad(35));
    }
    const lowered = rad(style.down + (spec.travels ? 4 : 0));
    const w = eyesOn.weight;
    const aside = (roam[0]! + lead) * (1 - w) + (eyesOn.yaw + 0.4 * roam[0]! - looking.yaw) * w;
    const raised = (roam[1]! - (free ? lowered : 0)) * (1 - w) + (eyesOn.pitch + 0.4 * roam[1]! - looking.pitch) * w;
    const yaw = clamp(aside, -EYE_REACH.side, EYE_REACH.side);
    const pitch = clamp(raised, -EYE_REACH.down, EYE_REACH.up);

    if (act.drivesFace) return;
    for (const name of written) face[name] = free ? (resting[name] ?? 0) : 0;
    mood.apply(t, face);
    const side = Math.abs(yaw) / EYE_TURN.side;
    if (yaw > 0) face.eyeLookOutLeft = face.eyeLookInRight = side;
    else face.eyeLookInLeft = face.eyeLookOutRight = side;
    if (pitch > 0) face.eyeLookUpLeft = face.eyeLookUpRight = pitch / EYE_TURN.up;
    else face.eyeLookDownLeft = face.eyeLookDownRight = -pitch / EYE_TURN.down;

    const blinked = performedFace(person);
    const gazed = looks.blink(t);
    LIDS.forEach((lid, i) => {
      const shut = Math.min(1, Math.max(blinked?.[lid] ?? 0, gazed, face[lid] ?? 0));
      face[lid] = shut;
      face[WIDE[i]!]! *= 1 - shut;
      face[SQUINT[i]!]! *= 1 - 0.6 * shut;
    });

    slots ??= findSlots();
    if (!slots) return;
    for (const slot of slots) slot.weights[slot.index] = face[slot.name] ?? 0;
    showFace(person, face);
    getRealisticEyesHandle(person)?.setBlinkOcclusion(face.eyeBlinkLeft!, face.eyeBlinkRight!);
  };

  return {
    bones: [...spine, neck, head, ...shoulders, ...arms].flatMap((b) => b ?? []),
    measure,
    bodyYaw,
    start,
    apply,
    gaze: (t: number) => looks.eyes(t),
    dispose() {
      performers.delete(person);
      forgetFace(person);
    },
  };
}
