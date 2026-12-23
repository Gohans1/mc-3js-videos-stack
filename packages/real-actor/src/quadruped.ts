import * as THREE from "three";

import { releaseGltfAssets, smooth } from "./noise";
export { releaseGltfAssets };
import {
  attachMaterialShaderHook,
  type CreateCanvasFn,
  createDefaultCanvas,
  markPersistentTexture,
} from "./skin";

export type QuadrupedClipMix = readonly (readonly [clip: string, time: number, weight?: number])[];

type TrackKind = "position" | "quaternion" | "scale";

interface ClipPart {
  slot: number;
  kind: TrackKind;
  at: { evaluate(t: number): ArrayLike<number> };
  keys: ArrayLike<number>;
}

export type QuadrupedStays = (clip: string, bone: THREE.Object3D) => boolean;

interface ClipSlot {
  bone: THREE.Object3D;
  kind: TrackKind;
  rest: Float64Array;
  sum: Float64Array;
  weight: number;
}

const _q = new THREE.Quaternion();
const _p = new THREE.Quaternion();
const _parentTurn = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _spot = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _inv = new THREE.Matrix4();
const _X = new THREE.Vector3(1, 0, 0);
const _Y = new THREE.Vector3(0, 1, 0);
const _Z = new THREE.Vector3(0, 0, 1);

export class QuadrupedClipPlayer {
  readonly lengths = new Map<string, number>();
  private readonly slots: ClipSlot[] = [];
  private readonly index = new Map<THREE.Object3D, number>();
  private readonly clips = new Map<string, ClipPart[]>();

  constructor(
    private readonly model: THREE.Object3D,
    bones: Iterable<THREE.Object3D>,
  ) {
    for (const bone of bones) {
      this.index.set(bone, this.slots.length);
      for (const kind of ["position", "quaternion", "scale"] as const) {
        const rest = Float64Array.from(bone[kind].toArray());
        this.slots.push({ bone, kind, rest, sum: new Float64Array(rest.length), weight: 0 });
      }
    }
  }

  add(name: string, clip: THREE.AnimationClip): void {
    const parts: ClipPart[] = [];
    for (const track of clip.tracks) {
      const { nodeName, propertyName } = THREE.PropertyBinding.parseTrackName(track.name);
      const bone = this.model.getObjectByName(nodeName);
      const first = bone ? this.index.get(bone) : undefined;
      if (first === undefined) continue;
      const kind = propertyName as TrackKind;
      if (kind !== "position" && kind !== "quaternion" && kind !== "scale") continue;
      const result = new Float32Array(track.getValueSize());
      const at =
        kind === "quaternion"
          ? new THREE.QuaternionLinearInterpolant(track.times, track.values, 4, result)
          : new THREE.LinearInterpolant(track.times, track.values, 3, result);
      parts.push({
        slot: first + (kind === "position" ? 0 : kind === "quaternion" ? 1 : 2),
        kind,
        at,
        keys: track.values,
      });
    }
    if (!parts.length) {
      throw new Error(`clip ${name} moves no bone of ${this.model.name || "quadruped"}`);
    }
    this.clips.set(name, parts);
    this.lengths.set(name, clip.duration);
  }

  travel(name: string, bone: THREE.Object3D): { metres: number; seconds: number } {
    const part = this.clips.get(name)?.find((p) => p.kind === "position" && this.slots[p.slot]!.bone === bone);
    const seconds = this.lengths.get(name) ?? 0;
    if (!part || !bone.parent) return { metres: 0, seconds };
    const last = part.keys.length - 3;
    bone.parent.updateWorldMatrix(true, false);
    const gone = new THREE.Vector3(part.keys[last]! - part.keys[0]!, 0, part.keys[last + 2]! - part.keys[2]!);
    return { metres: gone.applyMatrix3(new THREE.Matrix3().setFromMatrix4(bone.parent.matrixWorld)).length(), seconds };
  }

  play(mix: QuadrupedClipMix, stays?: QuadrupedStays): void {
    for (const s of this.slots) s.weight = 0;
    for (const entry of mix) {
      const [name, time, weight = 1] = entry;
      if (weight <= 0) continue;
      const parts = this.clips.get(name);
      if (!parts) {
        throw new Error(
          `${this.model.name || "quadruped"} has no clip ${name}: ${[...this.clips.keys()].join(" ")}`,
        );
      }
      const length = this.lengths.get(name)!;
      const t =
        length > 0
          ? time < 0 || time > length
            ? THREE.MathUtils.euclideanModulo(time, length)
            : time
          : 0;
      for (const part of parts) {
        const slot = this.slots[part.slot]!;
        const value = part.at.evaluate(t);
        if (part.kind === "position" && stays?.(name, slot.bone)) {
          (value as Float32Array)[0] = part.keys[0]!;
          (value as Float32Array)[2] = part.keys[2]!;
        }
        this.blend(slot, value, weight);
      }
    }
    for (const s of this.slots) {
      if (s.weight < 1) this.blend(s, s.rest, 1 - s.weight);
      s.bone[s.kind].fromArray(s.sum as unknown as number[]);
    }
  }

