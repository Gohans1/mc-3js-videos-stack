import { hash } from "film-kit/hash";
import * as THREE from "three";

import { getRealisticEyesHandle } from "./eyes";
import type { FaceWeights } from "./expressions";
import type { DrawSpec } from "./foot-plant";
import { bindPose } from "./natural-bind";
import { forgetFace, LIDS, performedFace, showFace } from "./natural-blink";
import { type Gaze, type LookAt, type LookKey, lookTrack, EYE_STYLE, restlessEyes } from "./natural-gaze";
import { actingBodies, type Body } from "./natural-body";
import { type Family, type Mood, moodFromNames, type MoodKey, moodTrack } from "./natural-mood";
import { shapeMakeHumanFace } from "./natural-shapes";
import { wrap } from "./natural-turn";
import { ensureFaceMorphs, getLazyMorphRecord } from "./person";

export interface Beat {
  t: number;
  face?: Mood;
  look?: LookAt;
}

export interface Turning {
  left: number;
  cue: number;
  looked: boolean;
}

export interface ActingAct {
  names: (string | undefined)[];
  asDrawn: boolean;
  driven: Set<string> | null | undefined;
  duration: number;
}

type Still = (act: string) => boolean;

interface Stage {
  person: THREE.Object3D;
  cues: (Beat & { act?: string })[];
  acts: Map<string, ActingAct>;
  pose: (act: string, time: number) => void;
  still: Still;
  seed: number;
  quiet?: boolean;
  groundAt?: (x: number, z: number) => number;
}

const rad = THREE.MathUtils.degToRad;
const clamp = THREE.MathUtils.clamp;
const UP = new THREE.Vector3(0, 1, 0);
const AHEAD = new THREE.Vector3(0, 0, 1);
const LEFT = new THREE.Vector3(1, 0, 0);

const EYE_TURN: Record<Family, { side: number; up: number; down: number }> = {
  rocketbox: { side: rad(19), up: rad(8), down: rad(9) },
  makehuman: { side: rad(30), up: rad(15), down: rad(24) },
};
const EYE_REACH = { side: rad(22), up: rad(12), down: rad(18) };
const HEAD = { free: rad(10), share: 0.85, most: rad(65), pitch: 0.6, down: rad(30) };
const CHEST = { free: rad(55), share: 0.4, most: rad(20) };
const BEHIND = { from: rad(100), gone: rad(165) };
const INTENDED = { sure: rad(40), not: rad(60) };
const ABOVE = { from: rad(30), gone: rad(70) };
const TURNS_BODY = rad(50);
const LEAD_SECONDS = 0.45;
const TURN_FELT = 0.6;
const JUST_BEFORE = 1e-3;
const MOVED = rad(20);
const SEEN = 0.2;

const EYE_KEYS = ["Left", "Right"].flatMap((side) =>
  ["In", "Out", "Up", "Down"].map((way) => `eyeLook${way}${side}`),
);
const WIDE = ["eyeWideLeft", "eyeWideRight"] as const;
const SQUINT = ["eyeSquintLeft", "eyeSquintRight"] as const;

const performers = new WeakMap<THREE.Object3D, (t: number, out: THREE.Vector3) => THREE.Vector3>();

interface Asked {
  cue: number;
  mood: Mood;
  posture: boolean;
  seen: boolean;
}

const ss = (x: number, a: number, b: number) => THREE.MathUtils.smootherstep(x, a, b);
const share = (angle: number, { free, share: k, most }: typeof HEAD | typeof CHEST) =>
  Math.sign(angle) * Math.min(most, Math.max(0, Math.abs(angle) - free) * k);
const isTarget = (look: LookAt | undefined): look is Exclude<LookAt, string> =>
  look !== undefined && typeof look !== "string";

