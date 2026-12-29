import * as THREE from "three";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import {
  applyPose,
  type BlendMode,
  blendRigPose,
  type BoundaryState,
  capturePose,
  computeBoundary,
  createRigPose,
  mixPose,
  type RigPose,
} from "./blend";
import { bodyWeight, type SetOff } from "./body-weight";
import { type ClimbStep, climbSteps, isSheer } from "./climb";
import { measureClassicPace } from "./classic-pace";
import { rigPosture } from "./clip-facts";
import { measureInPlaceLocomotionPace } from "./clips";
import { cloneRealisticEyes } from "./eyes";
import { findLegs } from "./foot-leg";
import { flight, type Flight, hipsSinker, leavesGround } from "./flight";
import { createFootPlant, type DrawSpec } from "./foot-plant";
import { fatArms } from "./fat-arms";
import { createJumpReader } from "./jump";
import { createGroundRest, surfaceUnder } from "./ground-rest";
import { type Beat, createActing } from "./natural-acting";
import { clipLids, forgetFace, naturalBlink, soundsStill } from "./natural-blink";
import type { Chain } from "./momentum";
import { RELAXED_HAND_CLIPS, relaxedHands } from "./natural-hands";
import { isDance, isDrill, personPhase } from "./natural-phase";
import { SQUARE_STANCE_CLIPS, standSquarely } from "./natural-stance";
import { type Swing, swingFacing, swingTo, wrap } from "./natural-turn";
import { setOff, type Stride } from "./natural-walk";
import { evictGltfAsset, releaseGltfAssets } from "./noise";
import {
  attachCloneOwnership,
  clearSharedPersonTextures,
  dedupActorSkeletons,
  dedupPersonTextures,
  disposeCachedPersonScenes,
  disposePersonClone,
  dressPerson,
  ensureFaceMorphs,
  joinCloneOwnership,
  loadMotions,
  loadRawPersonScene,
  markSharedCacheAssets,
  motionFor,
  type MotionLibrary,
  type PersonLook,
  releaseCloneOwnership,
  type SharedCloneOwnership,
  stripSharedUserData,
} from "./person";
import { footfallAt, standingUnder } from "./stand-mix";
import { hurries, planTurns, turnLead } from "./turn-lead";
import { planFootfalls, walkChains } from "./walk-chains";

export type { BlendMode } from "./blend";
export type { Beat } from "./natural-acting";
export type { LookAt } from "./natural-gaze";
export type { Mood } from "./natural-mood";
export { releaseGltfAssets } from "./noise";

const HIPS = "mixamorigHips";
const SOLES = { L: "Left", R: "Right" } as const;
const TRAVELS = 0.1;
const PACE_OFF = 0.12;
const HESITATION = 0.25;
const ONCE_TURN = 0.6;
const FIRST_STEP = 0.45;
const TRUNK = ["Spine", "Spine1", "Spine2", "Neck", "Head"];

export type Performer = THREE.Object3D & {
  soleNow?: (side: "L" | "R", out: THREE.Vector3) => THREE.Vector3;
};

export interface ActSpec {
  motion: MotionLibrary | THREE.AnimationClip;
  clip?: string;
  once?: boolean;
  from?: number;
  to?: number;
  rate?: number;
  speed?: number;
  quiet?: boolean;
  feet?: Feet;
  natural?: boolean;
  blink?: boolean;
  sync?: boolean;
}

export type Feet = "plant" | "clip";

export type Place = [number, number] | [number, number, number];

export interface Cue extends Beat {
  at: Place;
  act: string;
  yaw?: number;
  hide?: boolean;
  jump?: boolean;
  off?: boolean;
  fade?: number;
  blend?: BlendMode;
}

const stays = (next?: Cue) => !next || Boolean(next.jump || (next.hide && !next.off));

export interface PerformOptions {
  groundAt?: (x: number, z: number) => number;
  fade?: number;
  blend?: BlendMode;
  turn?: number;
  seed?: number;
  quiet?: boolean;
  feet?: Feet;
  natural?: boolean;
}

export interface ActFacts {
  duration: number;
  speed: number;
  heading: number;
  once: boolean;
  turned: number;
  carried: number;
  rise: number;
}

type Twist = { times: ArrayLike<number>; yaws: Float32Array };
const NO_TWIST: Twist = { times: [0], yaws: new Float32Array(1) };
const TAKES_OUT_TURN = THREE.MathUtils.degToRad(15);
const UPRIGHT = Math.PI / 4;
type Carry = { times: ArrayLike<number>; offsets: Float32Array };
const NO_CARRY: Carry = { times: [0], offsets: new Float32Array(2) };
const CARRIES = 0.1;
const LOOP_TURN = 15;
const LOOP_RISE = 0.1;
const UP = new THREE.Vector3(0, 1, 0);

function canonicalValue(val: unknown): unknown {
  if (val === undefined) return undefined;
  if (val === null || typeof val !== "object") return val;
  if (val instanceof THREE.Color) return `#${val.getHexString()}`;
  if (Array.isArray(val)) return val.map(canonicalValue);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(val as Record<string, unknown>).sort()) {
    const v = canonicalValue((val as Record<string, unknown>)[k]);
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function canonicalLookKey(look: PersonLook): string {
  const normalized: Record<string, unknown> = {
    mannequin: Boolean(look.mannequin),
    leanFace: look.leanFace !== false,
    eagerMorphs: Boolean(look.eagerMorphs),
    faceGloss: Boolean(look.faceGloss),
    dedupTextures: look.dedupTextures !== false,
  };
  if (look.mannequinColor !== undefined) normalized.mannequinColor = canonicalValue(look.mannequinColor);
  if (look.hair !== undefined) normalized.hair = canonicalValue(look.hair);
  if (look.dye !== undefined && Object.keys(look.dye).length > 0) normalized.dye = canonicalValue(look.dye);
  if (look.cutoutMode !== undefined) normalized.cutoutMode = look.cutoutMode;
  if (look.realism !== undefined && look.realism !== true) normalized.realism = canonicalValue(look.realism);
  if (look.maxTextureSize !== undefined) normalized.maxTextureSize = look.maxTextureSize;
  return JSON.stringify(canonicalValue(normalized));
}

function cloneMaterialsForVariant(root: THREE.Object3D, isolateTextures: boolean): void {
  const cloned = new Map<THREE.Material, THREE.Material>();
  const clonedTextures = new Map<THREE.Texture, THREE.Texture>();
  const mapMat = (m: THREE.Material): THREE.Material => {
    let next = cloned.get(m);
    if (!next) {
      next = m.clone();
      stripSharedUserData(next);
      if (isolateTextures) {
        const rec = next as unknown as Record<string, unknown>;
        for (const [slot, val] of Object.entries(rec)) {
          if (
            val instanceof THREE.Texture &&
            !(val instanceof THREE.DataTexture) &&
            !(val instanceof THREE.CompressedTexture) &&
            !(val as THREE.Texture & { isRenderTargetTexture?: boolean }).isRenderTargetTexture
          ) {
            let texCopy = clonedTextures.get(val);
            if (!texCopy) {
              texCopy = val.clone();
              stripSharedUserData(texCopy);
              clonedTextures.set(val, texCopy);
            }
            rec[slot] = texCopy;
          }
        }
      }
      cloned.set(m, next);
    }
    return next;
  };
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.material = Array.isArray(obj.material) ? obj.material.map(mapMat) : mapMat(obj.material);
  });
}

interface CachedPersonEntry {
  promise: Promise<THREE.Object3D>;
  scene?: THREE.Object3D;
  evicted?: boolean;
  waiters: number;
  evictedGroup?: SharedCloneOwnership;
  evictedSentinel?: THREE.Object3D;
}

const basePeople = new Map<string, CachedPersonEntry>();
const people = new Map<string, CachedPersonEntry>();
const activeEvictedScenes = new Set<THREE.Object3D>();

function collectRemainingResolvedScenes(): THREE.Object3D[] {
  const scenes: THREE.Object3D[] = [];
  for (const entry of basePeople.values()) {
    if (entry.scene) scenes.push(entry.scene);
  }
  for (const entry of people.values()) {
    if (entry.scene) scenes.push(entry.scene);
  }
  for (const scene of activeEvictedScenes) {
    scenes.push(scene);
  }
  return scenes;
}

function attachEvictedPersonOwnership(
  entry: CachedPersonEntry,
  scene: THREE.Object3D,
  baseGroup?: SharedCloneOwnership,
): void {
  if (entry.evictedGroup) return;
  markSharedCacheAssets(scene);
  activeEvictedScenes.add(scene);
  const sentinel = new THREE.Object3D();
  entry.evictedSentinel = sentinel;
  const baseHolder = baseGroup ? new THREE.Object3D() : undefined;
  if (baseGroup && baseHolder) {
    joinCloneOwnership(baseGroup, baseHolder);
  }
  entry.evictedGroup = attachCloneOwnership(sentinel, () => {
    activeEvictedScenes.delete(scene);
    disposeCachedPersonScenes([scene], collectRemainingResolvedScenes());
    if (baseHolder) releaseCloneOwnership(baseHolder);
  });
}

function releaseEntryWaiter(entry: CachedPersonEntry): void {
  entry.waiters--;
  if (entry.waiters === 0 && entry.evictedSentinel) {
    const sentinel = entry.evictedSentinel;
    entry.evictedSentinel = undefined;
    releaseCloneOwnership(sentinel);
  }
}

