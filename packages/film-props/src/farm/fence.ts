import { metreBox } from "film-stage/assets";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { createRng, disposeObject3D } from "../shared";
import { applyGroundGrime, type FarmPaint, type FarmSurfaces, paintedWood, TRIM_WHITE } from "./materials";

export type FencePoint = readonly [x: number, z: number];

export interface PaddockFenceOptions {
  path: readonly FencePoint[];
  closed?: boolean;
  height?: number;
  rails?: number;
  postSpacing?: number;
  postSize?: number;
  gates?: readonly { at: FencePoint; width?: number }[];
  skipInside?: (x: number, z: number) => boolean;
  heightAt?: (x: number, z: number) => number;
  paint?: FarmPaint;
  surfaces?: FarmSurfaces;
  seed?: number;
}

export interface PaddockFenceHandle {
  group: THREE.Group;
  posts: readonly THREE.Vector3[];
  length: number;
  pointAt: (distance: number) => THREE.Vector3;
  dispose: () => void;
}

export function createPaddockFence(opts: PaddockFenceOptions): PaddockFenceHandle {
  const height = opts.height ?? 1.25;
  const railsN = Math.max(1, Math.round(opts.rails ?? 3));
  const spacing = opts.postSpacing ?? 2.4;
  const post = opts.postSize ?? 0.11;
  const rng = createRng(opts.seed ?? 5);
  const ground = opts.heightAt ?? (() => 0);
  const material = applyGroundGrime(paintedWood(opts.surfaces, "fence", opts.paint ?? TRIM_WHITE, opts.seed ?? 5), {
    height: 0.35,
    strength: 0.55,
  });

  const pts = opts.path.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(pts, opts.closed ?? false, "centripetal");
  const length = curve.getLength();
  const bays = Math.max(1, Math.round(length / spacing));
  const nearest = ([gx, gz]: FencePoint) => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i <= 600; i++) {
      const p = curve.getPointAt(i / 600);
      const d = Math.hypot(p.x - gx, p.z - gz);
      if (d < bestD) {
        bestD = d;
        best = (i / 600) * length;
      }
    }
    return best;
  };
  const gaps = (opts.gates ?? []).map((g) => {
    const c = nearest(g.at);
    const w = g.width ?? 3.2;
    return [c - w / 2, c + w / 2] as const;
  });
  const inGap = (d: number) => gaps.some(([a, b]) => d > a + 0.05 && d < b - 0.05);
  const skip = opts.skipInside ?? (() => false);

  const pieces: THREE.BufferGeometry[] = [];
  const postsAt: THREE.Vector3[] = [];
  const place = (g: THREE.BufferGeometry, m: THREE.Matrix4) => {
    g.applyMatrix4(m);
    pieces.push(g);
  };

  const postGeo = () => {
    const g = metreBox(post, height + 0.06, post);
    g.translate(0, (height + 0.06) / 2, 0);
    const cap = new THREE.ConeGeometry(post * 0.72, 0.06, 4, 1);
    cap.rotateY(Math.PI / 4);
    cap.translate(0, height + 0.09, 0);
    const gNi = g.index ? g.toNonIndexed() : g;
    const capNi = cap.index ? cap.toNonIndexed() : cap;
    if (gNi !== g) g.dispose();
    if (capNi !== cap) cap.dispose();
    const merged = mergeGeometries([gNi, capNi], false)!;
    gNi.dispose();
    capNi.dispose();
    return merged;
  };

  const stations: number[] = [];
  for (let i = 0; i <= bays; i++) {
    const d = (i / bays) * length;
    if (opts.closed && i === bays) break;
    if (inGap(d) || gaps.some(([a, b]) => Math.abs(d - a) < 0.8 || Math.abs(d - b) < 0.8)) continue;
    stations.push(d);
  }
  for (const [a, b] of gaps) stations.push(a, b);
  stations.sort((x, y) => x - y);
  if (opts.closed && stations.length) stations.push(stations[0]! + length);
  const at = (d: number) => {
    const u = (((d / length) % 1) + 1) % 1;
    const p = curve.getPointAt(opts.closed ? u : Math.min(1, d / length));
    p.y = ground(p.x, p.z);
    return p;
  };

  const seen = new Set<number>();
  for (const d of stations) {
    const key = Math.round((opts.closed ? (((d % length) + length) % length) : d) * 1000);
    if (seen.has(key)) continue;
    seen.add(key);
    const p = at(d);
    if (skip(p.x, p.z)) continue;
    postsAt.push(p);
    const tangent = curve.getTangentAt((((d / length) % 1) + 1) % 1);
    const yaw = Math.atan2(tangent.x, tangent.z);
    const gatePost = gaps.some(([a, b]) => Math.abs(d - a) < 1e-6 || Math.abs(d - b) < 1e-6);
    const scale = gatePost ? 1.35 : 1;
    const m = new THREE.Matrix4().compose(
      p.clone().add(new THREE.Vector3(0, -0.05, 0)),
      new THREE.Quaternion().setFromEuler(new THREE.Euler((rng() - 0.5) * 0.03, yaw + (rng() - 0.5) * 0.12, (rng() - 0.5) * 0.03)),
      new THREE.Vector3(scale, gatePost ? 1.05 : 1, scale),
    );
    place(postGeo(), m);
  }

  const railH = 0.13;
  const railT = 0.032;
  const railYs = Array.from({ length: railsN }, (_, k) => height - 0.1 - (k * (height - 0.35)) / Math.max(1, railsN - 1));
  for (let i = 0; i < stations.length - 1; i++) {
    const d0 = stations[i]!;
    const d1 = stations[i + 1]!;
    if (inGap((d0 + d1) / 2)) continue;
    const a = at(d0);
    const b = at(d1);
    if (skip(a.x, a.z) || skip(b.x, b.z)) continue;
    const span = new THREE.Vector3().subVectors(b, a);
    const flat = Math.hypot(span.x, span.z);
    const yaw = Math.atan2(span.x, span.z);
    const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(post / 2 + railT / 2);
    for (const y of railYs) {
      const sag = (rng() - 0.3) * 0.025;
      const len = Math.hypot(flat, span.y) + post * 0.9;
      const g = metreBox(railT, railH, len);
      const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5).add(side);
      mid.y += y - sag;
      const pitch = -Math.atan2(span.y, flat);
      const m = new THREE.Matrix4().compose(
        mid,
        new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, (rng() - 0.5) * 0.02, "YXZ")),
        new THREE.Vector3(1, 1, 1),
      );
      place(g, m);
    }
  }

  const group = new THREE.Group();
  group.name = "PaddockFence";
  const nonIndexed = pieces.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    return n;
  });
  const merged = nonIndexed.length > 0 ? mergeGeometries(nonIndexed, false) : null;
  for (const g of nonIndexed) g.dispose();
  if (merged) {
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = "FencePostsAndRails";
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  for (const [g0, g1] of gaps) group.add(buildGate(curve, length, g0, g1, height * 0.98, material, ground));
  if (!merged && gaps.length === 0) material.dispose();

  return {
    group,
    posts: postsAt,
    length,
    pointAt: at,
    dispose: () => disposeObject3D(group),
  };
}

