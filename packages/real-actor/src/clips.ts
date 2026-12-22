import * as THREE from "three";

export interface StripTravelOptions {
  hipsName?: string;
  mode?: "xz" | "xyz" | "drop";
  toPerson?: THREE.Matrix3;
  person?: THREE.Object3D;
}

export type TravelMode = "keep" | "sway" | "none";

export interface BoneTransformSnapshot {
  bone: THREE.Bone;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
}

export type MixerBoneSnapshot = BoneTransformSnapshot[];

export interface StripBonePositionsOptions {
  keepBones?: readonly string[];
}

export interface MeasureFootPaceOptions {
  hipsName?: string;
  bonePrefix?: string;
  steps?: number;
  floorGated?: boolean;
  floorTolerance?: number;
  airborneCarry?: boolean;
}

export interface FixLoopClipOptions {
  tolerance?: number;
  name?: string;
  mode?: "append" | "snap";
}

export interface CombineUpperLowerOptions {
  upperPattern?: RegExp;
  stripNonHipPositions?: boolean;
  name?: string;
}

export interface TrimClipOptions {
  from?: number;
  to?: number;
  rate?: number;
  name?: string;
}

const DEFAULT_UPPER_PATTERN =
  /^(?:mixamorig)?(Spine1|Spine2|Neck|Head|(Left|Right)(Shoulder|Arm|ForeArm|Hand).*)\./;
const HIPS_POS_FALLBACK = /(?:^|\.)(?:mixamorig)?Hips\.position$/i;

function boneNameOf(trackName: string): string {
  const dot = trackName.lastIndexOf(".");
  const base = dot >= 0 ? trackName.slice(0, dot) : trackName;
  const slash = base.lastIndexOf("/");
  return slash >= 0 ? base.slice(slash + 1) : base;
}

function findHipsPositionTrack(
  clip: THREE.AnimationClip,
  hipsName?: string,
): THREE.KeyframeTrack | undefined {
  if (hipsName) {
    const exact = `${hipsName}.position`;
    return clip.tracks.find(
      (t) => t.name === exact || t.name.endsWith(`/${exact}`),
    );
  }
  return clip.tracks.find(
    (t) => HIPS_POS_FALLBACK.test(t.name) || /Hips\.position$/i.test(t.name),
  );
}

function resolveToPerson(
  person: THREE.Object3D,
  trackName: string,
  hipsName?: string,
): THREE.Matrix3 {
  person.updateMatrixWorld(true);
  const name = hipsName ?? boneNameOf(trackName);
  const hips = person.getObjectByName(name);
  if (!hips?.parent) return new THREE.Matrix3();
  const personFromParent = person.matrixWorld
    .clone()
    .invert()
    .multiply(hips.parent.matrixWorld);
  const mat = new THREE.Matrix3().setFromMatrix4(personFromParent);
  if (Math.abs(mat.determinant()) >= 1e-12) return mat;
  const personQ = person.getWorldQuaternion(new THREE.Quaternion()).invert();
  const parentQ = hips.parent.getWorldQuaternion(new THREE.Quaternion());
  return new THREE.Matrix3().setFromMatrix4(
    new THREE.Matrix4().makeRotationFromQuaternion(personQ.multiply(parentQ)),
  );
}