function disposeEvictedPersonEntries(evicted: readonly CachedPersonEntry[]): void {
  const resolved: THREE.Object3D[] = [];
  for (const entry of evicted) {
    if (!entry.scene) continue;
    if (entry.waiters > 0) {
      attachEvictedPersonOwnership(entry, entry.scene);
    } else {
      resolved.push(entry.scene);
    }
  }
  if (resolved.length > 0) {
    disposeCachedPersonScenes(resolved, collectRemainingResolvedScenes());
  }
}

function getOrCreateBaseEntry(url: string): CachedPersonEntry {
  let entry = basePeople.get(url);
  if (!entry) {
    const nextEntry: CachedPersonEntry = {
      promise: null as unknown as Promise<THREE.Object3D>,
      waiters: 0,
    };
    nextEntry.promise = loadRawPersonScene(url)
      .then((scene) => {
        if (!nextEntry.evicted) {
          dedupPersonTextures(scene, `${url}|full`);
          markSharedCacheAssets(scene);
          nextEntry.scene = scene;
        } else if (nextEntry.waiters <= 0) {
          disposeCachedPersonScenes([scene], collectRemainingResolvedScenes());
        } else {
          attachEvictedPersonOwnership(nextEntry, scene);
        }
        return scene;
      })
      .catch((e) => {
        if (basePeople.get(url) === nextEntry) basePeople.delete(url);
        throw e;
      });
    basePeople.set(url, nextEntry);
    entry = nextEntry;
  }
  return entry;
}

export async function castPerson(url: string, look: PersonLook = {}): Promise<Performer> {
  const key = `${url}|${canonicalLookKey(look)}`;
  let entry = people.get(key);
  if (!entry) {
    const mannequin = Boolean(look.mannequin);
    const capped = look.maxTextureSize !== undefined;
    const directRaw = (mannequin || capped) && !basePeople.has(url);
    const nextEntry: CachedPersonEntry = {
      promise: null as unknown as Promise<THREE.Object3D>,
      waiters: 0,
    };
    const baseEntry = directRaw ? undefined : getOrCreateBaseEntry(url);
    if (baseEntry) baseEntry.waiters++;
    nextEntry.promise = (async () => {
      let loaded: THREE.Object3D | undefined;
      let variant: THREE.Object3D | undefined;
      try {
        loaded = await (baseEntry ? baseEntry.promise : loadRawPersonScene(url));
        variant = directRaw ? loaded : clone(loaded);
        if (!directRaw) dedupActorSkeletons(variant);
        if (!directRaw) cloneMaterialsForVariant(variant, capped);
        const dedup = look.dedupTextures !== false;
        const bucketKey = mannequin
          ? `${url}|mannequin|${look.maxTextureSize ?? "full"}`
          : `${url}|${look.maxTextureSize ?? "full"}`;
        if (dedup && capped && !mannequin && !nextEntry.evicted) {
          dedupPersonTextures(variant, bucketKey, undefined, { readOnly: true });
        }
        dressPerson(variant, look);
        if (!nextEntry.evicted) {
          if (dedup && (capped || mannequin)) {
            dedupPersonTextures(variant, bucketKey, undefined, { visibleOnly: mannequin });
          }
          markSharedCacheAssets(variant);
          nextEntry.scene = variant;
        } else if (nextEntry.waiters <= 0) {
          const keep = collectRemainingResolvedScenes();
          if (!directRaw && loaded) keep.push(loaded);
          disposeCachedPersonScenes([variant], keep);
        } else {
          attachEvictedPersonOwnership(nextEntry, variant, baseEntry?.evictedGroup);
        }
        return variant;
      } catch (e) {
        if (variant) {
          const keep = collectRemainingResolvedScenes();
          if (!directRaw && loaded) keep.push(loaded);
          disposeCachedPersonScenes([variant], keep);
        }
        if (people.get(key) === nextEntry) people.delete(key);
        throw e;
      } finally {
        if (baseEntry) releaseEntryWaiter(baseEntry);
      }
    })();
    people.set(key, nextEntry);
    entry = nextEntry;
  }
  entry.waiters++;
  let actor: Performer | undefined;
  try {
    const variant = await entry.promise;
    actor = clone(variant);
    dedupActorSkeletons(actor);
    cloneRealisticEyes(variant, actor, { cloneMaterials: true });
    if (entry.evictedGroup) joinCloneOwnership(entry.evictedGroup, actor);
    return actor;
  } catch (err) {
    if (actor) disposePersonClone(actor);
    throw err;
  } finally {
    releaseEntryWaiter(entry);
  }
}

export function releasePeople(url?: string): void {
  const evicted: CachedPersonEntry[] = [];
  if (url === undefined) {
    for (const entry of basePeople.values()) {
      entry.evicted = true;
      evicted.push(entry);
    }
    for (const entry of people.values()) {
      entry.evicted = true;
      evicted.push(entry);
    }
    basePeople.clear();
    people.clear();
    clearSharedPersonTextures();
    releaseGltfAssets();
  } else {
    const baseEntry = basePeople.get(url);
    if (baseEntry) {
      baseEntry.evicted = true;
      evicted.push(baseEntry);
      basePeople.delete(url);
    }
    const prefix = `${url}|`;
    for (const [key, entry] of people.entries()) {
      if (key.startsWith(prefix)) {
        entry.evicted = true;
        evicted.push(entry);
        people.delete(key);
      }
    }
    clearSharedPersonTextures(url);
    evictGltfAsset(url);
  }

  if (evicted.length > 0) {
    disposeEvictedPersonEntries(evicted);
  }
}

const libraries = new Map<string, Promise<MotionLibrary>>();
export const motionLibrary = (url: string) => {
  if (!libraries.has(url)) {
    const pending = loadMotions(url).catch((e) => {
      if (libraries.get(url) === pending) libraries.delete(url);
      throw e;
    });
    libraries.set(url, pending);
  }
  return libraries.get(url)!;
};

export function releaseMotionLibraries(): void {
  libraries.clear();
}

const smooth = (edge: number, x: number) =>
  edge <= 0 ? 1 : THREE.MathUtils.smoothstep(x, 0, edge);
const SPIN = Math.PI / 4;
const ON_THE_SPOT = 0.01;
const turnTo = (a: number, b: number, u: number) =>
  a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * u;

function playFrom(
  clip: THREE.AnimationClip,
  from: number,
  to: number | undefined,
  rate: number,
  name: string,
) {
  if (!Number.isFinite(rate) || rate <= 0)
    throw new Error(`act ${name}: rate must be positive, got ${rate}`);
  if (!Number.isFinite(from) || from < 0 || (from > 0 && from >= clip.duration))
    throw new Error(
      `act ${name}: from (${from} s) must be at least 0 and less than clip duration (${clip.duration.toFixed(2)} s)`,
    );
  if (to !== undefined && (!Number.isFinite(to) || to <= from))
    throw new Error(`act ${name}: to (${to} s) must be greater than from (${from} s)`);
  const end = to === undefined ? clip.duration : Math.min(to, clip.duration);
  if (!from && end === clip.duration && rate === 1) return clip;
  for (const track of clip.tracks)
    track
      .trim(from, end)
      .shift(-from)
      .scale(1 / rate);
  return clip.resetDuration();
}

function centerStart(
  clip: THREE.AnimationClip,
  personFromParent: THREE.Matrix4,
  toPerson: THREE.Matrix3,
) {
  const track = clip.tracks.find((t) => t.name === `${HIPS}.position`);
  if (!track || track.values.length < 3) return;
  const v = track.values;
  const start = new THREE.Vector3().fromArray(v, 0).applyMatrix4(personFromParent);
  if (!start.x && !start.z) return;
  const shift = new THREE.Vector3(start.x, 0, start.z).applyMatrix3(toPerson.clone().invert());
  for (let f = 0; f < v.length; f += 3) {
    v[f]! -= shift.x;
    v[f + 1]! -= shift.y;
    v[f + 2]! -= shift.z;
  }
}

function wholeClipOf(person: THREE.Object3D, spec: ActSpec, name: string) {
  if (spec.motion instanceof THREE.AnimationClip) return spec.motion.clone();
  const lib = spec.motion;
  const source = spec.clip ? lib.clips.find((c) => c.name === spec.clip) : lib.clips[0];
  if (!source)
    throw new Error(
      `act ${name}: no clip ${spec.clip}; there are ${lib.clips.map((c) => c.name).join(", ")}`,
    );
  return motionFor(person, source, lib.source, lib.rig);
}

function takeOutTravel(clip: THREE.AnimationClip, toPerson: THREE.Matrix3, climbs: boolean) {
  const track = clip.tracks.find((t) => t.name === `${HIPS}.position`);
  if (!track || track.values.length < 6) return new THREE.Vector3();
  const v = track.values;
  const n = v.length / 3;
  const drift = new THREE.Vector3(
    v[(n - 1) * 3]! - v[0]!,
    v[(n - 1) * 3 + 1]! - v[1]!,
    v[(n - 1) * 3 + 2]! - v[2]!,
  );
  const travel = drift.clone().applyMatrix3(toPerson);
  if (!climbs && Math.hypot(travel.x, travel.z) < 0.05) return new THREE.Vector3();
  const taken = new THREE.Vector3(travel.x, climbs ? travel.y : 0, travel.z);
  const strip = taken.clone().applyMatrix3(toPerson.clone().invert());
  for (let f = 1; f < n; f++)
    for (let c = 0; c < 3; c++) v[f * 3 + c]! -= (strip.getComponent(c) * f) / (n - 1);
  return taken;
}

