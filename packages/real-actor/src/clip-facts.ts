import * as THREE from "three";

import { createSkeletonFbxLoader, stripMotionLibraryMeshes } from "./person";

const HIPS = "mixamorigHips";
const HIPS_TRACK_RE = /(?:^|[:/_\s.-])(?:mixamorig)?(hips|pelvis)\.position$/i;
const HIPS_BONE_RE = /(?:^|[:/_\s.-])(?:mixamorig)?(hips|pelvis)$/i;
const HEAD_BONE_RE = /(?:^|[:/_\s.-])(?:mixamorig)?head$/i;
const CM = 0.01;
const DIAGONAL = Math.tan(THREE.MathUtils.degToRad(22.5));

type Along = "forward" | "back";
type Side = "left" | "right";

export interface ClipFacts {
  seconds: number;
  moves: "in place" | Along | Side | `${Along} ${Side}`;
  speed: number;
  loops: boolean;
  pose: boolean;
  from: Posture;
  to: Posture;
  turn: number;
}

export type Posture = "stand" | "low" | "lying";

export const postureAt = (hipsMetres: number, upright?: number): Posture => {
  const flat =
    upright === undefined
      ? hipsMetres <= 0.35
      : upright < 0.1 || (upright < 0.3 && hipsMetres < 0.6);
  return flat ? "lying" : hipsMetres > 0.75 ? "stand" : "low";
};

const _hipsPos = new THREE.Vector3();
const _headPos = new THREE.Vector3();
const _personPos = new THREE.Vector3();

function findBoneByPattern(root: THREE.Object3D, preferred: string, pattern: RegExp): THREE.Object3D | null {
  const direct = root.getObjectByName(preferred);
  if (direct) return direct;
  let found: THREE.Object3D | null = null;
  root.traverse((obj) => {
    if (!found && pattern.test(obj.name)) found = obj;
  });
  return found;
}

export function rigPosture(
  person: THREE.Object3D,
  hips: THREE.Object3D,
  head: THREE.Object3D | null = findBoneByPattern(person, "mixamorigHead", HEAD_BONE_RE),
  size = 1,
): Posture {
  person.updateMatrixWorld(true);
  hips.getWorldPosition(_hipsPos);
  person.getWorldPosition(_personPos);
  const hipsMetres = _hipsPos.y - _personPos.y;
  let upright: number | undefined;
  if (head) {
    head.getWorldPosition(_headPos).sub(_hipsPos);
    const len = _headPos.length();
    if (len > 1e-6) upright = _headPos.y / len;
  }
  return postureAt(hipsMetres / size, upright);
}

function measureUprightBounds(
  rig: THREE.Object3D,
  clip: THREE.AnimationClip,
  hipsName: string,
  endTime: number,
): [number | undefined, number | undefined] {
  const hips = findBoneByPattern(rig, hipsName, HIPS_BONE_RE);
  const head = findBoneByPattern(rig, "mixamorigHead", HEAD_BONE_RE);
  if (!hips || !head) return [undefined, undefined];
  const saved: { node: THREE.Object3D; pos: THREE.Vector3; quat: THREE.Quaternion; scale: THREE.Vector3 }[] = [];
  rig.traverse((node) => {
    saved.push({
      node,
      pos: node.position.clone(),
      quat: node.quaternion.clone(),
      scale: node.scale.clone(),
    });
  });
  const mixer = new THREE.AnimationMixer(rig);
  const action = mixer.clipAction(clip);
  action.play();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const sample = (seconds: number): number | undefined => {
    mixer.setTime(seconds);
    rig.updateMatrixWorld(true);
    const spine = head.getWorldPosition(b).sub(hips.getWorldPosition(a));
    const len = spine.length();
    return len > 1e-6 ? spine.y / len : undefined;
  };
  try {
    return [sample(0), sample(endTime)];
  } finally {
    action.stop();
    mixer.stopAllAction();
    mixer.uncacheRoot(rig);
    for (const s of saved) {
      s.node.position.copy(s.pos);
      s.node.quaternion.copy(s.quat);
      s.node.scale.copy(s.scale);
    }
    rig.updateMatrixWorld(true);
  }
}

const yawOf = (q: THREE.Quaternion) => {
  const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
  return Math.atan2(forward.x, forward.z);
};