export function stripTravel(
  clip: THREE.AnimationClip,
  opts?: StripTravelOptions,
): THREE.AnimationClip {
  const cloned = clip.clone();
  const track = findHipsPositionTrack(cloned, opts?.hipsName);
  if (!track || track.values.length < 6) return cloned;

  const mode = opts?.mode ?? "xz";
  const toPerson =
    opts?.toPerson ??
    (opts?.person
      ? resolveToPerson(opts.person, track.name, opts.hipsName)
      : new THREE.Matrix3());
  const det = toPerson.determinant();
  if (Math.abs(det) < 1e-12) return cloned;
  const toBone = toPerson.clone().invert();

  const v = track.values;
  const times = track.times;
  const n = Math.floor(v.length / 3);

  if (mode === "drop") {
    const start = new THREE.Vector3(v[0]!, v[1]!, v[2]!);
    const delta = new THREE.Vector3();
    const remove = new THREE.Vector3();
    for (let f = 1; f < n; f++) {
      delta
        .set(v[f * 3]! - start.x, v[f * 3 + 1]! - start.y, v[f * 3 + 2]! - start.z)
        .applyMatrix3(toPerson);
      remove.set(delta.x, 0, delta.z).applyMatrix3(toBone);
      v[f * 3]! -= remove.x;
      v[f * 3 + 1]! -= remove.y;
      v[f * 3 + 2]! -= remove.z;
    }
    return cloned;
  }

  const drift = new THREE.Vector3(
    v[(n - 1) * 3]! - v[0]!,
    v[(n - 1) * 3 + 1]! - v[1]!,
    v[(n - 1) * 3 + 2]! - v[2]!,
  );
  const travel = drift.clone().applyMatrix3(toPerson);
  const removeInPerson =
    mode === "xyz" ? travel : new THREE.Vector3(travel.x, 0, travel.z);
  const strip = removeInPerson.applyMatrix3(toBone);

  const t0 = times[0]!;
  const span = times[n - 1]! - t0;
  for (let f = 0; f < n; f++) {
    const u = span > 1e-6 ? (times[f]! - t0) / span : f / Math.max(1, n - 1);
    v[f * 3]! -= strip.x * u;
    v[f * 3 + 1]! -= strip.y * u;
    v[f * 3 + 2]! -= strip.z * u;
  }
  return cloned;
}

export function walkInPlace(
  person: THREE.Object3D,
  clip: THREE.AnimationClip,
  mode: TravelMode = "sway",
  hipsName?: string,
): THREE.AnimationClip {
  const cloned = clip.clone();
  if (mode === "keep") return cloned;
  const track = findHipsPositionTrack(cloned, hipsName);
  if (!track || track.times.length < 2) return cloned;
  const boneName = hipsName ?? boneNameOf(track.name);
  const hips = person.getObjectByName(boneName);
  if (!hips?.parent) return cloned;

  person.updateMatrixWorld(true);
  const toPerson = person.matrixWorld
    .clone()
    .invert()
    .multiply(hips.parent.matrixWorld);
  const back = toPerson.clone().invert();
  const n = track.times.length;
  const v = track.values;
  const at = Array.from({ length: n }, (_, i) =>
    new THREE.Vector3().fromArray(v, i * 3).applyMatrix4(toPerson),
  );
  const first = at[0]!;
  const last = at[n - 1]!;
  const driftX = last.x - first.x;
  const driftZ = last.z - first.z;
  const t0 = track.times[0]!;
  const span = track.times[n - 1]! - t0;
  const out = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const p = at[i]!;
    const k = span > 1e-6 ? (track.times[i]! - t0) / span : i / Math.max(1, n - 1);
    if (mode === "none") {
      out.set(0, p.y, 0);
    } else {
      out.set(p.x - first.x - driftX * k, p.y, p.z - first.z - driftZ * k);
    }
    out.applyMatrix4(back).toArray(v, i * 3);
  }
  return cloned;
}

export function snapshotMixerBones(
  root: THREE.Object3D,
  into?: MixerBoneSnapshot,
): MixerBoneSnapshot {
  if (into) {
    for (let i = 0; i < into.length; i++) {
      const entry = into[i]!;
      entry.position.copy(entry.bone.position);
      entry.quaternion.copy(entry.bone.quaternion);
      entry.scale.copy(entry.bone.scale);
    }
    return into;
  }
  const snapshot: MixerBoneSnapshot = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.Bone) {
      snapshot.push({
        bone: obj,
        position: obj.position.clone(),
        quaternion: obj.quaternion.clone(),
        scale: obj.scale.clone(),
      });
    }
  });
  return snapshot;
}