function measureTurn(clip: THREE.AnimationClip, toPerson: THREE.Matrix3) {
  const track = clip.tracks.find((t) => t.name === `${HIPS}.quaternion`);
  if (!track || track.values.length < 4) return null;
  const up = new THREE.Vector3(0, 1, 0).applyMatrix3(toPerson.clone().invert()).normalize();
  const v = track.values;
  const first = new THREE.Quaternion().fromArray(v, 0).invert();
  const delta = new THREE.Quaternion();
  const yaws = new Float32Array(track.times.length);
  for (let f = 0; f < yaws.length; f++) {
    delta.fromArray(v, f * 4).multiply(first);
    const yaw = 2 * Math.atan2(delta.x * up.x + delta.y * up.y + delta.z * up.z, delta.w);
    const last = f ? yaws[f - 1]! : 0;
    yaws[f] = last + Math.atan2(Math.sin(yaw - last), Math.cos(yaw - last));
  }
  delta.fromArray(v, v.length - 4).multiply(first);
  const endsUpright = up.clone().applyQuaternion(delta).angleTo(up) < UPRIGHT;
  if (!endsUpright || Math.abs(yaws.at(-1)!) < TAKES_OUT_TURN) return null;
  return { track, up, yaws };
}

function takeOutTurn(
  clip: THREE.AnimationClip,
  toPerson: THREE.Matrix3,
  pivot: THREE.Vector3,
): Twist {
  const turn = measureTurn(clip, toPerson);
  if (!turn) return NO_TWIST;
  const { track, up, yaws } = turn;
  const v = track.values;
  const q = new THREE.Quaternion();
  const delta = new THREE.Quaternion();
  for (let f = 0; f < yaws.length; f++)
    q.setFromAxisAngle(up, -yaws[f]!)
      .multiply(delta.fromArray(v, f * 4))
      .toArray(v, f * 4);
  const twist = { times: track.times, yaws };
  const place = clip.tracks.find((t) => t.name === `${HIPS}.position`);
  const p = new THREE.Vector3();
  if (place)
    for (let f = 0; f < place.times.length; f++)
      p.fromArray(place.values, f * 3)
        .sub(pivot)
        .applyAxisAngle(up, -twistAt(twist, place.times[f]!))
        .add(pivot)
        .toArray(place.values, f * 3);
  return twist;
}

const keyAt = (times: ArrayLike<number>, t: number): [number, number] => {
  if (t <= times[0]!) return [0, 0];
  const i = Array.prototype.findLastIndex.call(times, (k: number) => k <= t);
  if (i >= times.length - 1) return [times.length - 1, 0];
  return [i, (t - times[i]!) / Math.max(times[i + 1]! - times[i]!, 1e-6)];
};
const valueAt = (
  times: ArrayLike<number>,
  values: Float32Array,
  size: number,
  k: number,
  t: number,
) => {
  const [i, u] = keyAt(times, t);
  const a = values[i * size + k]!;
  return u ? a + (values[(i + 1) * size + k]! - a) * u : a;
};
const twistAt = ({ times, yaws }: Twist, t: number) => valueAt(times, yaws, 1, 0, t);
const carryAt = ({ times, offsets }: Carry, t: number, out: THREE.Vector3) =>
  out.set(valueAt(times, offsets, 2, 0, t), 0, valueAt(times, offsets, 2, 1, t));

function takeOutCarry(clip: THREE.AnimationClip, toPerson: THREE.Matrix3): Carry {
  const track = clip.tracks.find((t) => t.name === `${HIPS}.position`);
  if (!track) return NO_CARRY;
  const v = track.values;
  const n = v.length / 3;
  const start = new THREE.Vector3().fromArray(v, 0);
  const d = new THREE.Vector3();
  const offsets = new Float32Array(n * 2);
  for (let f = 0; f < n; f++) {
    d.fromArray(v, f * 3)
      .sub(start)
      .applyMatrix3(toPerson);
    offsets[f * 2] = d.x;
    offsets[f * 2 + 1] = d.z;
  }
  if (Math.hypot(offsets[n * 2 - 2]!, offsets[n * 2 - 1]!) < CARRIES) return NO_CARRY;
  const fromPerson = toPerson.clone().invert();
  for (let f = 0; f < n; f++) {
    d.set(offsets[f * 2]!, 0, offsets[f * 2 + 1]!).applyMatrix3(fromPerson);
    for (let c = 0; c < 3; c++) v[f * 3 + c]! -= d.getComponent(c);
  }
  return { times: track.times, offsets };
}

function loopGap(clip: THREE.AnimationClip, toPerson: THREE.Matrix3) {
  const turned = Math.max(
    0,
    ...clip.tracks
      .filter((t) => t.name.endsWith(".quaternion"))
      .map((t) =>
        new THREE.Quaternion()
          .fromArray(t.values, 0)
          .angleTo(new THREE.Quaternion().fromArray(t.values, t.values.length - 4)),
      ),
  );
  const place = clip.tracks.find((t) => t.name === `${HIPS}.position`);
  const rise = place
    ? new THREE.Vector3()
        .fromArray(place.values, place.values.length - 3)
        .sub(new THREE.Vector3().fromArray(place.values, 0))
        .applyMatrix3(toPerson).y
    : 0;
  return { degrees: THREE.MathUtils.radToDeg(turned), rise };
}

function interpolantFor(track: THREE.KeyframeTrack): THREE.Interpolant {
  const custom = (
    track as THREE.KeyframeTrack & { createInterpolant?: () => THREE.Interpolant }
  ).createInterpolant?.();
  if (custom) return custom;
  const mode = track.getInterpolation();
  if (mode === THREE.InterpolateDiscrete) return track.InterpolantFactoryMethodDiscrete();
  if (mode === THREE.InterpolateSmooth) return track.InterpolantFactoryMethodSmooth();
  if (mode === THREE.InterpolateBezier) return track.InterpolantFactoryMethodBezier();
  return track.InterpolantFactoryMethodLinear();
}

export interface Footfall {
  t: number;
  foot: "L" | "R";
  at: [number, number, number];
}
const FOOTFALL_HZ = 60;
const FOOTFALL_LIFT = 0.06;
const FOOTFALL_DOWN = 0.03;
const SWINGS_PAST = 0.3;
const SWITCH_DT = 1 / 60;

const backToRest = (node: THREE.Object3D) => {
  const rest = node.userData.performRest as number[] | undefined;
  if (rest) {
    node.position.fromArray(rest, 0);
    node.quaternion.fromArray(rest, 3);
  }
  for (const child of node.children) if (!child.userData.performs) backToRest(child);
};

