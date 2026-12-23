import * as THREE from "three";

import type { Obstacle } from "./body-solids";

const E = 0.004;
const STEP = 0.004;

export function uphill(solid: Obstacle, p: THREE.Vector3) {
  const at = (x: number, y: number, z: number) => solid(new THREE.Vector3(x, y, z).add(p));
  return new THREE.Vector3(
    at(E, 0, 0) - at(-E, 0, 0),
    at(0, E, 0) - at(0, -E, 0),
    at(0, 0, E) - at(0, 0, -E),
  ).normalize();
}

function march(solid: Obstacle, p: THREE.Vector3, way: THREE.Vector3, radius: number) {
  const q = p.clone();
  for (let i = 0; i < 48; i++) {
    const gap = radius - solid(q);
    if (gap < 1e-4) break;
    q.addScaledVector(way, Math.max(gap, STEP / 2));
  }
  return q.sub(p);
}

function nearSide(solid: Obstacle, from: THREE.Vector3, p: THREE.Vector3, radius: number) {
  const start = from.clone();
  const under = radius - solid(start);
  if (under > 0) start.addScaledVector(uphill(solid, start), under + STEP);
  const way = p.clone().sub(start);
  const length = way.length();
  way.normalize();
  const hit = new THREE.Vector3();
  for (let t = 0, i = 0; i < 96; i++) {
    const gap = solid(hit.copy(start).addScaledVector(way, t)) - radius;
    if (gap < 1e-3) break;
    if (t >= length) return hit.set(0, 0, 0);
    t = Math.min(length, t + Math.max(gap, STEP));
  }
  const face = uphill(solid, hit);
  hit.addScaledVector(face, radius - solid(hit));
  return face.multiplyScalar(Math.max(hit.sub(p).dot(face), 0));
}

export function wayOut(
  solid: Obstacle,
  from: THREE.Vector3,
  p: THREE.Vector3,
  radius: number,
  side: 1 | -1,
  lead: THREE.Vector3 = p,
) {
  if (solid.shift) return solid.shift(p, from, radius);
  if (!solid.away) return nearSide(solid, from, p, radius);
  return solid(p) >= radius ? new THREE.Vector3() : march(solid, p, solid.away(lead, side), radius);
}