export function restoreMixerBones(snapshot: readonly BoneTransformSnapshot[]): void {
  for (let i = 0; i < snapshot.length; i++) {
    const entry = snapshot[i]!;
    entry.bone.position.copy(entry.position);
    entry.bone.quaternion.copy(entry.quaternion);
    entry.bone.scale.copy(entry.scale);
  }
}

export function stripBonePositions(
  clip: THREE.AnimationClip,
  opts?: StripBonePositionsOptions,
): THREE.AnimationClip {
  const cloned = clip.clone();
  const keepSet = new Set(opts?.keepBones ?? ["mixamorigHips", "Hips"]);
  const tracks = cloned.tracks.filter(
    (track) => !track.name.endsWith(".position") || keepSet.has(boneNameOf(track.name)),
  );
  return new THREE.AnimationClip(cloned.name, cloned.duration, tracks);
}

export function stripNonHipsPositions(
  clip: THREE.AnimationClip,
  opts?: StripBonePositionsOptions,
): THREE.AnimationClip {
  return stripBonePositions(clip, opts);
}

export function sampleFootTracks(
  person: THREE.Object3D,
  clip: THREE.AnimationClip,
  opts: MeasureFootPaceOptions,
  leftToe: THREE.Object3D,
  rightToe: THREE.Object3D,
): { tracks: [THREE.Vector3, THREE.Vector3][]; dt: number } | null {
  const inPlace = walkInPlace(person, clip, "sway", opts.hipsName);
  const steps = Math.max(2, Math.round(opts.steps ?? 120));
  const dt = inPlace.duration > 0 ? inPlace.duration / steps : clip.duration / steps;
  if (!Number.isFinite(dt) || dt <= 0) return null;

  const snap = snapshotMixerBones(person);
  const mixer = new THREE.AnimationMixer(person);
  const action = mixer.clipAction(inPlace);
  action.play();
  person.updateMatrixWorld(true);
  const personInv = person.matrixWorld.clone().invert();

  const tracks: [THREE.Vector3, THREE.Vector3][] = [];
  try {
    for (let i = 0; i <= steps; i++) {
      mixer.setTime(i * dt);
      person.updateMatrixWorld(true);
      tracks.push([
        leftToe.getWorldPosition(new THREE.Vector3()).applyMatrix4(personInv),
        rightToe.getWorldPosition(new THREE.Vector3()).applyMatrix4(personInv),
      ]);
    }
  } finally {
    action.stop();
    mixer.stopAllAction();
    mixer.uncacheRoot(person);
    restoreMixerBones(snap);
    person.updateMatrixWorld(true);
  }
  return { tracks, dt };
}

