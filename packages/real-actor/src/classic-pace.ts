import type * as THREE from "three";

import { sampleFootTracks } from "./clips";

export function measureClassicPace(person: THREE.Object3D, clip: THREE.AnimationClip): number {
  if (!Number.isFinite(clip.duration) || clip.duration <= 0) return 0;
  const toe = (side: "Left" | "Right") =>
    person.getObjectByName(`mixamorig${side}ToeBase`) ??
    person.getObjectByName(`${side}ToeBase`) ??
    person.getObjectByName(`mixamorig${side}Foot`) ??
    person.getObjectByName(`${side}Foot`);
  const left = toe("Left");
  const right = toe("Right");
  if (!left || !right) return 0;
  const sampled = sampleFootTracks(person, clip, {}, left, right);
  if (!sampled) return 0;
  const { tracks, dt } = sampled;

  let sumX = 0;
  let sumZ = 0;
  let pathLen = 0;
  let switches = 0;
  let prevDown = -1;
  const deltas: [number, number][] = [];
  for (let i = 1; i < tracks.length; i++) {
    const prev = tracks[i - 1]!;
    const now = tracks[i]!;
    const down = now[0].y < now[1].y ? 0 : 1;
    if (prevDown !== -1 && down !== prevDown) switches++;
    prevDown = down;
    const dx = prev[down].x - now[down].x;
    const dz = prev[down].z - now[down].z;
    sumX += dx;
    sumZ += dz;
    pathLen += Math.hypot(dx, dz);
    deltas.push([dx, dz]);
  }
  const sumLen = Math.hypot(sumX, sumZ);
  if (switches < 1 || pathLen <= 1e-6 || sumLen / pathLen < 0.6) return 0;
  const dirX = sumX / sumLen;
  const dirZ = sumZ / sumLen;
  const slides = deltas.map(([dx, dz]) => (dx * dirX + dz * dirZ) / dt);
  slides.sort((a, b) => a - b);
  const pace = slides[Math.floor(slides.length / 2)] ?? 0;
  return pace >= 0.25 ? pace : 0;
}