  private blend(s: ClipSlot, value: ArrayLike<number>, weight: number): void {
    s.weight += weight;
    if (s.weight === weight) {
      for (let i = 0; i < s.sum.length; i++) s.sum[i] = value[i]!;
      return;
    }
    const k = weight / s.weight;
    if (s.kind === "quaternion") {
      _q.fromArray(s.sum as unknown as number[]).slerp(_p.fromArray(value as number[]), k);
      s.sum.set([_q.x, _q.y, _q.z, _q.w]);
    } else {
      for (let i = 0; i < s.sum.length; i++) {
        s.sum[i] = s.sum[i]! + (value[i]! - s.sum[i]!) * k;
      }
    }
  }
}

export interface QuadrupedRigOptions {
  rename?: (boneName: string) => string;
}

export class QuadrupedRig {
  readonly root = new THREE.Group();
  readonly bones = new Map<string, THREE.Bone>();
  readonly model: THREE.Object3D;
  private readonly player: QuadrupedClipPlayer;
  private readonly bindFrames = new Map<THREE.Bone, THREE.Matrix3>();

  constructor(
    name: string,
    model: THREE.Object3D,
    rename: (bone: string) => string = (n) => n.replace(/([a-z])([LR])$/, "$1.$2"),
  ) {
    this.model = model;
    this.root.name = name;
    this.root.add(model);
    model.traverse((o) => {
      if (!(o instanceof THREE.Bone)) return;
      this.bones.set(rename(o.name), o);
    });
    this.player = new QuadrupedClipPlayer(model, this.bones.values());
    for (const c of model.animations) {
      this.player.add(c.name, c);
    }
    this.root.updateMatrixWorld(true);
  }

  bone(name: string): THREE.Bone {
    const b = this.bones.get(name);
    if (!b) {
      throw new Error(`${this.root.name} has no bone ${name}: ${[...this.bones.keys()].join(" ")}`);
    }
    return b;
  }

  addClip(name: string, clip: THREE.AnimationClip): void {
    this.player.add(name, clip);
  }

  play(mix: QuadrupedClipMix, stays?: QuadrupedStays): void {
    this.player.play(mix, stays);
  }

  travel(clip: string, bone: string): { metres: number; seconds: number } {
    return this.player.travel(clip, this.bone(bone));
  }

  private frame(b: THREE.Object3D): THREE.Quaternion {
    _inv.copy(this.root.matrixWorld).invert();
    if (b.parent) {
      b.parent.updateWorldMatrix(true, false);
      _mat.multiplyMatrices(_inv, b.parent.matrixWorld).decompose(_spot, _parentTurn, _scale);
    } else {
      _parentTurn.identity();
      _scale.set(1, 1, 1);
    }
    return _parentTurn;
  }

  turn(name: string, x: number, y = 0, z = 0): void {
    if (!x && !y && !z) return;
    const b = this.bone(name);
    const p = this.frame(b).clone();
    _q.identity();
    if (y) _q.premultiply(new THREE.Quaternion().setFromAxisAngle(_Y, y));
    if (x) _q.premultiply(new THREE.Quaternion().setFromAxisAngle(_X, x));
    if (z) _q.premultiply(new THREE.Quaternion().setFromAxisAngle(_Z, z));
    b.quaternion.premultiply(p.clone().invert().multiply(_q).multiply(p));
  }

  shift(name: string, x: number, y: number, z: number): void {
    const b = this.bone(name);
    const p = this.frame(b).clone();
    b.position.add(new THREE.Vector3(x, y, z).applyQuaternion(p.invert()).divide(_scale));
  }

  nudge(name: string, by: THREE.Vector3): void {
    const b = this.bone(name);
    b.position.add(by.clone().applyMatrix3(this.bindFrame(b)));
  }

  twist(name: string, axis: THREE.Vector3, angle: number): void {
    const b = this.bone(name);
    const localAxis = _spot.copy(axis).applyMatrix3(this.bindFrame(b));
    if (localAxis.lengthSq() < 1e-12) return;
    b.quaternion.premultiply(_q.setFromAxisAngle(localAxis.normalize(), angle));
  }