export function clipFacts(clip: THREE.AnimationClip, rig?: THREE.Object3D): ClipFacts {
  const position =
    clip.tracks.find((t) => t.name === `${HIPS}.position`) ??
    clip.tracks.find((t) => HIPS_TRACK_RE.test(t.name));
  if (!position) throw new Error(`${clip.name} has no ${HIPS}.position track`);
  const hipsName = position.name.slice(0, -".position".length);
  const v = position.values;
  const last = v.length - 3;
  const restHipsY = Math.max(Math.abs(v[1]!), Math.abs(v[last + 1]!));
  const unitScale = restHipsY > 10 ? CM : 1;

  const ends = (track: THREE.KeyframeTrack) => {
    const n = track.getValueSize();
    return [
      new THREE.Quaternion().fromArray(track.values, 0),
      new THREE.Quaternion().fromArray(track.values, track.values.length - n),
    ];
  };
  const turns = clip.tracks.filter((t) => t.name.endsWith(".quaternion"));
  const hipsTurn = turns.find((t) => t.name === `${hipsName}.quaternion`);
  const [hipsFrom, hipsTo] = hipsTurn
    ? ends(hipsTurn)
    : [new THREE.Quaternion(), new THREE.Quaternion()];

  const rawDx = (v[last]! - v[0]!) * unitScale;
  const rawDz = (v[last + 2]! - v[2]!) * unitScale;
  const startYaw = yawOf(hipsFrom!);
  const cosY = Math.cos(startYaw);
  const sinY = Math.sin(startYaw);
  const dz = rawDx * sinY + rawDz * cosY;
  const dx = rawDx * cosY - rawDz * sinY;
  const speed = clip.duration > 0 ? Math.hypot(dx, dz) / clip.duration : 0;
  const along: Along | undefined =
    Math.abs(dz) >= Math.abs(dx) * DIAGONAL ? (dz > 0 ? "forward" : "back") : undefined;
  const side: Side | undefined =
    Math.abs(dx) >= Math.abs(dz) * DIAGONAL ? (dx > 0 ? "left" : "right") : undefined;
  const moves: ClipFacts["moves"] =
    speed < 0.1 ? "in place" : along && side ? `${along} ${side}` : (along ?? side)!;
  const pose = clip.duration < 0.1;

  const worst = Math.max(
    0,
    ...turns
      .filter((t) => t !== hipsTurn)
      .map((t) => {
        const [a, b] = ends(t);
        return THREE.MathUtils.radToDeg(a!.angleTo(b!));
      }),
  );
  const heightChange = Math.abs(v[last + 1]! - v[1]!) * unitScale;
  const turn = THREE.MathUtils.radToDeg(
    Math.atan2(
      Math.sin(yawOf(hipsTo!) - startYaw),
      Math.cos(yawOf(hipsTo!) - startYaw),
    ),
  );

  const [uprightStart, uprightEnd] = rig
    ? measureUprightBounds(rig, clip, hipsName, Math.max(0, clip.duration - 1e-4))
    : [undefined, undefined];
  const from = postureAt(v[1]! * unitScale, uprightStart);
  const to = postureAt(v[last + 1]! * unitScale, uprightEnd);
  return {
    seconds: +clip.duration.toFixed(2),
    moves,
    speed: +speed.toFixed(2),
    loops: !pose && worst < 15 && heightChange < 0.1 && Math.abs(turn) < 15,
    pose,
    from,
    to,
    turn: from === "lying" || to === "lying" ? 0 : Math.round(turn),
  };
}

export const fbxClipFacts = (fbx: ArrayBuffer) => {
  const rig = createSkeletonFbxLoader().parse(fbx, "");
  try {
    const clip = rig.animations[0];
    if (!clip) throw new Error("the FBX holds no animation");
    return clipFacts(clip, rig);
  } finally {
    stripMotionLibraryMeshes(rig);
  }
};

export const factsLine = (f?: ClipFacts) =>
  f &&
  [
    f.pose ? "a held pose" : `${f.seconds} s`,
    f.pose ? "" : f.moves === "in place" ? "in place" : `${f.moves} ${f.speed} m/s`,
    f.pose ? "" : f.loops ? "loops" : "once",
    f.from === f.to ? f.from : `${f.from} to ${f.to}`,
    f.turn ? `turns ${f.turn}°` : "",
  ]
    .filter(Boolean)
    .join(", ");