function integrateFloorGatedPace(
  tracks: readonly [THREE.Vector3, THREE.Vector3][],
  dt: number,
  opts: MeasureFootPaceOptions,
): { pace: number; switches: number; plantedSumLen: number; plantedPathLen: number } {
  let floorY = Infinity;
  for (let i = 0; i < tracks.length; i++) {
    const pair = tracks[i]!;
    if (pair[0].y < floorY) floorY = pair[0].y;
    if (pair[1].y < floorY) floorY = pair[1].y;
  }
  const tolRaw = opts.floorTolerance ?? 0.035;
  const floorTol = Math.max(1e-4, Number.isFinite(tolRaw) ? tolRaw : 0.035);
  const carry = opts.airborneCarry ?? true;
  const intervalCount = tracks.length - 1;
  const stepVel: ([number, number] | null)[] = Array.from(
    { length: intervalCount },
    () => null,
  );

  let plantedSumX = 0;
  let plantedSumZ = 0;
  let plantedPathLen = 0;
  let switches = 0;
  let prevDown = -1;
  let lastPlanted: [number, number] | null = null;
  let lastSolidPlanted: [number, number] | null = null;
  const stepMaxWeight = new Float64Array(intervalCount);

  for (let i = 1; i < tracks.length; i++) {
    const prev = tracks[i - 1]!;
    const now = tracks[i]!;
    let w0 = 0;
    let w1 = 0;
    let vx0 = 0;
    let vz0 = 0;
    let vx1 = 0;
    let vz1 = 0;

    const c0 = Math.max(prev[0].y - floorY, now[0].y - floorY);
    if (c0 <= floorTol) {
      w0 = Math.max(0.05, 1 - c0 / floorTol);
      vx0 = (prev[0].x - now[0].x) / dt;
      vz0 = (prev[0].z - now[0].z) / dt;
    }
    const c1 = Math.max(prev[1].y - floorY, now[1].y - floorY);
    if (c1 <= floorTol) {
      w1 = Math.max(0.05, 1 - c1 / floorTol);
      vx1 = (prev[1].x - now[1].x) / dt;
      vz1 = (prev[1].z - now[1].z) / dt;
    }

    const wSum = w0 + w1;
    if (wSum > 0) {
      const vx = (vx0 * w0 + vx1 * w1) / wSum;
      const vz = (vz0 * w0 + vz1 * w1) / wSum;
      const vel: [number, number] = [vx, vz];
      const maxW = Math.max(w0, w1);
      stepVel[i - 1] = vel;
      stepMaxWeight[i - 1] = maxW;
      lastPlanted = vel;
      if (maxW >= 0.35) lastSolidPlanted = vel;
      const dx = vx * dt;
      const dz = vz * dt;
      plantedSumX += dx;
      plantedSumZ += dz;
      plantedPathLen += Math.hypot(dx, dz);
      const down = w0 >= w1 ? 0 : 1;
      if (prevDown !== -1 && down !== prevDown) switches++;
      prevDown = down;
    }
  }

  if (!lastPlanted) {
    return { pace: 0, switches: 0, plantedSumLen: 0, plantedPathLen: 0 };
  }

  if (carry) {
    let activeVel = lastSolidPlanted ?? lastPlanted;
    for (let i = 0; i < intervalCount; i++) {
      if (stepVel[i]) {
        if (stepMaxWeight[i]! >= 0.35 || !lastSolidPlanted) activeVel = stepVel[i]!;
      } else {
        stepVel[i] = activeVel;
      }
    }
  }

  let totalDx = 0;
  let totalDz = 0;
  for (let i = 0; i < intervalCount; i++) {
    const v = stepVel[i];
    if (!v) continue;
    totalDx += v[0] * dt;
    totalDz += v[1] * dt;
  }

  return {
    pace: Math.hypot(totalDx, totalDz) / (intervalCount * dt),
    switches,
    plantedSumLen: Math.hypot(plantedSumX, plantedSumZ),
    plantedPathLen,
  };
}

function measureStancePace(
  tracks: readonly [THREE.Vector3, THREE.Vector3][],
  dt: number,
): number {
  const floorTol = 0.035;
  const floor = [0, 1].map((foot) => Math.min(...tracks.map((pair) => pair[foot]!.y)));
  const down: { x: number; z: number; foot: number }[] = [];
  for (let i = 1; i < tracks.length; i++)
    for (const foot of [0, 1]) {
      const prev = tracks[i - 1]![foot]!;
      const now = tracks[i]![foot]!;
      if (Math.max(prev.y, now.y) - floor[foot]! <= floorTol)
        down.push({ x: (prev.x - now.x) / dt, z: (prev.z - now.z) / dt, foot });
    }
  const median = (axis: "x" | "z") =>
    down.map((v) => v[axis]).sort((a, b) => a - b)[down.length >> 1] ?? 0;
  const mx = median("x");
  const mz = median("z");
  const typical = Math.hypot(mx, mz);
  if (typical < 0.2) return 0;
  const along = (v: { x: number; z: number }) => (v.x * mx + v.z * mz) / typical;
  const moving = down.filter((v) => Math.hypot(v.x, v.z) > typical / 4);
  const agree = moving.filter((v) => along(v) > 0.7 * Math.hypot(v.x, v.z));
  if (agree.length < 0.6 * moving.length || [0, 1].some((f) => agree.every((v) => v.foot !== f)))
    return 0;
  const stance = down.filter((v) => along(v) > 0);
  return stance.reduce((sum, v) => sum + along(v), 0) / stance.length;
}