function buildGate(
  curve: THREE.Curve<THREE.Vector3>,
  length: number,
  d0: number,
  d1: number,
  height: number,
  material: THREE.Material,
  ground: (x: number, z: number) => number,
): THREE.Group {
  const wrap = (d: number) => (((d / length) % 1) + 1) % 1;
  const a = curve.getPointAt(wrap(d0));
  const b = curve.getPointAt(wrap(d1));
  a.y = ground(a.x, a.z);
  const span = new THREE.Vector3().subVectors(b, a);
  const w = Math.hypot(span.x, span.z) - 0.12;
  const gate = new THREE.Group();
  gate.name = "FenceGate";
  gate.position.copy(a);
  gate.rotation.y = Math.atan2(-span.z, span.x);
  const pieces: THREE.BufferGeometry[] = [];
  const bar = (len: number, x: number, y: number, rotZ = 0) => {
    const g = metreBox(len, 0.1, 0.045);
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, rotZ)), new THREE.Vector3(1, 1, 1)));
    pieces.push(g.toNonIndexed());
    g.dispose();
  };
  const x0 = 0.08;
  for (const y of [0.25, height * 0.55, height - 0.08]) bar(w, x0 + w / 2, y);
  for (const x of [x0 + 0.05, x0 + w - 0.05]) {
    const g = metreBox(0.1, height - 0.1, 0.05);
    g.translate(x, 0.2 + (height - 0.1) / 2, 0);
    pieces.push(g.toNonIndexed());
    g.dispose();
  }
  const diag = Math.atan2(height - 0.33, w - 0.1);
  bar(Math.hypot(w - 0.1, height - 0.33), x0 + w / 2, 0.25 + (height - 0.33) / 2, diag);
  const merged = mergeGeometries(pieces, false);
  for (const g of pieces) g.dispose();
  if (merged) {
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    gate.add(mesh);
  }
  return gate;
}
