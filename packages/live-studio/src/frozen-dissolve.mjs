import { animate } from "film-stage/animate";
import { applyCameraRig, cameraAt, cameraTrackOptions } from "film-stage/camera";
import { transitionLength } from "film-stage/transitions";
import * as THREE from "three";

const BLENDS = new Set(["dissolve", "filmDissolve"]);
const WINDOW = 0.1;
const AT_CUT = 0.002;
const VISIBLE = 0.02;

const aim = (camera, pose) => {
  camera.fov = pose.fov;
  camera.position.copy(pose.p);
  camera.lookAt(pose.l);
  camera.rotateZ(THREE.MathUtils.degToRad(pose.roll || 0));
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  return camera;
};

const shift = (from, to, aspect) => {
  const before = aim(new THREE.PerspectiveCamera(50, aspect), from);
  const after = aim(new THREE.PerspectiveCamera(50, aspect), to);
  const depth = from.l.clone().project(before).z;
  const points = [-0.5, 0, 0.5].flatMap((x) => [-0.5, 0, 0.5].map((y) => [x, y]));
  return Math.max(
    ...points.map(([x, y]) => {
      const seen = new THREE.Vector3(x, y, depth).unproject(before).project(after);
      return Math.hypot((seen.x - x) * aspect, seen.y - y) / 2;
    }),
  );
};

export const frozenDissolves = (shots, keys, { aspect, heard }) => {
  const track = keys.map((k) => ({ ...k, wave: 0, bob: 0, handheld: false }));
  const cuts = track.filter((k) => k.cut).map((k) => k.t);
  return shots.flatMap((shot, i) => {
    if (!i || !BLENDS.has(shot.transition?.fx)) return [];
    const start = shots[i - 1].t;
    const end = shot.t - AT_CUT;
    const from = Math.max(end - WINDOW, start, ...cuts.filter((t) => t <= end));
    const first = Math.max(0, track.findLastIndex((k) => k.cut && k.t <= from));
    const next = track.findIndex((k) => k.cut && k.t > end);
    const segment = track.slice(first, next < 0 ? undefined : next);
    // where an actor-anchored point is in the world is only known with the scene built
    const anchored = segment.some((k) => !Array.isArray(k.p) || !Array.isArray(k.l));
    if (anchored) return [];
    const rig = shots[i - 1].camera;
    const sample = (t) => cameraAt(t, track, { aspect, ...cameraTrackOptions(rig) });
    const poseAt = (t) => {
      const pose = sample(t);
      applyCameraRig(pose, t, [start, shot.t], rig, sample);
      animate(pose, t, shots.slice(0, i), shot.t);
      return pose;
    };
    const mid = (from + end) / 2;
    const speed = Math.min(
      ...[
        [from, mid],
        [mid, end],
      ].map(([a, b]) => {
        const seconds = heard(b) - heard(a);
        return seconds > 0 ? shift(poseAt(a), poseAt(b), aspect) / seconds : 0;
      }),
    );
    const stands = speed * (transitionLength(shots, Infinity, i) / 2);
    return stands >= VISIBLE ? [{ i, share: stands }] : [];
  });
};