export function measureFootPace(
  person: THREE.Object3D,
  clip: THREE.AnimationClip,
  opts: MeasureFootPaceOptions = {},
): number {
  if (!Number.isFinite(clip.duration) || clip.duration <= 0) return 0;
  const prefix = opts.bonePrefix ?? "mixamorig";
  const findFoot = (side: "Left" | "Right") =>
    person.getObjectByName(`${prefix}${side}ToeBase`) ??
    person.getObjectByName(`${side}ToeBase`) ??
    person.getObjectByName(`${prefix}${side}Foot`) ??
    person.getObjectByName(`${side}Foot`);
  const leftToe = findFoot("Left");
  const rightToe = findFoot("Right");
  if (!leftToe || !rightToe) {
    throw new Error(`measureFootPace: ${person.name || "person"} lacks foot/toe bones`);
  }

  const sampled = sampleFootTracks(person, clip, opts, leftToe, rightToe);
  if (!sampled) return 0;
  const { tracks, dt } = sampled;

  const useFloorGated =
    opts.floorGated ?? (opts.floorTolerance !== undefined || opts.airborneCarry !== undefined);
  if (useFloorGated) {
    return integrateFloorGatedPace(tracks, dt, opts).pace;
  }

  let sumX = 0;
  let sumZ = 0;
  const deltas: [number, number][] = [];
  for (let i = 1; i < tracks.length; i++) {
    const prev = tracks[i - 1]!;
    const now = tracks[i]!;
    const down = now[0].y < now[1].y ? 0 : 1;
    const dx = prev[down].x - now[down].x;
    const dz = prev[down].z - now[down].z;
    sumX += dx;
    sumZ += dz;
    deltas.push([dx, dz]);
  }
  const sumLen = Math.hypot(sumX, sumZ);
  const dirX = sumLen > 1e-6 ? sumX / sumLen : 0;
  const dirZ = sumLen > 1e-6 ? sumZ / sumLen : 1;
  const slides = deltas.map(([dx, dz]) => (dx * dirX + dz * dirZ) / dt);
  slides.sort((a, b) => a - b);
  return slides[Math.floor(slides.length / 2)] ?? 0;
}

export function measureInPlaceLocomotionPace(
  person: THREE.Object3D,
  clip: THREE.AnimationClip,
  opts: MeasureFootPaceOptions = {},
): number {
  if (!Number.isFinite(clip.duration) || clip.duration <= 0) return 0;
  const prefix = opts.bonePrefix ?? "mixamorig";
  const findFoot = (side: "Left" | "Right") =>
    person.getObjectByName(`${prefix}${side}ToeBase`) ??
    person.getObjectByName(`${side}ToeBase`) ??
    person.getObjectByName(`${prefix}${side}Foot`) ??
    person.getObjectByName(`${side}Foot`);
  const leftToe = findFoot("Left");
  const rightToe = findFoot("Right");
  if (!leftToe || !rightToe) return 0;

  const sampled = sampleFootTracks(person, clip, opts, leftToe, rightToe);
  if (!sampled) return 0;
  const { tracks, dt } = sampled;

  const useFloorGated =
    opts.floorGated ?? (opts.floorTolerance !== undefined || opts.airborneCarry !== undefined);
  if (useFloorGated) {
    const gated = integrateFloorGatedPace(tracks, dt, opts);
    if (
      gated.switches < 1 ||
      gated.plantedPathLen <= 1e-6 ||
      gated.plantedSumLen / gated.plantedPathLen < 0.6
    ) {
      return 0;
    }
    return gated.pace >= 0.25 ? gated.pace : 0;
  }

  const pace = measureStancePace(tracks, dt);
  return pace >= 0.25 ? pace : 0;
}