  private bindFrame(b: THREE.Bone): THREE.Matrix3 {
    let frame = this.bindFrames.get(b);
    if (!frame) {
      this.model.traverse((o) => {
        if (frame || !(o instanceof THREE.SkinnedMesh)) return;
        const i = o.skeleton.bones.indexOf(b.parent as THREE.Bone);
        if (i >= 0 && o.skeleton.boneInverses[i]) {
          frame = new THREE.Matrix3().setFromMatrix4(o.skeleton.boneInverses[i]!);
        }
      });
      if (!frame) {
        const p = this.frame(b);
        frame = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(p.clone().invert()));
      }
      this.bindFrames.set(b, frame);
    }
    return frame;
  }

  at(name: string, offset = new THREE.Vector3()): THREE.Vector3 {
    const b = this.bone(name);
    b.updateWorldMatrix(true, false);
    return this.root.worldToLocal(b.localToWorld(offset.clone()));
  }

  world(name: string, offset = new THREE.Vector3()): THREE.Vector3 {
    const b = this.bone(name);
    b.updateWorldMatrix(true, false);
    return b.localToWorld(offset.clone());
  }

  reach(
    upper: string,
    lower: string,
    end: string,
    target: THREE.Vector3,
    weight = 1,
  ): void {
    const w = THREE.MathUtils.clamp(weight, 0, 1);
    if (w <= 0) return;
    const a = this.bone(upper);
    const b = this.bone(lower);
    const c = this.bone(end);
    const getPos = (o: THREE.Object3D) => {
      o.updateWorldMatrix(true, false);
      return o.getWorldPosition(new THREE.Vector3());
    };
    const keep = new THREE.Quaternion();
    const pa = getPos(a);
    const pb = getPos(b);
    const pc = getPos(c);
    c.getWorldQuaternion(keep);
    const goal = pc.clone().lerp(target, w);
    const l1 = pa.distanceTo(pb);
    const l2 = pb.distanceTo(pc);
    if (l1 < 1e-6 || l2 < 1e-6) return;
    const want = THREE.MathUtils.clamp(
      pa.distanceTo(goal),
      Math.abs(l1 - l2) * 1.02,
      (l1 + l2) * 0.998,
    );
    const axis = new THREE.Vector3()
      .subVectors(pb, pa)
      .cross(new THREE.Vector3().subVectors(pc, pb));
    if (axis.lengthSq() < 1e-10) {
      axis.set(1, 0, 0).transformDirection(this.root.matrixWorld);
    }
    axis.normalize();
    const now = Math.acos(
      THREE.MathUtils.clamp((l1 * l1 + l2 * l2 - pa.distanceToSquared(pc)) / (2 * l1 * l2), -1, 1),
    );
    const then = Math.acos(
      THREE.MathUtils.clamp((l1 * l1 + l2 * l2 - want * want) / (2 * l1 * l2), -1, 1),
    );
    this.spin(b, axis, now - then);
    const tip = getPos(c).sub(pa);
    const toGoal = goal.sub(pa);
    if (tip.lengthSq() > 1e-12 && toGoal.lengthSq() > 1e-12) {
      const aim = new THREE.Quaternion().setFromUnitVectors(tip.normalize(), toGoal.normalize());
      this.spinBy(a, aim);
    }
    if (c.parent) {
      c.parent.updateWorldMatrix(true, false);
      c.quaternion.copy(c.parent.getWorldQuaternion(_q).invert().multiply(keep));
    } else {
      c.quaternion.copy(keep);
    }
  }

  private spin(b: THREE.Object3D, axis: THREE.Vector3, angle: number): void {
    this.spinBy(b, new THREE.Quaternion().setFromAxisAngle(axis, angle));
  }

  private spinBy(b: THREE.Object3D, world: THREE.Quaternion): void {
    if (b.parent) {
      const p = b.parent.getWorldQuaternion(new THREE.Quaternion());
      b.quaternion.premultiply(p.clone().invert().multiply(world).multiply(p));
    } else {
      b.quaternion.premultiply(world);
    }
  }
}

export function createQuadrupedRig(
  name: string,
  model: THREE.Object3D,
  opts: QuadrupedRigOptions = {},
): QuadrupedRig {
  return new QuadrupedRig(name, model, opts.rename);
}

export interface CanineKindSpec {
  size: number;
  lying: readonly [hip: number, chest: number];
  paws: { apart: number; ahead: number };
  pant: number;
  wag: number;
  perk: number;
}

export const CANINE_KINDS: Readonly<Record<"wolf" | "corgi", CanineKindSpec>> = {
  wolf: {
    size: 0.78,
    lying: [0.22, 0.35],
    paws: { apart: 0.13, ahead: 0.42 },
    pant: 0,
    wag: 1,
    perk: 1,
  },
  corgi: {
    size: 0.25,
    lying: [0.57, 0.8],
    paws: { apart: 0.2, ahead: 0.3 },
    pant: 0.16,
    wag: 1,
    perk: 0.12,
  },
};

