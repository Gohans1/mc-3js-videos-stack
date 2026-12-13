import * as THREE from "three";

export interface StripTravelOptions {
  hipsName?: string;
  mode?: "xz" | "xyz" | "drop";
  toPerson?: THREE.Matrix3;
}

export interface StripBonePositionsOptions {
  keepBones?: readonly string[];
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

export function stripTravel(
  clip: THREE.AnimationClip,
  opts?: StripTravelOptions,
): THREE.AnimationClip {
  const cloned = clip.clone();
  const track = findHipsPositionTrack(cloned, opts?.hipsName);
  if (!track || track.values.length < 6) return cloned;

  const mode = opts?.mode ?? "xz";
  const toPerson = opts?.toPerson ?? new THREE.Matrix3();
  const det = toPerson.determinant();
  if (Math.abs(det) < 1e-12) return cloned;
  const toBone = toPerson.clone().invert();

  const v = track.values;
  const times = track.times;
  const n = Math.floor(v.length / 3);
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

export function stripBonePositions(
  clip: THREE.AnimationClip,
  opts?: StripBonePositionsOptions,
): THREE.AnimationClip {
  const cloned = clip.clone();
  const keepSet = new Set(opts?.keepBones ?? ["mixamorigHips"]);
  const tracks = cloned.tracks.filter(
    (track) => !track.name.endsWith(".position") || keepSet.has(boneNameOf(track.name)),
  );
  return new THREE.AnimationClip(cloned.name, cloned.duration, tracks);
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