export function combineUpperLower(
  lower: THREE.AnimationClip,
  upper: THREE.AnimationClip,
  opts?: CombineUpperLowerOptions,
): THREE.AnimationClip {
  const upperPattern = opts?.upperPattern ?? DEFAULT_UPPER_PATTERN;
  const stripNonHip = opts?.stripNonHipPositions ?? true;
  const lowerTracks = lower.tracks
    .filter((t) => !upperPattern.test(t.name))
    .map((t) => t.clone());
  const upperTracks = upper.tracks
    .filter((t) => upperPattern.test(t.name))
    .map((t) => t.clone());
  let merged = [...lowerTracks, ...upperTracks];
  if (stripNonHip) {
    merged = merged.filter(
      (t) =>
        !t.name.endsWith(".position") ||
        t.name.endsWith("Hips.position") ||
        t.name.endsWith("mixamorigHips.position"),
    );
  }
  const name = opts?.name ?? `${lower.name}+${upper.name}`;
  return new THREE.AnimationClip(name, -1, merged);
}

function buildTrackWithValues(
  template: THREE.KeyframeTrack,
  times: Float32Array,
  values: Float32Array,
): THREE.KeyframeTrack {
  const TrackCtor = template.constructor as new (
    name: string,
    times: ArrayLike<number>,
    values: ArrayLike<number>,
    interpolation?: THREE.InterpolationModes,
  ) => THREE.KeyframeTrack;
  return new TrackCtor(
    template.name,
    times,
    values,
    template.getInterpolation(),
  );
}

type InterpolantTrack = THREE.KeyframeTrack & {
  createInterpolant(): { evaluate(t: number): ArrayLike<number> };
};

function sliceTrackRange(
  track: THREE.KeyframeTrack,
  from: number,
  end: number,
): THREE.KeyframeTrack {
  const stride = track.getValueSize();
  const srcTimes = track.times;
  const srcValues = track.values;
  const n = srcTimes.length;
  if (n === 0) return track.clone();

  const interp = (track as InterpolantTrack).createInterpolant();
  const outTimes: number[] = [];
  const outValues: number[] = [];
  const eps = 1e-6;

  const pushSample = (t: number) => {
    const sampled = interp.evaluate(t) as ArrayLike<number>;
    outTimes.push(t);
    for (let k = 0; k < stride; k++) outValues.push(sampled[k]!);
  };

  let hasStart = false;
  for (let i = 0; i < n; i++) {
    const rawT = srcTimes[i]!;
    if (rawT < from - eps || rawT > end + eps) continue;
    const t = Math.min(end, Math.max(from, rawT));
    if (!hasStart) {
      if (t > from + eps) pushSample(from);
      hasStart = true;
    }
    if (outTimes.length > 0 && Math.abs(t - outTimes[outTimes.length - 1]!) <= eps) continue;
    outTimes.push(t);
    const base = i * stride;
    for (let k = 0; k < stride; k++) outValues.push(srcValues[base + k]!);
  }

  if (!hasStart) {
    pushSample(from);
  }
  if (outTimes[outTimes.length - 1]! < end - eps) {
    pushSample(end);
  }

  return buildTrackWithValues(
    track,
    new Float32Array(outTimes),
    new Float32Array(outValues),
  );
}

export function trimClip(
  clip: THREE.AnimationClip,
  opts: TrimClipOptions,
): THREE.AnimationClip {
  const from = opts.from ?? 0;
  const rate = opts.rate ?? 1;
  const to = opts.to;
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`trimClip: rate must be positive, got ${rate}`);
  }
  if (!Number.isFinite(from) || from < 0 || (from > 0 && from >= clip.duration)) {
    throw new Error(
      `trimClip: from (${from} s) must be in [0, ${clip.duration.toFixed(2)})`,
    );
  }
  if (to !== undefined && (!Number.isFinite(to) || to <= from)) {
    throw new Error(`trimClip: to (${to} s) must be greater than from (${from} s)`);
  }

  const end = to === undefined ? clip.duration : Math.min(to, clip.duration);
  const name = opts.name ?? clip.name;
  if (from === 0 && end === clip.duration && rate === 1) {
    const out = clip.clone();
    out.name = name;
    return out;
  }

  const tracks = clip.tracks.map((track) => {
    const sliced = sliceTrackRange(track, from, end);
    sliced.shift(-from).scale(1 / rate);
    return sliced;
  });
  const out = new THREE.AnimationClip(name, (end - from) / rate, tracks);
  return out;
}