export interface CanineEye {
  eye: THREE.Mesh;
  lids?: { group: THREE.Group; set(blink: number): void };
  catchlight?: { value: number };
}

export type CanineActor = QuadrupedRig & {
  readonly kind: CanineKindSpec;
  readonly eyes?: readonly CanineEye[];
};

export type CaninePawKey = "FL" | "FR" | "BL" | "BR" | "L" | "R";

export interface CaninePose {
  at: readonly [x: number, y: number, z: number];
  yaw: number;
  pitch?: number;
  lie?: number;
  sit?: number;
  apart?: number;
  walked?: number;
  stride?: number;
  settled?: number;
  crouch?: number;
  leap?: number;
  breath?: number;
  pant?: { phase: number; depth: number };
  arch?: readonly [side: number, up?: number];
  neck?: readonly [down: number, side?: number];
  head?: readonly [down: number, side?: number, tilt?: number];
  look?: { at: THREE.Vector3; weight: number };
  jaw?: number;
  ears?: number | readonly [left: number, right: number];
  tail?: readonly [side: number, up?: number];
  blink?: number;
  paws?: Partial<Record<CaninePawKey, readonly [spot: THREE.Vector3, weight?: number]>>;
}

const CANINE_LEGS = [
  { key: "FL" as const, alias: "L" as const, limb: ["upperarm.L", "forearm.L", "hand.L"] as const, toe: "fore_toes.L", front: true, beat: 0.25 },
  { key: "FR" as const, alias: "R" as const, limb: ["upperarm.R", "forearm.R", "hand.R"] as const, toe: "fore_toes.R", front: true, beat: 0.75 },
  { key: "BL" as const, alias: null, limb: ["thigh.L", "shin.L", "foot.L"] as const, toe: "hind_toes.L", front: false, beat: 0 },
  { key: "BR" as const, alias: null, limb: ["thigh.R", "shin.R", "foot.R"] as const, toe: "hind_toes.R", front: false, beat: 0.5 },
] as const;

const wave = (phase: number): number => {
  const a = phase * Math.PI * 2;
  return Math.sin(a + 0.35 * Math.sin(a));
};

export function twitch(
  t: number,
  times: readonly number[],
  rise = 0.06,
  hold = 0.03,
  fall = 0.12,
): number {
  let most = 0;
  for (const at of times) {
    most = Math.max(
      most,
      smooth(t, at, at + rise) * (1 - smooth(t, at + rise + hold, at + rise + hold + fall)),
    );
  }
  return most;
}

interface CanineBuild {
  face: THREE.Vector3;
  feet: THREE.Vector3[];
  hip: number;
  chest: number;
  long: number;
}

const canineBuilds = new WeakMap<QuadrupedRig, CanineBuild>();

function learnCanineBuild(c: QuadrupedRig): CanineBuild {
  const known = canineBuilds.get(c);
  if (known) return known;
  c.play([]);
  c.root.updateMatrixWorld(true);
  const head = c.bone("head");
  const face = new THREE.Vector3(0, 0, 1)
    .transformDirection(head.matrixWorld.clone().invert().multiply(c.root.matrixWorld))
    .normalize();
  const build: CanineBuild = {
    face,
    feet: CANINE_LEGS.map((l) => c.at(l.limb[2])),
    hip: c.at("pelvis").y,
    chest: c.at("chest").y,
    long: Math.max(1e-4, c.at("chest").z - c.at("pelvis").z),
  };
  canineBuilds.set(c, build);
  return build;
}

const _canineNow = new THREE.Vector3();
const _canineWant = new THREE.Vector3();
const _canineQ = new THREE.Quaternion();
const _canineParent = new THREE.Quaternion();

function turnHeadToward(
  c: QuadrupedRig,
  bone: string,
  face: THREE.Vector3,
  spot: THREE.Vector3,
  share: number,
): void {
  if (!c.bones.has(bone) || share <= 0) return;
  const head = c.bone("head");
  head.updateWorldMatrix(true, false);
  _canineNow.copy(face).transformDirection(head.matrixWorld);
  _canineWant.setFromMatrixPosition(head.matrixWorld).sub(spot).negate();
  if (_canineNow.lengthSq() < 1e-12 || _canineWant.lengthSq() < 1e-12) return;
  _canineNow.normalize();
  _canineWant.normalize();
  _canineQ.identity().slerp(new THREE.Quaternion().setFromUnitVectors(_canineNow, _canineWant), share);
  const b = c.bone(bone);
  if (b.parent) {
    b.parent.getWorldQuaternion(_canineParent);
    b.quaternion.premultiply(_canineParent.clone().invert().multiply(_canineQ).multiply(_canineParent));
  } else {
    b.quaternion.premultiply(_canineQ);
  }
}