export function perform(
  person: Performer,
  acts: Record<string, ActSpec>,
  timeline: (Cue | (Beat & { act?: undefined }))[],
  options: PerformOptions = {},
) {
  const { groundAt, fade = 0.25, blend = "dead", turn = 0.35, seed = 0, quiet = false } = options;
  const natural = options.natural !== false;
  const asDrawn = (name: string) => !natural || acts[name]!.natural === false;
  const plants = (name: string) =>
    natural && options.feet !== "clip" && acts[name]!.feet !== "clip" && !dancing.has(name);
  const dancing = new Set<string>();
  const relaxed = new Set<string>();
  const onCue = new Set<string>();
  const still = new Set<string>();
  const drivenFace = new Map<string, Set<string> | null>();
  const drawnLids = new Map<string, NonNullable<ReturnType<typeof clipLids>>>();
  if (!Number.isFinite(fade) || fade < 0)
    throw new Error(`perform: fade must be a non-negative finite number, got ${fade}`);
  const cues = timeline.filter((c): c is Cue => c.act !== undefined);
  if (!cues.length) throw new Error("perform needs at least one cue");
  for (const cue of cues) {
    if (!acts[cue.act])
      throw new Error(
        `cue at ${cue.t} s plays act ${cue.act}; the acts are ${Object.keys(acts).join(", ")}`,
      );
    if (cue.fade !== undefined && (!Number.isFinite(cue.fade) || cue.fade < 0))
      throw new Error(
        `cue at ${cue.t} s: fade must be a non-negative finite number, got ${cue.fade}`,
      );
  }
  const actWarnings: string[] = [];
  for (let i = 1; i < cues.length; i++) {
    const prev = cues[i - 1]!;
    const cur = cues[i]!;
    if (cur.t < prev.t)
      actWarnings.push(
        `cue "${cur.act}" at ${cur.t} s lands before previous "${prev.act}" at ${prev.t} s — check cue timing/order`,
      );
  }
  const sorted = cues
    .map((c) => ({ ...c, hide: c.hide || c.off, fade: c.jump ? (c.fade ?? 0) : c.fade }))
    .sort((a, b) => a.t - b.t);
  const placeOf = (at: Place) =>
    at.length === 3
      ? new THREE.Vector3(...at)
      : new THREE.Vector3(at[0], groundAt?.(at[0], at[1]) ?? 0, at[1]);
  const movingActs = new Set<string>();
  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i]!;
    const next = sorted[i + 1];
    if (cur.hide || stays(next)) continue;
    const fromP = placeOf(cur.at);
    const toP = placeOf(next!.at);
    if (Math.hypot(toP.x - fromP.x, toP.z - fromP.z) >= 0.01) {
      movingActs.add(cur.act);
    }
  }

  backToRest(person);
  person.updateMatrixWorld(true);
  const hips = person.getObjectByName(HIPS);
  if (!hips?.parent) throw new Error(`perform needs a person with a ${HIPS} bone`);
  const personFromParent = person.matrixWorld.clone().invert().multiply(hips.parent.matrixWorld);
  const toPerson = new THREE.Matrix3().setFromMatrix4(personFromParent);
  const personOrigin = new THREE.Vector3().applyMatrix4(personFromParent.clone().invert());

  type TrackSampler = {
    boneIndex: number;
    kind: "pos" | "quat";
    interpolant: THREE.Interpolant;
  };
  const animatedBones: THREE.Object3D[] = [];
  const boneIndexMap = new Map<THREE.Object3D, number>();
  const actSamplers = new Map<string, TrackSampler[]>();
  const extraClips = new Map<string, THREE.AnimationClip>();
  const facts: Record<string, ActFacts> = {};
  const twists: Record<string, Twist> = {};
  const carries: Record<string, Carry> = {};
  for (const name of new Set(sorted.map((c) => c.act))) {
    const spec = acts[name]!;
    if (spec.speed !== undefined) {
      if (!Number.isFinite(spec.speed) || spec.speed <= 0)
        throw new Error(`act ${name}: speed must be positive, got ${spec.speed}`);
      if (spec.once) throw new Error(`act ${name}: speed is only for looping acts, not once: true`);
    }
    const whole = wholeClipOf(person, spec, name);
    const turns = Boolean(spec.once && measureTurn(whole, toPerson));
    const clip = playFrom(whole, spec.from ?? 0, spec.to, spec.rate ?? 1, name);
    centerStart(clip, personFromParent, toPerson);
    if (!asDrawn(name)) {
      if (SQUARE_STANCE_CLIPS.has(clip.name.split("+")[0]!))
        standSquarely(person, clip, personFromParent);
      if (RELAXED_HAND_CLIPS.has(clip.name.split("+").at(-1)!)) relaxed.add(name);
    }
    const source = spec.motion instanceof THREE.AnimationClip ? undefined : spec.motion.file;
    const names = [name, spec.clip, clip.name, source?.split("/").at(-1)];
    if (asDrawn(name) || (spec.sync ?? isDrill(...names))) onCue.add(name);
    if (isDance(...names)) dancing.add(name);
    if (!(spec.blink ?? !soundsStill(...names))) still.add(name);
    const gap = loopGap(clip, toPerson);
    const climbs =
      !spec.once && !asDrawn(name) && gap.degrees < LOOP_TURN && Math.abs(gap.rise) >= LOOP_RISE;
    if (
      !quiet &&
      !spec.quiet &&
      !spec.once &&
      clip.duration >= 0.1 &&
      (gap.degrees >= LOOP_TURN || (Math.abs(gap.rise) >= LOOP_RISE && asDrawn(name)))
    )
      actWarnings.push(
        `act ${name}: its clip ends ${gap.degrees.toFixed(0)}° turned and ${Math.abs(gap.rise).toFixed(2)} m ${gap.rise < 0 ? "lower" : "higher"} than it starts, so every loop snaps back: give it once: true`,
      );
    const travel = spec.once ? new THREE.Vector3() : takeOutTravel(clip, toPerson, climbs);
    twists[name] = turns ? takeOutTurn(clip, toPerson, personOrigin) : NO_TWIST;
    carries[name] = spec.once ? takeOutCarry(clip, toPerson) : NO_CARRY;
    const horiz = Math.hypot(travel.x, travel.z);
    const size = natural ? person.scale.x : 1;
    const paceOf = natural ? measureInPlaceLocomotionPace : measureClassicPace;
    const measuredSpeed =
      clip.duration > 0 ? ((climbs ? travel.length() : horiz) / clip.duration) * size : 0;
    const loco = !spec.once && clip.duration > 0 && movingActs.has(name);
    const footSpeed =
      loco && measuredSpeed < TRAVELS && (spec.speed === undefined || !(quiet || spec.quiet))
        ? paceOf(person, clip) * size
        : 0;
    const clipPace = measuredSpeed >= TRAVELS ? measuredSpeed : footSpeed;
    const rate = spec.rate ?? 1;
    if (
      loco &&
      !quiet &&
      !spec.quiet &&
      natural &&
      spec.speed !== undefined &&
      clipPace > 0 &&
      Math.abs(spec.speed * rate - clipPace) > clipPace * PACE_OFF
    )
      actWarnings.push(
        `act ${name}: speed ${spec.speed} slides the feet, this clip's true pace is ${(clipPace / rate).toFixed(2)} m/s: leave speed out, and for a slower path use a slower clip, not a stretched one`,
      );
    facts[name] = {
      duration: clip.duration,
      speed:
        spec.speed !== undefined
          ? spec.speed * rate
          : footSpeed > 0
            ? footSpeed
            : measuredSpeed,
      heading:
        clip.duration > 0 && (horiz / clip.duration) * size >= TRAVELS ? Math.atan2(travel.x, travel.z) : 0,
      once: Boolean(spec.once),
      turned: twists[name].yaws.at(-1)!,
      carried: carryAt(carries[name], clip.duration, new THREE.Vector3()).length(),
      rise: climbs ? travel.y * size : 0,
    };
    const samplers: TrackSampler[] = [];
    const extraTracks: THREE.KeyframeTrack[] = [];
    let needsMorphHydration = false;
    for (const track of clip.tracks) {
      if (!track.times.length) continue;
      const parsed = THREE.PropertyBinding.parseTrackName(track.name);
      if (
        parsed.objectName === undefined &&
        parsed.propertyIndex === undefined &&
        (parsed.propertyName === "position" || parsed.propertyName === "quaternion")
      ) {
        const node = THREE.PropertyBinding.findNode(person, parsed.nodeName);
        const interpolant = interpolantFor(track);
        const expectedSize = parsed.propertyName === "position" ? 3 : 4;
        if (node instanceof THREE.Object3D && interpolant.valueSize === expectedSize) {
          let boneIndex = boneIndexMap.get(node);
          if (boneIndex === undefined) {
            boneIndex = animatedBones.length;
            boneIndexMap.set(node, boneIndex);
            animatedBones.push(node);
          }
          samplers.push({
            boneIndex,
            kind: parsed.propertyName === "position" ? "pos" : "quat",
            interpolant,
          });
          continue;
        }
      }
      if (parsed.propertyName === "morphTargetInfluences") {
        needsMorphHydration = true;
      }
      extraTracks.push(track);
    }
    if (needsMorphHydration) {
      ensureFaceMorphs(person);
      for (let tIdx = 0; tIdx < extraTracks.length; tIdx++) {
        const tr = extraTracks[tIdx]!;
        const parsed = THREE.PropertyBinding.parseTrackName(tr.name);
        if (parsed.propertyName !== "morphTargetInfluences" || !parsed.nodeName) continue;
        const target = THREE.PropertyBinding.findNode(person, parsed.nodeName) as
          | THREE.Mesh
          | undefined;
        const hasMorphs = Boolean(target && target.morphTargetInfluences?.length);
        if (!hasMorphs) {
          const splitName = `${parsed.nodeName}__morph`;
          const splitNode = THREE.PropertyBinding.findNode(person, splitName) as
            | THREE.Mesh
            | undefined;
          if (splitNode && splitNode.morphTargetInfluences?.length) {
            const remapped = tr.clone();
            const prefix = `${parsed.nodeName}.`;
            remapped.name = tr.name.startsWith(prefix)
              ? `${splitName}.${tr.name.slice(prefix.length)}`
              : tr.name.replace(parsed.nodeName, splitName);
            extraTracks[tIdx] = remapped;
          }
        }
      }
    }
    actSamplers.set(name, samplers);
    const shapes = extraTracks
      .map((tr) => THREE.PropertyBinding.parseTrackName(tr.name))
      .filter((tr) => tr.propertyName === "morphTargetInfluences")
      .map((tr) => tr.propertyIndex);
    if (shapes.length)
      drivenFace.set(name, shapes.every((s) => s && !/^\d+$/.test(s)) ? new Set(shapes) : null);
    if (extraTracks.length > 0) {
      const extra = new THREE.AnimationClip(clip.name, clip.duration, extraTracks);
      extraClips.set(name, extra);
      const lids = clipLids(person, extra);
      if (lids) drawnLids.set(name, lids);
    }
  }
  const actingFor = () =>
    createActing({
      person,
      quiet,
      cues: [...timeline].sort((a, b) => a.t - b.t),
      acts: new Map(
        [...actSamplers.keys()].map((name) => {
          const spec = acts[name]!;
          const file = spec.motion instanceof THREE.AnimationClip ? spec.motion.name : spec.motion.file;
          return [
            name,
            {
              names: [name, spec.clip, file?.split("/").at(-1)],
              asDrawn: asDrawn(name),
              driven: drivenFace.get(name),
              duration: facts[name]!.duration,
            },
          ];
        }),
      ),
      pose: (name, time) => {
        applyPose(animatedBones, restPose);
        for (const sampler of actSamplers.get(name) ?? []) {
          const v = sampler.interpolant.evaluate(time);
          const bone = animatedBones[sampler.boneIndex]!;
          if (sampler.kind === "pos") bone.position.fromArray(v);
          else bone.quaternion.fromArray(v);
        }
      },
      still: (name) => still.has(name),
      seed: options.seed === undefined ? own : phase,
      groundAt,
    });
  const legBones = [...actSamplers.keys()].some(plants) ? findLegs(person) : null;
  const start = sorted[0]!.at;
  const own = natural ? personPhase(person, start[0], start.at(-1)!) : 0;
  const phase = seed ? THREE.MathUtils.euclideanModulo(seed * 0.618034, 1) : 0;
  const hands = relaxed.size ? relaxedHands(person, own) : null;
  const legChain = legBones?.flatMap((leg) => [leg.upper, leg.lower, leg.foot]) ?? [];
  const ground = [...actSamplers.keys()].some((name) => !asDrawn(name)) ? createGroundRest(person) : null;
  const acting = natural ? actingFor() : null;
  const trunk = natural
    ? [...TRUNK.flatMap((name) => person.getObjectByName(`mixamorig${name}`) ?? []), hips]
    : [];
  for (const bone of [
    hips,
    ...legChain,
    ...(hands?.bones ?? []),
    ...(ground?.bones ?? []),
    ...(acting?.bones ?? []),
    ...trunk,
  ])
    if (!boneIndexMap.has(bone)) boneIndexMap.set(bone, animatedBones.push(bone) - 1);
  const sinkHips = hipsSinker(person, toPerson);
  const restPose = capturePose(animatedBones);
  for (const node of animatedBones)
    node.userData.performRest ??= [...node.position.toArray(), ...node.quaternion.toArray()];
  person.userData.performs = true;
  acting?.measure();
  const carriesLegs = new Set(legBones?.flatMap((leg) => [...leg.chain, leg.toe]) ?? []);
  const legIndices = new Set(
    animatedBones.flatMap((bone, index) => (carriesLegs.has(bone) ? [index] : [])),
  );
  const extraMixer = extraClips.size > 0 ? new THREE.AnimationMixer(person) : null;
  const extraActions = new Map<string, THREE.AnimationAction>();
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    acting?.dispose();
    forgetFace(person);
    extraMixer?.stopAllAction();
    extraMixer?.uncacheRoot(person);
    extraActions.clear();
  };
  try {
    if (extraMixer) {
      for (const [name, extraClip] of extraClips) {
        const action = extraMixer.clipAction(extraClip);
        action.play();
        action.weight = 0;
        extraActions.set(name, action);
      }
    }

  type Leg = {
    cue: Cue;
    from: THREE.Vector3;
    to: THREE.Vector3;
    end: number;
    played: number;
    walked: number;
    loopOrigin: number;
    length: number;
    yaw: number;
    fade: number;
    blend: BlendMode;
    stride: Stride;
    climb: ClimbStep | null;
    flight: Flight | null;
    own: number | null;
    baseYaw: number;
    swing: Swing | null;
    chain: Chain | null;
    turning: number;
  };
  const legs: Leg[] = [];
  let walked = 0;
  let yaw = sorted[0]!.yaw ?? 0;
  sorted.forEach((cue, i) => {
    const next = sorted[i + 1];
    const from = placeOf(cue.at);
    const to = cue.hide || stays(next) ? from : placeOf(next!.at);
    const length = from.distanceTo(to);
    const fact = facts[cue.act]!;
    const played = next ? Math.min(Math.max(0, next.t - cue.t), fact.duration) : fact.duration;
    let own: number | null = cue.yaw ?? null;
    if (own === null && !cue.hide && !fact.once && Math.hypot(to.x - from.x, to.z - from.z) > 0.01) {
      const back = fact.rise && isSheer(from, to) && (to.y - from.y) * fact.rise < 0;
      own = Math.atan2(to.x - from.x, to.z - from.z) - fact.heading + (back ? Math.PI : 0);
    }
    yaw = own ?? yaw;
    const prev = legs.at(-1);
    const loopOrigin =
      !cue.hide &&
      !cue.jump &&
      prev &&
      !prev.cue.hide &&
      prev.cue.act === cue.act &&
      !fact.once &&
      length === 0 &&
      prev.length === 0
        ? prev.loopOrigin
        : cue.t;
    legs.push({
      cue,
      from,
      to,
      end: next?.t ?? cue.t,
      played,
      walked,
      loopOrigin,
      length,
      yaw,
      fade: cue.fade ?? fade,
      blend: cue.blend ?? blend,
      stride: { from: 0, offset: asDrawn(cue.act) ? 0 : phase },
      climb: null,
      flight: null,
      own,
      baseYaw: yaw,
      swing: null,
      chain: null,
      turning: 0,
    });
    if (!cue.hide) {
      walked += length;
      yaw += twistAt(twists[cue.act]!, played);
    }
  });
  climbSteps(
    legs.map(({ cue, from, to }) => ({ act: cue.act, from, to })),
    (act) => (facts[act]!.rise ? facts[act]! : null),
  ).forEach((step, i) => (legs[i]!.climb = step));
  const jumpOf = createJumpReader(person, boneIndexMap, animatedBones);
  legs.forEach((leg) => {
    const { cue, from, to } = leg;
    if (cue.hide || !facts[cue.act]!.once || asDrawn(cue.act) || !leavesGround(from, to, groundAt)) return;
    const jump = jumpOf(cue.act, actSamplers.get(cue.act)!, facts[cue.act]!.duration, from.y - to.y);
    if (jump) leg.flight = flight(jump.air, jump.hips, from.y, to.y);
  });
  const twisted = (leg: Leg) => twistAt(twists[leg.cue.act]!, leg.played);
  const freeHeading = (leg: Leg) => Boolean(leg.chain) && leg.cue.yaw === undefined;
  const headingOf = (leg: Leg, t: number) =>
    freeHeading(leg) ? leg.chain!.walk.heading(t) - facts[leg.cue.act]!.heading : leg.yaw;
  const endYaw = (leg: Leg) => headingOf(leg, leg.end) + twisted(leg);
  const legAt = (t: number) =>
    Math.max(
      0,
      legs.findLastIndex((l) => l.cue.t <= t),
    );
  const aimOf = (leg: Leg) => headingOf(leg, Math.min(leg.end, leg.cue.t + (leg.turning || turn)));
  const facingAt = (i: number, t: number) => {
    const leg = legs[i]!;
    const before = legs[i - 1];
    const heading = headingOf(leg, t);
    const veered = wrap(heading - aimOf(leg));
    if (leg.swing) return swingFacing(leg.swing, t, veered);
    if (!before || before.cue.hide || leg.cue.jump || (acting && leg.fade === 0)) return heading;
    if (freeHeading(leg) && freeHeading(before) && before.chain === leg.chain) return heading;
    const into = Math.max(0, t - leg.cue.t);
    const turned = leg.turning
      ? THREE.MathUtils.smootherstep(into, 0, leg.turning)
      : smooth(turn, into);
    return turnTo(endYaw(before), aimOf(leg), turned) + veered * turned;
  };
  const turningAt = (t: number) => {
    const { swing } = legs[legAt(t)]!;
    return swing && { left: swing.to - swingFacing(swing, t), cue: swing.cue, looked: swing.looked };
  };
  const swingInto = (i: number, looked: boolean): Swing | null => {
    const leg = legs[i]!;
    const before = legs[i - 1];
    if (!before || before.cue.hide || leg.cue.hide || leg.fade === 0) return null;
    const heading = twisted(before);
    const reached = facingAt(i - 1, leg.cue.t) + heading;
    const cut = Math.abs(wrap(reached - endYaw(before))) > 1e-3;
    const steered = [before, leg].some((l) => Math.abs(wrap(l.yaw - l.baseYaw)) > 1e-3);
    if (!cut && !steered) return null;
    const goesOn = !leg.chain && !before.chain && Math.abs(wrap(leg.yaw - before.yaw)) < 1e-3;
    if (cut && !heading && before.swing && goesOn) return before.swing;
    return swingTo({
      facing: (t) => facingAt(i - 1, t),
      heading,
      target: aimOf(leg),
      cue: leg.cue.t,
      looked,
      onSpot: leg.length < ON_THE_SPOT,
      least: turn,
    });
  };
  const walkingAt = (t: number) => legs[legAt(t)]!.length >= ON_THE_SPOT;
  const settle = () => {
    if (!acting?.outdated()) return;
    let yaw = sorted[0]!.yaw ?? 0;
    legs.forEach((leg, i) => {
      const { cue } = leg;
      const fact = facts[cue.act]!;
      yaw = leg.own ?? yaw;
      const free = !cue.hide && cue.yaw === undefined && leg.length < ON_THE_SPOT && !fact.once;
      const aimed = free ? acting.bodyYaw(cue, leg.from, yaw, walkingAt) : null;
      leg.yaw = yaw = aimed ?? yaw;
      leg.swing = swingInto(i, aimed !== null && acting.looksAnew(cue.t));
      if (!cue.hide) yaw += twisted(leg);
    });
    plant?.replan();
    acting.settle();
  };
  const carriedTo = (leg: Leg, t: number, yaw: number, out: THREE.Vector3) =>
    carryAt(carries[leg.cue.act]!, t, out).applyAxisAngle(UP, yaw).add(leg.from);
  const fix = (n: number) => n.toFixed(2);
  const lateLanding = ({ cue, end, flight }: Leg) =>
    flight && !acts[cue.act]?.quiet && end > cue.t && cue.t + flight.landsAt > end + 0.05
      ? [
          `cue at ${cue.t} s: ${cue.act} lands ${fix(flight.landsAt)} s after it starts and the next cue comes ${fix(end - cue.t)} s after: give the fall its time`,
        ]
      : [];
  const paceWarnings = (leg: Leg, i: number) => {
    const { cue, length, end, played, yaw: facing } = leg;
    if (cue.hide || quiet || acts[cue.act]?.quiet) return [];
    const { speed: pace, once, carried, turned: clipTurn, rise } = facts[cue.act]!;
    const prev = i ? legs[i - 1] : undefined;
    const was = prev && !prev.cue.hide && !cue.jump ? endYaw(prev) : facing;
    const yawDelta = Math.abs(turnTo(was, facing, 1) - was);
    const spinWarning =
      yawDelta > SPIN && (!leg.turning || hurries(yawDelta, leg.turning))
        ? [
            `cue at ${cue.t} s: ${cue.act} turns ${THREE.MathUtils.radToDeg(yawDelta).toFixed(0)}° on the spot in ${fix(leg.turning || turn)} s, so the body spins on planted feet: give this cue a turn clip (real-asset shelf turn --type motion) or turn less than ${THREE.MathUtils.radToDeg(SPIN).toFixed(0)}°`,
          ]
        : [];
    if (once) {
      const spins = !carried && !clipTurn ? spinWarning : [];
      const next = legs[i + 1];
      if (!next || stays(next.cue)) return spins;
      if (!carried)
        return length < 0.01 || leg.flight
          ? spins
          : [
              ...spins,
              `cue at ${cue.t} s: ${cue.act} plays once on the spot but this cue covers ${fix(length)} m, so the body slides there: put the next cue at the same place and leave it with a clip that travels`,
            ];
      const stop = carriedTo(leg, played, endYaw(leg), new THREE.Vector3());
      if (Math.hypot(next.from.x - stop.x, next.from.z - stop.z) < CARRIES) return spins;
      const moved = Math.hypot(stop.x - leg.from.x, stop.z - leg.from.z);
      const place = `[${fix(stop.x)}, ${fix(stop.z)}]`;
      return [
        ...spins,
        `cue at ${cue.t} s: ${cue.act} carries the person ${fix(moved)} m, to ${place}: put the next cue there (at: ${place}) or the body jumps back there when the next cue starts`,
      ];
    }
    const travels = pace >= TRAVELS;
    const spins = !travels ? spinWarning : [];
    if (rise) {
      if (length < 0.01)
        return legs.some((l) => l.cue.act === cue.act && l.climb)
          ? []
          : [`cue at ${cue.t} s: ${cue.act} climbs ${fix(Math.abs(rise))} m a loop but no cue of it gives a height, so it climbs on the spot: give its cues [x, y, z]`];
      if (Math.abs(leg.to.y - leg.from.y) < 0.1 * length)
        return [`cue at ${cue.t} s: ${cue.act} climbs ${fix(Math.abs(rise))} m a loop but this cue stays level: give it [x, y, z] ends at the height it climbs to`];
      const down = (leg.to.y - leg.from.y) * rise < 0;
      if (down && !isSheer(leg.from, leg.to))
        return [`cue at ${cue.t} s: ${cue.act} climbs ${rise > 0 ? "up" : "down"} and this cue goes the other way: give it a clip that goes that way`];
    }
    if (travels && length < 0.01)
      return [
        `cue at ${cue.t} s: ${cue.act} travels ${fix(pace)} m/s but this cue stays at one place, so it walks on the spot: end on an act that stays put (an idle) or give the cue somewhere to go`,
      ];
    if (!travels && length >= 0.01)
      return [
        ...spins,
        `cue at ${cue.t} s: ${cue.act} stays on the spot but this cue covers ${fix(length)} m, so its feet slide: use a clip that travels (real-asset get without --in-place) or set speed: <m/s> on an in-place locomotion loop`,
      ];
    if (!travels) return spins;
    const walk = leg.chain?.walk;
    const speed = walk ? walk.cruise(cue.t) : length / Math.max(end - cue.t, 1e-6);
    if (speed > pace / 1.3 && speed < pace * 1.3) return [];
    const reached = walk ? `${fix(speed)} m/s at full speed` : `${fix(speed)} m/s`;
    return [
      `cue at ${cue.t} s: ${cue.act} covers ${fix(length)} m in ${fix(end - cue.t)} s (${reached}), its own pace is ${fix(pace)} m/s: give it ${fix(length / pace + (walk?.lost(cue.t) ?? 0))} s`,
    ];
  };
  const cueWarnings = () => legs.flatMap((leg, i) => [...lateLanding(leg), ...paceWarnings(leg, i)]);

  const step = options.seed === undefined ? own : phase;
  const offsetOf = ({ first, phase }: Chain) => {
    if (phase !== null) return phase;
    const head = legs[first]!;
    const { speed, duration } = facts[head.cue.act]!;
    return (head.walked - head.stride.from) / (speed * duration) + head.stride.offset;
  };
  const clipTime = (leg: Leg, t: number, u: number) => {
    const fact = facts[leg.cue.act]!;
    if (fact.duration <= 0) return 0;
    if (fact.once) {
      const elapsed = leg.flight ? leg.flight.time(t - leg.cue.t) : t - leg.cue.t;
      return THREE.MathUtils.clamp(elapsed, 0, Math.max(0, fact.duration - 1e-4));
    }
    if (leg.climb)
      return THREE.MathUtils.euclideanModulo(
        leg.climb.from + leg.length * u * leg.climb.perMetre,
        fact.duration,
      );
    if (leg.chain) {
      const { walk } = leg.chain;
      const cycles = leg.chain.stop?.cycles(t) ?? walk.cycles(t) + offsetOf(leg.chain);
      return THREE.MathUtils.euclideanModulo(cycles * fact.duration, fact.duration);
    }
    if (leg.length > 0 && fact.speed > 0)
      return THREE.MathUtils.euclideanModulo(
        (leg.walked - leg.stride.from + leg.length * u) / fact.speed +
          leg.stride.offset * fact.duration,
        fact.duration,
      );
    return THREE.MathUtils.euclideanModulo(
      t - leg.loopOrigin + (onCue.has(leg.cue.act) ? phase : step) * fact.duration,
      fact.duration,
    );
  };
  setOff(
    legs,
    step,
    ({ cue, length }) =>
      !cue.hide &&
      length > 0 &&
      !facts[cue.act]!.once &&
      !facts[cue.act]!.rise &&
      facts[cue.act]!.speed > 0 &&
      !onCue.has(cue.act),
  );
  const progress = (leg: Leg, t: number) =>
    leg.end > leg.cue.t ? THREE.MathUtils.clamp((t - leg.cue.t) / (leg.end - leg.cue.t), 0, 1) : 1;

  const sampleAct = (act: string, time: number, out: RigPose) => {
    out.pos.set(restPose.pos);
    out.quat.set(restPose.quat);
    const samplers = actSamplers.get(act)!;
    for (let s = 0; s < samplers.length; s++) {
      const sampler = samplers[s]!;
      const v = sampler.interpolant.evaluate(time);
      if (sampler.kind === "pos") {
        const p3 = sampler.boneIndex * 3;
        out.pos[p3] = v[0]!;
        out.pos[p3 + 1] = v[1]!;
        out.pos[p3 + 2] = v[2]!;
      } else {
        const q4 = sampler.boneIndex * 4;
        out.quat[q4] = v[0]!;
        out.quat[q4 + 1] = v[1]!;
        out.quat[q4 + 2] = v[2]!;
        out.quat[q4 + 3] = v[3]!;
      }
    }
  };

  const under = createRigPose(animatedBones.length);
  const sampleRawLegPose = (leg: Leg, t: number, out: RigPose) => {
    const clampedT = Math.max(t, leg.cue.t);
    sampleAct(leg.cue.act, clipTime(leg, clampedT, progress(leg, clampedT)), out);
    for (const { act, time, share, legs: below } of underOf(leg, clampedT)) {
      sampleAct(act, time, under);
      mixPose(out, under, share, { bones: legIndices, share: below });
    }
    if (leg.flight) sinkHips(out.pos, boneIndexMap.get(hips)!, leg.flight.clipFloor(clampedT - leg.cue.t));
  };

  const size = Math.abs(person.getWorldScale(new THREE.Vector3()).y);
  const shank = legBones ? legBones[0].lower.position.length() + legBones[0].foot.position.length() : 0;
  const unit = legBones?.[0].lower.getWorldScale(new THREE.Vector3()).y ?? 0;
  const legLength = shank * unit || 0.86 * size;
  const tempo = 1 + 0.15 * (((step * 13) % 1) * 2 - 1);
  const cuts = legs.flatMap((leg, i) => {
    const prev = legs[i - 1];
    return prev && (leg.fade <= 0 || leg.cue.hide || prev.cue.hide) ? [leg.cue.t] : [];
  });
  const plant =
    legBones &&
    createFootPlant({
      person,
      legs: legBones,
      indexOf: (node) => boneIndexMap.get(node) ?? -1,
      restPose,
      acts: new Map(
        [...actSamplers].map(([name, samplers]) => [
          name,
          {
            samplers,
            duration: facts[name]!.duration,
            once: facts[name]!.once,
            feet: plants(name),
          },
        ]),
      ),
      carried: (act, time, out) => {
        const yaw = twistAt(twists[act]!, time);
        carryAt(carries[act]!, time, out).applyAxisAngle(UP, yaw);
        return yaw;
      },
      spec: (t, here) => specAt(t, here),
      boundary: (leg) => boundaries[leg]!,
      cuts,
      start: sorted[0]!.t,
      natural,
      groundAt,
    });
  if (natural) {
    const drilled = legs.some((leg) => leg.length > 0.01 && onCue.has(leg.cue.act));
    const chains = walkChains(
      legs,
      (act) => ({ ...facts[act]!, asDrawn: asDrawn(act) || dancing.has(act) || facts[act]!.rise !== 0 }),
      (i) => endYaw(legs[i - 1]!),
      {
        leg: legLength,
        delay: drilled ? 0 : HESITATION * ((step * 7) % 1),
        tempo: drilled ? 1 : tempo,
        side: step > 0.5 ? 1 : -1,
      },
    );
    legs.forEach((leg, i) => (leg.chain = chains[i] ?? null));
  }
  function underOf(leg: Leg, t: number) {
    return standingUnder(leg.chain, t, (i) => {
      const other = legs[i]!;
      return { act: other.cue.act, time: clipTime(other, t, progress(other, t)) };
    });
  }

  const targetNowPose = createRigPose(animatedBones.length);
  const blendedPose = createRigPose(animatedBones.length);
  const head = person.getObjectByName("mixamorigHead") ?? null;
  const stands = new Set<string>();
  for (const name of natural ? actSamplers.keys() : []) {
    const leg = legs.find((l) => l.cue.act === name)!;
    sampleAct(name, clipTime(leg, leg.cue.t, 0), targetNowPose);
    applyPose(animatedBones, targetNowPose);
    if (rigPosture(person, hips, head, legLength / 0.86) === "stand") stands.add(name);
  }
  const upright = (leg: Leg) => Boolean(leg.chain) || stands.has(leg.cue.act);
  if (plant)
    planFootfalls(
      legs.map((leg) => leg.chain),
      {
        side: step > 0.5 ? 1 : 0,
        offset: offsetOf,
        strikes: (i) => plant.strikes(legs[i]!.cue.act),
        standing: (i, t) => {
          const { act } = legs[i]!.cue;
          const stands = plant.standing(act, clipTime(legs[i]!, t, progress(legs[i]!, t)));
          return { ...stands, plants: stands.plants && plants(act) };
        },
      },
      legLength,
    );
  type LegBoundary = {
    outgoing: BoundaryState;
    targetAtSwitch: RigPose;
  };
  const boundaries: (LegBoundary | null)[] = Array.from({ length: legs.length }, () => null);

  const evaluateLegPose = (legIndex: number, t: number, out: RigPose) => {
    const leg = legs[legIndex]!;
    const boundary = boundaries[legIndex];
    const into = Math.max(0, t - leg.cue.t);
    if (boundary && into < leg.fade) {
      sampleRawLegPose(leg, t, targetNowPose);
      blendRigPose(
        leg.blend,
        boundary.outgoing,
        boundary.targetAtSwitch,
        targetNowPose,
        into,
        leg.fade,
        out,
      );
      return;
    }
    sampleRawLegPose(leg, t, out);
  };

  if (animatedBones.length > 0) {
    const prevPose = createRigPose(animatedBones.length);
    const atPose = createRigPose(animatedBones.length);
    for (let i = 1; i < legs.length; i++) {
      const before = legs[i - 1]!;
      const leg = legs[i]!;
      if (before.cue.hide || leg.cue.hide || before.cue.act === leg.cue.act || leg.fade <= 0)
        continue;
      const span = leg.cue.t - before.cue.t;
      let outgoing: BoundaryState;
      if (span <= 1e-6 && boundaries[i - 1]) {
        outgoing = boundaries[i - 1]!.outgoing;
      } else {
        const dt = span > 1e-6 ? Math.min(SWITCH_DT, span) : 0;
        if (dt > 0) evaluateLegPose(i - 1, leg.cue.t - dt, prevPose);
        evaluateLegPose(i - 1, leg.cue.t, atPose);
        outgoing = computeBoundary(dt > 0 ? prevPose : atPose, atPose, dt);
      }
      const targetAtSwitch = createRigPose(animatedBones.length);
      sampleRawLegPose(leg, leg.cue.t, targetAtSwitch);
      boundaries[i] = { outgoing, targetAtSwitch };
    }
  }

  const fadedAcross = (on: (leg: Leg) => boolean) => {
    const from: number[] = [];
    const weight = (i: number, t: number): number => {
      const leg = legs[i]!;
      const to = Number(on(leg));
      return from[i]! + (to - from[i]!) * smooth(leg.fade, Math.max(0, t - leg.cue.t));
    };
    legs.forEach((leg, i) => {
      const before = legs[i - 1];
      from.push(
        before && !before.cue.hide && !leg.cue.hide && leg.fade > 0
          ? weight(i - 1, leg.cue.t)
          : Number(on(leg)),
      );
    });
    return weight;
  };
  const handWeight = fadedAcross((leg) => relaxed.has(leg.cue.act));
  const surveys = new Map(
    [...actSamplers.keys()].flatMap((name) => {
      if (!ground || asDrawn(name)) return [];
      const found = ground.survey((time) => {
        sampleAct(name, time, targetNowPose);
        applyPose(animatedBones, targetNowPose);
      }, facts[name]!.duration);
      return found.low ? [[name, found.deepest] as const] : [];
    }),
  );
  const divers = new Set<Leg>();
  const diveWarnings = legs.flatMap((leg) => {
    const { cue, from } = leg;
    const deepest = surveys.get(cue.act);
    if (!deepest || cue.hide || leg.flight) return [];
    const yaw = leg.yaw + twistAt(twists[cue.act]!, deepest.time);
    const spot = deepest.offset.clone().applyAxisAngle(UP, yaw);
    spot.add(facts[cue.act]!.carried ? carriedTo(leg, deepest.time, yaw, new THREE.Vector3()) : from);
    const under = ground!.divesBelow(deepest.drop, from.y, surfaceUnder(from, groundAt).height(spot.x, spot.z));
    if (!under) return [];
    divers.add(leg);
    return quiet || acts[cue.act]?.quiet
      ? []
      : [
          `cue at ${cue.t} s: ${cue.act} goes ${fix(under)} m below the ground (a dive or a drop), so the body is left as drawn there: give groundAt the lower floor where it goes, or cues with [x, y, z] heights`,
        ];
  });
  const restWeight = fadedAcross((leg) => surveys.has(leg.cue.act) && !divers.has(leg));

  const seamWarnings: string[] = [];
  for (let i = 1; i < legs.length; i++) {
    const prev = legs[i - 1]!;
    const next = legs[i]!;
    if (
      quiet ||
      acts[prev.cue.act]?.quiet ||
      acts[next.cue.act]?.quiet ||
      prev.cue.hide ||
      next.cue.hide ||
      prev.cue.act === next.cue.act ||
      next.fade <= 0
    )
      continue;
    if (boundaries[i]) applyPose(animatedBones, boundaries[i]!.outgoing.pose);
    else {
      sampleRawLegPose(prev, next.cue.t, targetNowPose);
      applyPose(animatedBones, targetNowPose);
    }
    const fromPosture = rigPosture(person, hips, head);
    if (boundaries[i]) applyPose(animatedBones, boundaries[i]!.targetAtSwitch);
    else {
      sampleRawLegPose(next, next.cue.t, targetNowPose);
      applyPose(animatedBones, targetNowPose);
    }
    const toPosture = rigPosture(person, hips, head);
    if (fromPosture !== toPosture)
      seamWarnings.push(
        `cue at ${next.cue.t} s: transitions directly from ${fromPosture} (${prev.cue.act}) to ${toPosture} (${next.cue.act}) with ${next.fade} s fade, which can look unnatural: insert a transition clip (real-asset shelf ${fromPosture} to ${toPosture} --type motion --look) or set fade: 0 on a camera cut`,
      );
  }

  const headAt = (t: number) => {
    const i = legAt(t);
    const leg = legs[i]!;
    const into = Math.max(0, t - leg.cue.t);
    const facing = facingAt(i, t);

    const clampedT = Math.max(t, leg.cue.t);
    const u = progress(leg, t);
    const time = clipTime(leg, clampedT, u);
    const yaw = facing + (leg.cue.hide ? 0 : twistAt(twists[leg.cue.act]!, time));
    return { i, leg, into, facing, clampedT, u, time, yaw };
  };
  const specAt = (t: number, here: THREE.Vector3): DrawSpec => {
    const { i, leg, into, facing, clampedT, u, time, yaw } = headAt(t);
    if (!leg.cue.hide && facts[leg.cue.act]!.carried) carriedTo(leg, time, yaw, here);
    else if (leg.chain) leg.chain.walk.point(t, here);
    else here.lerpVectors(leg.from, leg.to, leg.flight ? leg.flight.across(into) : u);
    if (leg.flight) here.y = leg.flight.height(into);
    const terrain = Boolean(
      groundAt &&
        !leg.flight &&
        leg.cue.at.length === 2 &&
        (leg.cue.hide || stays(sorted[i + 1]) || sorted[i + 1]!.at.length !== 3),
    );
    if (terrain) here.y = groundAt!(here.x, here.z);
    const run = Math.hypot(leg.to.x - leg.from.x, leg.to.z - leg.from.z);
    return {
      leg: i,
      act: leg.cue.act,
      time,
      into,
      fade: leg.fade,
      mode: leg.blend,
      facing,
      yaw,
      shown: !leg.cue.hide,
      terrain,
      level: terrain || Math.abs(leg.to.y - leg.from.y) <= 0.5 * run + 0.05,
      travels: run > 0.05,
      under: underOf(leg, clampedT),
      step: footfallAt(leg.chain, t),
      ramping: Boolean(leg.chain && leg.chain.walk.gait(t) < 0.999),
      clears: Boolean(leg.chain && (leg.chain.sunk?.(t) || leg.chain.walk.shortens(t))),
    };
  };

  for (const name of actSamplers.keys()) {
    const leg = legs.find((l) => l.cue.act === name)!;
    if (acts[name]!.blink !== undefined || !facts[name]!.once) continue;
    sampleRawLegPose(leg, leg.cue.t + facts[name]!.duration, targetNowPose);
    applyPose(animatedBones, targetNowPose);
    if (rigPosture(person, hips, head) === "lying") still.add(name);
  }
  planTurns(legs, (leg, i) => {
    const before = legs[i - 1];
    if (!natural || !before || options.turn !== undefined || leg.fade <= 0) return null;
    if ([before, leg].some((l) => l.cue.hide || asDrawn(l.cue.act) || !upright(l))) return null;
    if (!leg.chain && leg.length > 0.05) return null;
    const from = endYaw(before);
    const to = headingOf(leg, (leg.cue.t + leg.end) / 2);
    return {
      angle: Math.abs(turnTo(from, to, 1) - from),
      tempo: onCue.has(leg.cue.act) ? 1 : tempo,
      most: facts[leg.cue.act]!.once ? ONCE_TURN : Infinity,
    };
  });
  const blink = natural
    ? naturalBlink(person, own, [...actSamplers.keys()].some((name) => !still.has(name)))
    : null;

  const setOffs: SetOff[] = [...new Set(legs.flatMap((leg) => (leg.chain ? [leg.chain] : [])))].map((chain) => {
    const { walk, first } = chain;
    const leg = legs[first]!;
    sampleAct(leg.cue.act, clipTime(leg, walk.setsOff + FIRST_STEP, 0), targetNowPose);
    applyPose(animatedBones, targetNowPose);
    person.updateMatrixWorld(true);
    const height = (side: "L" | "R") =>
      person.getObjectByName(`mixamorig${SOLES[side]}Foot`)?.getWorldPosition(new THREE.Vector3()).y ?? 0;
    return { walk, side: height("L") > height("R") ? -1 : 1 };
  });
  const weight = natural ? bodyWeight(person, setOffs, legBones) : null;
  const lead = { head: 0, chest: 0 };
  const yawAt = (t: number) => headAt(t).yaw;

  const floorUnder = ({ flight, from, to }: Leg, into: number) => {
    if (!flight) return here;
    if (into < flight.leavesAt) return from;
    if (into >= flight.landsAt) return to;
    return from.y < to.y ? from : to;
  };
  acting?.start(specAt, turningAt, cuts);

  const keptOut = natural ? fatArms(person) : null;
  const here = new THREE.Vector3();
  let lastT = sorted[0]!.t;
  const draw = (t: number) => {
    lastT = t;
    const spec = specAt(t, here);
    const i = spec.leg;
    const leg = legs[i]!;
    const into = spec.into;
    const clampedT = Math.max(t, leg.cue.t);
    const nowTime = spec.time;
    keptOut?.undo();
    person.visible = spec.shown;
    person.rotation.set(0, spec.yaw, 0);
    person.position.copy(here);

    if (animatedBones.length > 0) {
      const boundary = boundaries[i];
      sampleRawLegPose(leg, clampedT, targetNowPose);
      if (boundary && into < leg.fade) {
        blendRigPose(
          leg.blend,
          boundary.outgoing,
          boundary.targetAtSwitch,
          targetNowPose,
          into,
          leg.fade,
          blendedPose,
        );
        applyPose(animatedBones, blendedPose);
      } else {
        applyPose(animatedBones, targetNowPose);
      }
    }

    if (extraMixer && !disposed) {
      for (const action of extraActions.values()) action.weight = 0;
      const extraNow = extraActions.get(leg.cue.act);
      if (extraNow) {
        extraNow.time = nowTime;
        extraNow.weight = 1;
      }
      extraMixer.update(0);
    }
    hands?.apply(handWeight(i, t));
    blink?.(t, !still.has(leg.cue.act), drawnLids.get(leg.cue.act)?.(nowTime));
    const bears = (l: Leg) => (!l.cue.hide && !asDrawn(l.cue.act) && upright(l) ? 1 : 0);
    const before = legs[i - 1];
    const eased = before && !before.cue.hide && into < leg.fade ? smooth(leg.fade, into) : 1;
    const bearing = spec.shown ? THREE.MathUtils.lerp(before ? bears(before) : 0, bears(leg), eased) : 0;
    if (bearing) {
      const until = cuts.find((cut) => cut > t) ?? Infinity;
      weight?.trunk(t, spec.facing, turnLead(yawAt, t, until - 1e-4, lead), bearing);
    }
    person.updateMatrixWorld(true);
    if (spec.shown) {
      plant?.apply(t);
      if (bearing && plant) weight?.hips(t, spec.facing, bearing);
      const share = ground ? restWeight(i, t) : 0;
      if (share > 0) ground!.apply(surfaceUnder(floorUnder(leg, into), groundAt), share);
    }
    return spec;
  };
  const at = (t: number) => {
    settle();
    const spec = draw(t);
    acting?.apply(t, spec);
    if (spec.shown) keptOut?.apply();
  };

  const toes = Object.fromEntries(
    Object.entries(SOLES).map(([side, name]) => [
      side,
      person.getObjectByName(`mixamorig${name}ToeBase`) ??
        person.getObjectByName(`mixamorig${name}Foot`),
    ]),
  );
  if (toes.L && toes.R)
    person.soleNow = (side, out) => out.setFromMatrixPosition(toes[side]!.matrixWorld);

  const footfalls = (from: number, to: number): Footfall[] => {
    const prevT = lastT;
    const frames = Math.max(0, Math.ceil((to - from) * FOOTFALL_HZ));
    const sole = new THREE.Vector3();
    const seen = (["L", "R"] as const).flatMap((foot) => (toes[foot] ? [foot] : []));
    const samples = seen.map(
      () => [] as { t: number; up: number; swings: boolean; at: Footfall["at"]; shown: boolean }[],
    );
    const body = new THREE.Vector3();
    const step = new THREE.Vector3();
    const lastSole: Partial<Record<"L" | "R", THREE.Vector3>> = {};
    const passes = (foot: "L" | "R", now: THREE.Vector3) => {
      const moved = lastSole[foot] ? now.clone().sub(lastSole[foot]!).setY(0) : null;
      (lastSole[foot] ??= new THREE.Vector3()).copy(now);
      const gone = step.length();
      return Boolean(moved && gone > 1e-4 && moved.dot(step) / gone > gone * (1 + SWINGS_PAST));
    };
    try {
      for (let i = 0; i <= frames; i++) {
        const t = from + i / FOOTFALL_HZ;
        at(t);
        const { terrain, act } = specAt(t, here);
        const onGround = terrain && plants(act);
        if (i > 0) step.subVectors(person.position, body).setY(0);
        body.copy(person.position);
        seen.forEach((foot, n) => {
          sole.setFromMatrixPosition(toes[foot]!.matrixWorld);
          const floor = onGround ? groundAt!(sole.x, sole.z) : person.position.y;
          samples[n]!.push({
            t,
            up: sole.y - floor,
            swings: passes(foot, sole),
            at: [sole.x, sole.y, sole.z],
            shown: person.visible,
          });
        });
      }
    } finally {
      at(prevT);
    }
    return seen
      .flatMap((foot, n) => {
        const visible = samples[n]!.filter((sample) => sample.shown);
        if (!visible.length) return [];
        const planted = Math.min(...visible.map((sample) => sample.up));
        let lifted = false;
        return samples[n]!.flatMap((sample): Footfall[] => {
          if (!sample.shown) {
            lifted = false;
            return [];
          }
          if (sample.up > planted + FOOTFALL_LIFT) lifted = true;
          else if (lifted && sample.up <= planted + FOOTFALL_DOWN && !sample.swings) {
            lifted = false;
            return [{ t: Math.round(sample.t * 1000) / 1000, foot, at: sample.at }];
          }
          return [];
        });
      })
      .sort((a, b) => a.t - b.t);
  };

    draw(sorted[0]!.t);
    return {
      person,
      facts,
      gaze: (t: number) => {
        settle();
        return acting?.gaze(t) ?? null;
      },
      warnings: quiet ? [] : [...actWarnings, ...cueWarnings(), ...diveWarnings, ...seamWarnings],
      at,
      footfalls,
      dispose,
    };
  } catch (err) {
    dispose();
    throw err;
  }
}

export function hold(
  person: THREE.Object3D,
  prop: THREE.Object3D,
  boneName = "mixamorigRightHand",
  position: [number, number, number] = [0, 0, 0],
  rotation: [number, number, number] = [0, 0, 0],
) {
  const hand = person.getObjectByName(boneName);
  if (!hand) throw new Error(`${person.name || "person"} has no bone ${boneName}`);
  person.updateMatrixWorld(true);
  const rawScale = hand.getWorldScale(new THREE.Vector3()).x;
  const scale = Math.abs(rawScale) > 1e-6 ? rawScale : 1;
  prop.scale.divideScalar(scale);
  prop.position.set(...position).divideScalar(scale);
  prop.rotation.set(...rotation);
  hand.add(prop);
  return prop;
}