export function fixLoopClip(
  clip: THREE.AnimationClip,
  opts: FixLoopClipOptions = {},
): THREE.AnimationClip {
  const rawTol = opts.tolerance ?? 1e-4;
  const tol = Number.isFinite(rawTol) ? Math.max(0, rawTol) : 1e-4;
  const mode = opts.mode ?? "append";
  const name = opts.name ?? clip.name;
  const nonEmpty = clip.tracks.filter((t) => t.times.length > 0);
  if (nonEmpty.length === 0) {
    return new THREE.AnimationClip(name, Math.max(0, clip.duration), []);
  }

  let t0 = Infinity;
  for (const t of nonEmpty) {
    if (t.times[0]! < t0) t0 = t.times[0]!;
  }
  const shift = t0 > 0 ? t0 : 0;
  let sharedDt = Infinity;
  let maxEnd = 0;
  for (const t of nonEmpty) {
    const n = t.times.length;
    const shiftedEnd = Math.max(0, t.times[n - 1]! - shift);
    if (shiftedEnd > maxEnd) maxEnd = shiftedEnd;
    for (let i = 1; i < n; i++) {
      const step = t.times[i]! - t.times[i - 1]!;
      if (step > 1e-6 && step < sharedDt) sharedDt = step;
    }
  }
  if (!Number.isFinite(sharedDt)) sharedDt = 1 / 30;
  const closeEnd = maxEnd + sharedDt;
  let end = 0;

  const fixedTracks = clip.tracks.map((track) => {
    const n = track.times.length;
    const times = new Float32Array(track.times);
    const values = new Float32Array(track.values);
    if (n === 0) return buildTrackWithValues(track, times, values);

    if (shift > 0) {
      for (let i = 0; i < n; i++) times[i] = Math.max(0, times[i]! - shift);
    }

    const stride = Math.max(1, Math.round(values.length / n));
    const isQuat =
      track instanceof THREE.QuaternionKeyframeTrack ||
      (stride === 4 && track.name.endsWith(".quaternion"));

    if (n > 1) {
      const lastBase = (n - 1) * stride;
      let sign = 1;
      if (isQuat) {
        const dot =
          values[0]! * values[lastBase]! +
          values[1]! * values[lastBase + 1]! +
          values[2]! * values[lastBase + 2]! +
          values[3]! * values[lastBase + 3]!;
        if (dot < 0) sign = -1;
      }

      let differs = false;
      for (let k = 0; k < stride; k++) {
        if (Math.abs(values[k]! * sign - values[lastBase + k]!) > tol) {
          differs = true;
          break;
        }
      }

      if (differs) {
        if (mode === "snap") {
          for (let k = 0; k < stride; k++) {
            values[lastBase + k] = values[k]! * sign;
          }
          end = Math.max(end, times[n - 1]!);
          return buildTrackWithValues(track, times, values);
        }

        const outTimes = new Float32Array(n + 1);
        outTimes.set(times);
        outTimes[n] = closeEnd;

        const outValues = new Float32Array((n + 1) * stride);
        outValues.set(values);
        for (let k = 0; k < stride; k++) {
          outValues[n * stride + k] = values[k]! * sign;
        }
        end = Math.max(end, closeEnd);
        return buildTrackWithValues(track, outTimes, outValues);
      }
    }

    end = Math.max(end, times[n - 1]!);
    return buildTrackWithValues(track, times, values);
  });

  return new THREE.AnimationClip(name, end, fixedTracks);
}