export function poseCanine(c: CanineActor, p: CaninePose): void {
  const s = c.kind.size;
  const build = learnCanineBuild(c);
  c.play([]);
  c.root.position.set(p.at[0], p.at[1], p.at[2]);
  c.root.rotation.set(p.pitch ?? 0, p.yaw, 0, "YXZ");
  c.root.updateMatrixWorld(true);

  const lie = p.lie ?? 0;
  const sit = THREE.MathUtils.clamp(p.sit ?? 0, 0, 1) * (1 - lie);
  const stride = Math.max(1e-4, p.stride ?? 1.05);
  const walked = (p.walked ?? 0) / (s * stride);
  const walking = p.walked === undefined ? 0 : 1 - (p.settled ?? 0);
  const crouch = (p.crouch ?? 0) * s;
  const breath = Math.sin((p.breath ?? 0) * 2.2) * 0.006 * s;

  const [hipRest, chestRest] = c.kind.lying;
  const standHip = THREE.MathUtils.lerp(crouch + walking * 0.018 * s, build.hip * 0.68, sit);
  const standChest = THREE.MathUtils.lerp(crouch + walking * 0.018 * s, 0.06 * s, sit);
  const hipDrop = THREE.MathUtils.lerp(standHip, build.hip - hipRest * s, lie);
  const chestDrop = THREE.MathUtils.lerp(standChest, build.chest - chestRest * s, lie);
  const bob = walking * 0.014 * s * Math.sin(walked * Math.PI * 4);
  c.shift(
    "pelvis",
    walking * 0.012 * s * Math.sin(walked * Math.PI * 2),
    -hipDrop + bob + breath,
    0,
  );
  c.turn(
    "pelvis",
    Math.atan2(chestDrop - hipDrop, build.long),
    0,
    walking * 0.05 * Math.sin(walked * Math.PI * 2),
  );

  const [side = 0, up = 0] = p.arch ?? [];
  for (const b of ["spine_01", "spine_02", "chest"] as const) {
    if (!c.bones.has(b)) continue;
    c.turn(
      b,
      -up / 3,
      (side + walking * 0.09 * Math.sin(walked * Math.PI * 2 + 0.6)) / 3,
    );
  }
  const { phase = 0, depth = 0 } = p.pant ?? {};
  if (depth) {
    if (c.bones.has("spine_02")) c.shift("spine_02", 0, 0.0016 * depth * wave(phase + 0.1), 0);
    if (c.bones.has("chest")) {
      c.shift("chest", 0, 0.0012 * depth * wave(phase), 0.0008 * depth * wave(phase));
    }
  }
  c.root.updateMatrixWorld(true);

  for (let i = 0; i < CANINE_LEGS.length; i++) {
    const leg = CANINE_LEGS[i]!;
    const home = build.feet[i]!;
    const spot = home.clone();
    let lift = 0;
    if (walking) {
      const u = THREE.MathUtils.euclideanModulo(walked + leg.beat, 1);
      const step = s * stride * 0.62 * walking;
      if (u < 0.62) {
        spot.z += step * (0.5 - u / 0.62);
      } else {
        const k = (u - 0.62) / 0.38;
        spot.z += step * (THREE.MathUtils.smoothstep(k, 0, 1) - 0.5);
        lift = Math.sin(k * Math.PI) * walking;
        spot.y += lift * 0.13 * s * (leg.front ? 1.1 : 0.8);
      }
    }
    const wide = Math.sign(home.x) || 1;
    if (sit > 0) {
      const seated = leg.front
        ? new THREE.Vector3(home.x, home.y, home.z + 0.06 * s)
        : new THREE.Vector3(wide * s * 0.22, 0.065 * s, build.feet[2]!.z + 0.22 * s);
      spot.lerp(seated, sit);
    }
    const flat = leg.front
      ? new THREE.Vector3(
          wide * s * c.kind.paws.apart * (p.apart ?? 1),
          0.055 * s,
          home.z + c.kind.paws.ahead * s - Math.max(0, wide) * 0.05 * s,
        )
      : new THREE.Vector3(wide * s * 0.24, 0.075 * s, build.feet[2]!.z + 0.2 * s);
    spot.lerp(flat, lie);
    if (p.leap) {
      spot.add(
        new THREE.Vector3(0, leg.front ? 0.34 : 0.3, leg.front ? 0.5 : -0.55).multiplyScalar(
          s * p.leap,
        ),
      );
    }
    c.root.localToWorld(spot);
    const pawOverride = p.paws?.[leg.key] ?? (leg.alias ? p.paws?.[leg.alias] : undefined);
    if (pawOverride) {
      spot.lerp(pawOverride[0], THREE.MathUtils.clamp(pawOverride[1] ?? 1, 0, 1));
    }
    c.reach(leg.limb[0], leg.limb[1], leg.limb[2], spot);
    if (lift) c.turn(leg.limb[2], (leg.front ? 1.1 : 0.7) * lift);
    if (p.leap) c.turn(leg.limb[2], (leg.front ? -0.5 : 1.1) * p.leap);
    if (sit && !leg.front && !pawOverride) {
      c.turn(leg.limb[2], -0.65 * sit);
      if (c.bones.has(leg.toe)) c.turn(leg.toe, 0.65 * sit);
    }
    if (lie) {
      const flatten = leg.front ? 1.15 : 0.9;
      c.turn(leg.limb[2], -flatten * lie);
      if (c.bones.has(leg.toe)) c.turn(leg.toe, flatten * lie);
    }
  }

  const [down = 0, neckTurn = 0] = p.neck ?? [];
  for (const b of ["neck_01", "neck_02"] as const) {
    if (!c.bones.has(b)) continue;
    c.turn(b, (down + walking * 0.05 * Math.sin(walked * Math.PI * 4 + 1)) / 2, neckTurn / 2);
  }
  if (p.look && p.look.weight > 0) {
    for (const [b, k] of [
      ["neck_01", 0.25],
      ["neck_02", 0.4],
      ["head", 1],
    ] as const) {
      turnHeadToward(c, b, build.face, p.look.at, k * p.look.weight);
    }
  }
  const [nod = 0, aside = 0, tilt = 0] = p.head ?? [];
  c.turn("head", nod - 0.012 * depth * wave(phase - 0.12), aside, tilt);
  if (c.bones.has("jaw")) {
    c.turn("jaw", c.kind.pant * ((p.jaw ?? 0) - 0.6 + 0.3 * depth * (0.5 + 0.5 * wave(phase - 0.08))));
  }
  const [leftEar, rightEar] =
    typeof p.ears === "number" || p.ears === undefined
      ? [p.ears ?? 0, p.ears ?? 0]
      : p.ears;
  for (const [e, sign, k] of [
    ["ear.L", 1, leftEar],
    ["ear.R", -1, rightEar],
  ] as const) {
    if (c.bones.has(e)) {
      c.turn(e, -0.5 * k, 0, -sign * 0.45 * k);
    }
  }
  const [wag = 0, high = 0] = p.tail ?? [];
  for (let i = 1; i <= 4; i++) {
    const tName = `tail_0${i}`;
    if (c.bones.has(tName)) {
      c.turn(tName, (high * c.kind.perk) / 4, (wag * c.kind.wag * (0.6 + 0.2 * i)) / 4);
    }
  }
  if (c.eyes) {
    for (const eye of c.eyes) eye.lids?.set(p.blink ?? 0);
  }
  c.root.updateMatrixWorld(true);
}