export function createActing({ person, cues, acts, pose, still, seed, quiet, groundAt }: Stage) {
  const bone = (name: string) => person.getObjectByName(`mixamorig${name}`);
  const head = bone("Head");
  const neck = bone("Neck");
  const spine = ["Spine1", "Spine2"].flatMap((name) => bone(name) ?? []);
  const shoulders = [bone("LeftShoulder"), bone("RightShoulder")];
  const arms = ["LeftArm", "RightArm"].flatMap((name) => bone(name) ?? []);
  const carried = shoulders.flatMap((s) => (s && s.parent === neck ? s : []));
  const bind = bindPose(person);
  const rest = new THREE.Quaternion();
  for (let o = head; o && o !== person; o = o.parent ?? undefined)
    rest.premultiply(bind.local(o).quaternion);
  const back = rest.clone().invert();

  const bodies = actingBodies({ person, pose });
  const tall = person.getWorldScale(new THREE.Vector3()).y;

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

  const turnedTo: (() => number)[] = [];
  const bodyYaw = (
    cue: Beat & { act: string },
    from: THREE.Vector3,
    yaw: number,
    walkingAt: (t: number) => boolean,
  ) => {
    const key = lookKeys.findLast((k) => k.t <= cue.t);
    if (!key || !isTarget(key.look) || acts.get(cue.act)!.asDrawn) return null;
    if (!bodies.standsThroughout(cue.act) || (key.t < cue.t && walkingAt(key.t))) return null;
    const { look } = key;
    const seen = () => {
      resolve(look, cue.t + 0.3, bodies.sample(cue.act, 0).eyes, parentPoint);
      if (person.parent) person.parent.worldToLocal(parentPoint);
      const x = parentPoint.x - from.x;
      const z = parentPoint.z - from.z;
      return { toward: Math.atan2(x, z), far: Math.hypot(x, z) };
    };
    const { toward, far } = seen();
    const off = wrap(toward - yaw);
    if (far < 0.3 || Math.abs(off) < TURNS_BODY) return null;
    turnedTo.push(() => Math.abs(wrap(seen().toward - toward)));
    return toward - Math.sign(off) * rad(15);
  };
  const looksAnew = (t: number) => lookKeys.some((k) => k.t === t);

  let specAt: (t: number, here: THREE.Vector3) => DrawSpec;
  let turning: (t: number) => Turning | null;
  let cuts: readonly number[] = [];
  let bodyAt: (t: number) => Body;
  let looks: ReturnType<typeof lookTrack> | null = null;
  let mood: ReturnType<typeof moodTrack> | null = null;
  const asked: Asked[] = [];
  let shows = false;
  let unshape = () => {};

  const here = new THREE.Vector3();
  const placeAt = (t: number, out: THREE.Vector3) => {
    specAt(t, out);
    out.y += bodyAt(t).eyes;
    return person.parent ? out.applyMatrix4(person.parent.matrixWorld) : out;
  };

  const eye = new THREE.Vector3();
  const target = new THREE.Vector3();
  const frame = new THREE.Quaternion();
  const inFront = (angle: number) => 1 - ss(Math.abs(angle), BEHIND.from, BEHIND.gone);
  const aim = (look: Exclude<LookAt, string>, t: number) => {
    const spec = specAt(t, here);
    const { eyes } = bodyAt(t);
    resolve(look, t, eyes, target);
    eye.copy(here);
    eye.y += eyes;
    eye.x += 0.08 * tall * Math.sin(spec.yaw);
    eye.z += 0.08 * tall * Math.cos(spec.yaw);
    if (person.parent) eye.applyMatrix4(person.parent.matrixWorld);
    target.sub(eye);
    if (person.parent) target.applyQuaternion(person.parent.getWorldQuaternion(frame).invert());
    target.applyAxisAngle(UP, -spec.yaw);
    const raw = Math.atan2(target.x, target.z);
    const turn = turning(t);
    const left = turn?.left ?? 0;
    const intended = wrap(raw - left);
    const front = Math.max(inFront(raw), inFront(intended));
    return { turn, left, raw, intended, front, rise: Math.atan2(target.y, Math.hypot(target.x, target.z)), far: target.length() };
  };
  const attention = (look: Exclude<LookAt, string>, t: number, { turn, front }: ReturnType<typeof aim>): number => {
    if (!turn || t - turn.cue >= TURN_FELT) return front;
    const { cue, looked } = turn;
    if (looked && lookKeys.some((key) => key.t === cue && key.look === look)) return front;
    const before = cue - JUST_BEFORE;
    const held = attention(look, before, aim(look, before)) - aim(look, cue).front;
    return clamp(front + held * (1 - ss(t - cue, 0, TURN_FELT)), 0, 1);
  };
  const seeing = (look: Exclude<LookAt, string>, t: number): Gaze => {
    const aimed = aim(look, t);
    const { left, raw, intended, rise, far } = aimed;
    const meant = 1 - ss(Math.abs(intended), INTENDED.sure, INTENDED.not);
    const yaw = raw + (intended + left - raw) * meant;
    const level = 1 - ss(Math.abs(rise), ABOVE.from, ABOVE.gone);
    const front = attention(look, t, aimed);
    const clear = ss(far, 0.15, 0.45);
    return {
      yaw: yaw * level * front ** (1 - level),
      pitch: clamp(rise, -rad(50), rad(50)) * clear,
      weight: (1 - level * (1 - front)) * clear,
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

  const askMoods = () => {
    const first = moves[0]!.t;
    let directed: Mood | undefined;
    let showing = JSON.stringify("neutral");
    for (const cue of cues) {
      if (cue.face === undefined && cue.act === undefined) continue;
      directed = cue.face ?? directed;
      const act = cue.act === undefined ? undefined : acts.get(cue.act)!;
      const guess = act && !act.asDrawn ? moodFromNames(...act.names) : undefined;
      const next = cue.face ?? guess ?? directed ?? "neutral";
      const said = JSON.stringify(next);
      if (said === showing) continue;
      showing = said;
      if (!asked.length && cue.t > first)
        asked.push({ cue: first, mood: "neutral", posture: false, seen: false });
      asked.push({
        cue: cue.t,
        mood: next,
        posture: said === JSON.stringify(directed),
        seen: cue.t > first && cue.look !== undefined && cue.look !== "ahead",
      });
    }
  };

  const start = (path: typeof specAt, turns: typeof turning, hard: readonly number[]) => {
    specAt = path;
    turning = turns;
    cuts = hard;
    bodyAt = bodies.over(specAt, cuts, still);
    performers.set(person, placeAt);
    for (const { look } of lookKeys) if (look instanceof THREE.Object3D) middleOf(look);
    askMoods();
    const alive = [...acts.keys()].some((name) => !still(name));
    shows = morphs && Boolean(alive || asked.length || lookKeys.length);
    if (!shows) return;
    ensureFaceMorphs(person);
    if (family === "makehuman") unshape = shapeMakeHumanFace(person, rest);
  };

  let settledOn: unknown[] | null = null;
  const outdated = () => {
    const now = lookKeys.map(({ look }) => (look instanceof THREE.Object3D && performers.get(look)) || null);
    if (settledOn && now.every((path, i) => !path || path === settledOn![i])) return false;
    settledOn = now;
    turnedTo.length = 0;
    return true;
  };
  const settle = () => {
    looks = lookTrack(
      lookKeys.map((key) => ({ ...key, cut: cuts.includes(key.t) })),
      seed,
      seeing,
    );
    if (shows) {
      const keys: MoodKey[] = asked.map(({ cue, mood: told, posture, seen }, i) => {
        const landed = seen && !cuts.includes(cue) ? cue + looks!.lands(cue) + SEEN : cue;
        return { t: Math.min(landed, asked[i + 1]?.cue ?? Infinity), mood: told, posture, cut: cuts.includes(cue) };
      });
      mood = moodTrack(keys, seed, family);
      written = [...new Set([...mood.names, ...Object.keys(resting), ...EYE_KEYS, ...LIDS, ...WIDE, ...SQUINT])];
    }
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

  const warnWhenMoved = () => {
    if (quiet || !turnedTo.some((off) => off() > MOVED)) return;
    turnedTo.length = 0;
    console.warn(
      `perform: ${person.name || "a person"} turned to face something that moves, so the body faces another way when another frame is drawn first; give that look as a function of film time, (t) => [x, y, z]`,
    );
  };

  const face: FaceWeights = {};
  const apply = (t: number, spec: DrawSpec) => {
    warnWhenMoved();
    const track = looks!;
    const act = acts.get(spec.act)!;
    const body = bodyAt(t);
    const headOn = track.head(t);
    const eyesOn = track.eyes(t);
    mood?.postureAt(t, posture);
    const bend = mood ? (1 - body.lie) * body.alive : 0;
    const spineBend = rad(posture[0]!) * bend * body.stand;
    const shrug = rad(posture[2]!) * bend * body.stand;
    const down = rad(posture[1]!) * bend * headBow;
    const weight = head ? headOn.weight * body.alive : 0;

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
      if (weight > 0) {
        const chest = share(headOn.yaw, CHEST) * weight * body.stand;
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
    const free = act.asDrawn ? 0 : body.alive;
    const roam = free ? restless(t) : [0, 0];
    let lead = 0;
    if (free) {
      const until = cuts.find((cut) => cut > t) ?? Infinity;
      const soon = specAt(Math.min(t + LEAD_SECONDS, until - 1e-4), here).facing;
      lead = clamp(wrap(soon - spec.facing), -rad(35), rad(35));
    }
    const lowered = rad(style.down + (spec.travels ? 4 : 0));
    const w = eyesOn.weight * body.alive;
    const aside = (roam[0]! + lead) * free * (1 - w) + (eyesOn.yaw + 0.4 * roam[0]! * free - looking.yaw) * w;
    const raised =
      (roam[1]! - lowered) * free * (1 - w) + (eyesOn.pitch + 0.4 * roam[1]! * free - looking.pitch) * w;
    const turns = EYE_TURN[family];
    const yaw = clamp(aside, -Math.min(EYE_REACH.side, turns.side), Math.min(EYE_REACH.side, turns.side));
    const pitch = clamp(raised, -Math.min(EYE_REACH.down, turns.down), Math.min(EYE_REACH.up, turns.up));

    if (act.driven === null) return;
    for (const name of written) face[name] = (resting[name] ?? 0) * free;
    mood.apply(t, face);
    const side = Math.abs(yaw) / turns.side;
    if (yaw > 0) face.eyeLookOutLeft = face.eyeLookInRight = side;
    else face.eyeLookInLeft = face.eyeLookOutRight = side;
    if (pitch > 0) face.eyeLookUpLeft = face.eyeLookUpRight = pitch / turns.up;
    else face.eyeLookDownLeft = face.eyeLookDownRight = -pitch / turns.down;

    const blinked = performedFace(person);
    const gazed = track.blink(t);
    LIDS.forEach((lid, i) => {
      const shut = Math.min(1, Math.max(blinked?.[lid] ?? 0, gazed, face[lid] ?? 0));
      face[lid] = shut;
      face[WIDE[i]!]! *= 1 - shut;
      face[SQUINT[i]!]! *= 1 - 0.6 * shut;
    });

    slots ??= findSlots();
    if (!slots) return;
    for (const slot of slots)
      if (!act.driven?.has(slot.name)) slot.weights[slot.index] = face[slot.name] ?? 0;
    showFace(person, face);
    getRealisticEyesHandle(person)?.setBlinkOcclusion(face.eyeBlinkLeft!, face.eyeBlinkRight!);
  };

  return {
    bones: [...spine, neck, head, ...shoulders, ...arms].flatMap((b) => b ?? []),
    measure: () => bodies.measure(acts),
    bodyYaw,
    looksAnew,
    start,
    outdated,
    settle,
    apply,
    gaze: (t: number): Gaze => {
      const gaze = looks!.eyes(t);
      return { ...gaze, weight: gaze.weight * bodyAt(t).alive };
    },
    dispose() {
      if (performers.get(person) === placeAt) performers.delete(person);
      unshape();
      forgetFace(person);
    },
  };
}