export interface AnimalEyeballOptions {
  pupil?: number;
  gloss?: number;
  segmentsW?: number;
  segmentsH?: number;
  createCanvas?: CreateCanvasFn;
}

const irisTextureCache = new Map<string, THREE.Texture>();

function buildIrisTexture(
  iris: THREE.ColorRepresentation,
  pupil: number,
  createCanvas: CreateCanvasFn,
): THREE.Texture {
  const base = new THREE.Color(iris);
  const keyBase = `${base.getHexString()}|${pupil.toFixed(4)}`;
  const useDefault = createCanvas === createDefaultCanvas;
  if (useDefault) {
    const cached = irisTextureCache.get(`canvas:${keyBase}`);
    if (cached) return cached;
  }

  const size = 256;
  const canvas = createCanvas(size, size);
  if (canvas) {
    canvas.width = size;
    canvas.height = size;
    const raw = canvas as unknown as OffscreenCanvas | HTMLCanvasElement;
    const pen = raw.getContext("2d", { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (pen && typeof pen.createRadialGradient === "function") {
      const mid = size / 2;
      pen.fillStyle = "#0c0705";
      pen.fillRect(0, 0, size, size);
      const css = (k: number) => `#${base.clone().multiplyScalar(k).getHexString()}`;
      const ring = pen.createRadialGradient(mid, mid, 0, mid, mid, mid * 0.9);
      ring.addColorStop(0, css(1.5));
      ring.addColorStop(0.55, css(1.15));
      ring.addColorStop(0.85, css(0.55));
      ring.addColorStop(1, "#0a0605");
      pen.fillStyle = ring;
      pen.beginPath();
      pen.arc(mid, mid, mid * 0.9, 0, Math.PI * 2);
      pen.fill();
      for (let i = 0; i < 160; i++) {
        const a = (i / 160) * Math.PI * 2 + Math.sin(i * 12.9) * 0.02;
        pen.strokeStyle = i % 3 ? "rgba(0,0,0,0.13)" : "rgba(255,220,160,0.13)";
        pen.lineWidth = 1.4;
        pen.beginPath();
        pen.moveTo(mid + Math.cos(a) * mid * pupil, mid + Math.sin(a) * mid * pupil);
        pen.lineTo(mid + Math.cos(a) * mid * 0.76, mid + Math.sin(a) * mid * 0.76);
        pen.stroke();
      }
      const hole = pen.createRadialGradient(mid, mid, mid * pupil * 0.86, mid, mid, mid * pupil);
      hole.addColorStop(0, "#020101");
      hole.addColorStop(1, "rgba(2,1,1,0)");
      pen.fillStyle = hole;
      pen.beginPath();
      pen.arc(mid, mid, mid * pupil, 0, Math.PI * 2);
      pen.fill();
      const map = new THREE.Texture();
      map.source = new THREE.TextureSource(canvas as unknown as HTMLCanvasElement);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      map.needsUpdate = true;
      if (useDefault) {
        markPersistentTexture(map);
        irisTextureCache.set(`canvas:${keyBase}`, map);
      }
      return map;
    }
  }

  const cachedData = irisTextureCache.get(`data:${keyBase}`);
  if (cachedData) return cachedData;

  const dataSize = 64;
  const data = new Uint8Array(dataSize * dataSize * 4);
  const srgb = { r: 0, g: 0, b: 0 };
  base.getRGB(srgb, THREE.SRGBColorSpace);
  for (let y = 0; y < dataSize; y++) {
    for (let x = 0; x < dataSize; x++) {
      const dx = (x + 0.5) / (dataSize * 0.5) - 1;
      const dy = (y + 0.5) / (dataSize * 0.5) - 1;
      const r = Math.hypot(dx, dy);
      const idx = (y * dataSize + x) * 4;
      if (r < pupil) {
        data[idx] = 2;
        data[idx + 1] = 1;
        data[idx + 2] = 1;
      } else if (r < 0.9) {
        const k = THREE.MathUtils.lerp(1.3, 0.55, (r - pupil) / Math.max(0.01, 0.9 - pupil));
        data[idx] = Math.min(255, Math.round(srgb.r * k * 255));
        data[idx + 1] = Math.min(255, Math.round(srgb.g * k * 255));
        data[idx + 2] = Math.min(255, Math.round(srgb.b * k * 255));
      } else {
        data[idx] = 12;
        data[idx + 1] = 7;
        data[idx + 2] = 5;
      }
      data[idx + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(data, dataSize, dataSize, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.colorSpace = THREE.SRGBColorSpace;
  map.minFilter = THREE.LinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  markPersistentTexture(map);
  irisTextureCache.set(`data:${keyBase}`, map);
  return map;
}

export interface AnimalEyeball {
  eye: THREE.Mesh;
  catchlight: { value: number };
}

export function createEyeball(
  radius: number,
  iris: THREE.ColorRepresentation,
  opts: AnimalEyeballOptions = {},
): AnimalEyeball {
  const pupil = opts.pupil ?? 0.42;
  const gloss = opts.gloss ?? 0.03;
  const createCanvas = opts.createCanvas ?? createDefaultCanvas;
  const g = new THREE.SphereGeometry(radius, opts.segmentsW ?? 40, opts.segmentsH ?? 28);
  const at = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  for (let i = 0; i < at.count; i++) {
    uv.setXY(i, 0.5 + (at.getX(i) / radius) * 0.5, 0.5 + (at.getY(i) / radius) * 0.5);
  }
  const catchlight = { value: 0 };
  const wet = new THREE.MeshPhysicalMaterial({
    name: "Eye",
    map: buildIrisTexture(iris, pupil, createCanvas),
    roughness: 0.6,
    specularIntensity: 0.2,
    clearcoat: 1,
    clearcoatRoughness: gloss,
    envMapIntensity: 0.7,
  });
  attachMaterialShaderHook(wet, "real-actor-animal-eye-light", "ra-animal-eyeball-v1", (shader) => {
    shader.uniforms.uCatch = catchlight;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\nuniform float uCatch;",
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.94, 0.86) * 2.4 * uCatch * smoothstep(0.968, 0.992, dot(reflect(-normalize(vViewPosition), normal), normalize(vec3(0.28, 0.46, 0.84))));",
    );
  });
  const eye = new THREE.Mesh(g, wet);
  eye.name = "Eye";
  eye.receiveShadow = true;
  eye.userData.catchlight = catchlight;
  return { eye, catchlight };
}

export function createAnimalEyeball(
  radius: number,
  iris: THREE.ColorRepresentation,
  opts: AnimalEyeballOptions = {},
): THREE.Mesh {
  return createEyeball(radius, iris, opts).eye;
}

export function createAnimalEyelids(
  radius: number,
  color: THREE.ColorRepresentation,
  open: { upper: number; lower: number },
): { group: THREE.Group; set(blink: number): void } {
  const g = new THREE.SphereGeometry(radius * 1.07, 36, 18, 0, Math.PI * 2, 0, Math.PI / 2);
  const at = g.getAttribute("position");
  const shade = new Float32Array(at.count * 3);
  const rim = new THREE.Color("#120806");
  const lid = new THREE.Color(color);
  const c = new THREE.Color();
  for (let i = 0; i < at.count; i++) {
    c.lerpColors(rim, lid, THREE.MathUtils.smoothstep(at.getY(i) / (radius * 1.07), 0.04, 0.22)).toArray(
      shade,
      i * 3,
    );
  }
  g.setAttribute("color", new THREE.BufferAttribute(shade, 3));
  const skin = new THREE.MeshStandardMaterial({
    name: "Eyelid",
    vertexColors: true,
    roughness: 0.85,
    side: THREE.DoubleSide,
  });
  const upper = new THREE.Mesh(g, skin);
  const lower = new THREE.Mesh(g, skin);
  lower.scale.setScalar(0.985);
  const group = new THREE.Group();
  group.name = "Eyelids";
  group.add(upper, lower);
  const set = (blink: number) => {
    upper.rotation.x = THREE.MathUtils.lerp(-open.upper, 0.42, blink);
    lower.rotation.x = Math.PI + THREE.MathUtils.lerp(open.lower, -0.4, blink);
  };
  set(0);
  return { group, set };
}

export interface GroundPawsOptions {
  createCanvas?: CreateCanvasFn;
  patchSize?: readonly [width: number, depth: number];
  lift?: number;
}

export interface PawContact {
  readonly mesh: THREE.InstancedMesh;
  update(): void;
  dispose(): void;
}

const PAW_CONTACT_FEET = ["fore_toes.L", "fore_toes.R", "hind_toes.L", "hind_toes.R"] as const;
const PAW_FALLBACK_FEET = ["hand.L", "hand.R", "foot.L", "foot.R"] as const;

function buildPawContactTexture(createCanvas: CreateCanvasFn): THREE.Texture {
  const size = 64;
  const canvas = createCanvas(size, size);
  if (canvas) {
    canvas.width = size;
    canvas.height = size;
    const raw = canvas as unknown as OffscreenCanvas | HTMLCanvasElement;
    const pen = raw.getContext("2d", { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (pen && typeof pen.createRadialGradient === "function") {
      const fade = pen.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
      fade.addColorStop(0, "rgba(0,0,0,0.85)");
      fade.addColorStop(0.45, "rgba(0,0,0,0.5)");
      fade.addColorStop(1, "rgba(0,0,0,0)");
      pen.fillStyle = fade;
      pen.fillRect(0, 0, size, size);
      const map = new THREE.Texture();
      map.source = new THREE.TextureSource(canvas as unknown as HTMLCanvasElement);
      map.needsUpdate = true;
      return map;
    }
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot((x + 0.5) / (size * 0.5) - 1, (y + 0.5) / (size * 0.5) - 1);
      const a = r >= 1 ? 0 : r <= 0.45 ? THREE.MathUtils.lerp(0.85, 0.5, r / 0.45) : THREE.MathUtils.lerp(0.5, 0, (r - 0.45) / 0.55);
      data[(y * size + x) * 4 + 3] = Math.round(a * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

export function groundPaws(
  animals: readonly QuadrupedRig[],
  heightAt: (x: number, z: number) => number,
  opts: GroundPawsOptions = {},
): PawContact {
  const map = buildPawContactTexture(opts.createCanvas ?? createDefaultCanvas);
  const material = new THREE.MeshBasicMaterial({
    name: "Paw contact",
    map,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const [w, d] = opts.patchSize ?? [0.26, 0.32];
  const lift = opts.lift ?? 0.012;
  const geometry = new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(
    geometry,
    material,
    Math.max(1, animals.length * PAW_CONTACT_FEET.length),
  );
  mesh.count = animals.length * PAW_CONTACT_FEET.length;
  mesh.name = "Paw contact";
  mesh.frustumCulled = false;
  const place = new THREE.Matrix4();
  return {
    mesh,
    update() {
      animals.forEach((a, i) => {
        PAW_CONTACT_FEET.forEach((foot, k) => {
          const boneName = a.bones.has(foot) ? foot : PAW_FALLBACK_FEET[k]!;
          const at = a.world(boneName);
          mesh.setMatrixAt(
            i * PAW_CONTACT_FEET.length + k,
            place.makeTranslation(at.x, heightAt(at.x, at.z) + lift, at.z),
          );
        });
      });
      mesh.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      mesh.removeFromParent();
      geometry.dispose();
      map.dispose();
      material.dispose();
      mesh.dispose();
    },
  };
}
