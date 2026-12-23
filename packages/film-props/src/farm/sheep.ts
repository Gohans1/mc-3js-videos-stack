import { addMaterialHook } from "film-stage/material-hooks";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

import { cloneBorrowedMaterial, createRng } from "../shared";
import { flattenByMaterial, type MaterialPart } from "./geometry";

export type SheepPose = "graze" | "browse" | "alert";
export const SHEEP_POSES: readonly SheepPose[] = ["graze", "browse", "alert"];

export interface SheepSpot {
  x: number;
  z: number;
  yaw: number;
  pose: SheepPose;
  scale?: number;
}

export interface SheepFlockOptions {
  model?: THREE.Object3D | null;
  facing?: "+z" | "-z" | "+x" | "-x";
  height?: number;
  spots: readonly SheepSpot[];
  heightAt?: (x: number, z: number) => number;
  neck?: { forward?: number; up?: number; span?: number };
  tint?: readonly [THREE.ColorRepresentation, THREE.ColorRepresentation];
  gain?: number;
  seed?: number;
}

export interface SheepFlockHandle {
  group: THREE.Group;
  meshes: Record<SheepPose, THREE.InstancedMesh[]>;
  update: (t: number) => void;
  dispose: () => void;
}

function proceduralSheep(): MaterialPart[] {
  const wool = new THREE.MeshStandardMaterial({ color: "#cdbfa6", roughness: 0.97 });
  const skin = new THREE.MeshStandardMaterial({ color: "#3a302a", roughness: 0.8 });
  const body = new THREE.SphereGeometry(0.5, 32, 20);
  const pos = body.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = 1 + 0.05 * Math.sin(x * 37) * Math.sin(y * 41) * Math.sin(z * 29);
    pos.setXYZ(i, x * 0.62 * n, y * 0.52 * n + 0.62, z * 1.15 * n);
  }
  body.computeVertexNormals();
  const head = new THREE.SphereGeometry(0.13, 20, 14);
  head.scale(0.8, 0.9, 1.35);
  head.translate(0, 0.86, 0.72);
  const legs: THREE.BufferGeometry[] = [];
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const l = new THREE.CylinderGeometry(0.035, 0.03, 0.42, 8);
      l.translate(sx * 0.15, 0.21, sz * 0.32);
      legs.push(l.toNonIndexed());
      l.dispose();
    }
  const headNi = head.index ? head.toNonIndexed() : head;
  if (headNi !== head) head.dispose();
  const skinParts = [headNi, ...legs];
  const skinGeo = mergeGeometries(skinParts, false)!;
  for (const g of skinParts) g.dispose();
  const bodyNi = body.index ? body.toNonIndexed() : body;
  if (bodyNi !== body) body.dispose();
  return [
    { geometry: bodyNi, material: wool },
    { geometry: skinGeo, material: skin },
  ];
}

const FACING_TURN: Record<NonNullable<SheepFlockOptions["facing"]>, number> = {
  "+z": 0,
  "-z": Math.PI,
  "+x": -Math.PI / 2,
  "-x": Math.PI / 2,
};

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function bendNeck(geo: THREE.BufferGeometry, pivotZ: number, pivotY: number, pose: NeckPose): void {
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
  const head = geo.getAttribute("aHead") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const w = head.getX(i);
    if (w <= 0) continue;
    const a = pose.angle * w;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const y = pos.getY(i) - pivotY;
    const z = pos.getZ(i) - pivotZ;
    pos.setY(i, pivotY + y * c - z * s - pose.drop * w);
    pos.setZ(i, pivotZ + y * s + z * c + pose.reach * w);
    const ny = nor.getY(i);
    const nz = nor.getZ(i);
    nor.setY(i, ny * c - nz * s);
    nor.setZ(i, ny * s + nz * c);
  }
  pos.needsUpdate = true;
  nor.needsUpdate = true;
}

interface NeckPose {
  angle: number;
  drop: number;
  reach: number;
}

function lowestHeadY(geo: THREE.BufferGeometry, pivotZ: number, pivotY: number, angle: number): number {
  const pos = geo.getAttribute("position") as THREE.BufferAttribute;
  const head = geo.getAttribute("aHead") as THREE.BufferAttribute;
  let low = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const w = head.getX(i);
    if (w < 0.98) continue;
    const y = pos.getY(i) - pivotY;
    const z = pos.getZ(i) - pivotZ;
    low = Math.min(low, pivotY + y * Math.cos(angle) - z * Math.sin(angle));
  }
  return low;
}

const NIBBLE_GLSL =  `
attribute float aHead;
uniform float uSheepTime;
uniform vec2 uSheepPivot;
uniform vec2 uSheepMotion;
vec3 sheepMotion(vec3 p, vec3 root) {
  float seed = fract(sin(dot(floor(root.xz * 7.0), vec2(12.9898, 78.233))) * 43758.5453);
  float t = uSheepTime + seed * 37.0;
  float bite = pow(0.5 + 0.5 * sin(t * 5.3), 6.0) * step(0.35, fract(t * 0.11 + seed));
  float nod = uSheepMotion.x * (0.5 * sin(t * 0.7) + bite);
  float turn = uSheepMotion.y * sin(t * 0.23 + seed * 6.28) * smoothstep(0.2, 0.8, fract(t * 0.05 + seed));
  float w = aHead;
  vec2 yz = p.yz - uSheepPivot;
  float a = nod * w;
  yz = vec2(yz.x * cos(a) - yz.y * sin(a), yz.x * sin(a) + yz.y * cos(a));
  p.yz = yz + uSheepPivot;
  float b = turn * w;
  vec2 xz = vec2(p.x, p.z - uSheepPivot.y);
  xz = vec2(xz.x * cos(b) + xz.y * sin(b), -xz.x * sin(b) + xz.y * cos(b));
  p.x = xz.x;
  p.z = xz.y + uSheepPivot.y;
  return p;
}
`;

function hookMotion(material: THREE.Material, uniforms: Record<string, THREE.IUniform>, key: string): void {
  addMaterialHook(material, {
    id: "farm-sheep-motion",
    key,
    uniforms,
    onBeforeCompile: (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${NIBBLE_GLSL}`)
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
{
  vec3 sheepRoot = vec3(0.0);
  #ifdef USE_INSTANCING
    sheepRoot = (modelMatrix * instanceMatrix[3]).xyz;
  #endif
  transformed = sheepMotion(transformed, sheepRoot);
}`,
        );
    },
  });
}

export const ANIMALS = { createSheepFlock: "Sheep flock" };

export function createSheepFlock(opts: SheepFlockOptions): SheepFlockHandle {
  const height = opts.height ?? 1.0;
  const ground = opts.heightAt ?? (() => 0);
  const rng = createRng(opts.seed ?? 41);
  const parts = opts.model ? flattenByMaterial(opts.model) : proceduralSheep();
  const turn = FACING_TURN[opts.facing ?? "+z"];
  const box = new THREE.Box3();
  for (const p of parts) {
    p.geometry.rotateY(turn);
    p.geometry.computeBoundingBox();
    box.union(p.geometry.boundingBox!);
  }
  const size = box.getSize(new THREE.Vector3());
  const k = height / Math.max(size.y, 1e-6);
  const centre = box.getCenter(new THREE.Vector3());
  for (const p of parts) {
    p.geometry.translate(-centre.x, -box.min.y, -centre.z);
    p.geometry.scale(k, k, k);
  }
  const len = size.z * k;
  const zMin = -len / 2;
  const neckF = opts.neck?.forward ?? 0.66;
  const neckU = opts.neck?.up ?? 0.66;
  const span = (opts.neck?.span ?? 0.22) * len;
  const pivotZ = zMin + neckF * len;
  const pivotY = neckU * height;
  for (const p of parts) {
    const pos = p.geometry.getAttribute("position") as THREE.BufferAttribute;
    const w = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const lift = smooth(0.2 * height, 0.42 * height, y);
      const ahead = smooth(pivotZ + span * 0.6, pivotZ + span * 1.6, pos.getZ(i)) * smooth(0.22 * height, 0.32 * height, y);
      w[i] = smooth(pivotZ, pivotZ + span, pos.getZ(i)) * Math.max(lift, ahead);
    }
    p.geometry.setAttribute("aHead", new THREE.BufferAttribute(w, 1));
  }

  const grazeAngle = 1.05;
  const grazeDrop = Math.max(0, Math.min(...parts.map((p) => lowestHeadY(p.geometry, pivotZ, pivotY, grazeAngle))) - 0.03 * height);
  const poses: Record<SheepPose, NeckPose> = {
    graze: { angle: grazeAngle, drop: grazeDrop, reach: grazeDrop * 0.45 },
    browse: { angle: grazeAngle * 0.55, drop: grazeDrop * 0.35, reach: grazeDrop * 0.2 },
    alert: { angle: -0.08, drop: 0, reach: 0 },
  };
  const motion: Record<SheepPose, [nod: number, turn: number]> = {
    graze: [0.05, 0.04],
    browse: [0.07, 0.1],
    alert: [0.03, 0.45],
  };

  const tintA = new THREE.Color(opts.tint?.[0] ?? "#fffaf0");
  const tintB = new THREE.Color(opts.tint?.[1] ?? "#e8d3ae");
  const time = { value: 0 };
  const group = new THREE.Group();
  group.name = "SheepFlock";
  const meshes: Record<SheepPose, THREE.InstancedMesh[]> = { graze: [], browse: [], alert: [] };
  const owned: { geo: THREE.BufferGeometry[]; mat: THREE.Material[] } = { geo: [], mat: [] };
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const tint = new THREE.Color();

  const tones = opts.spots.map(() => rng());
  for (const pose of SHEEP_POSES) {
    const spots = opts.spots.map((s, i) => ({ s, i })).filter(({ s }) => s.pose === pose);
    if (!spots.length) continue;
    const uniforms = {
      uSheepTime: time,
      uSheepPivot: { value: new THREE.Vector2(pivotY, pivotZ) },
      uSheepMotion: { value: new THREE.Vector2(...motion[pose]) },
    };
    for (const part of parts) {
      const geo = part.geometry.clone();
      bendNeck(geo, pivotZ, pivotY, poses[pose]);
      const mat = cloneBorrowedMaterial(part.material as THREE.MeshStandardMaterial);
      if (mat instanceof THREE.MeshStandardMaterial) {
        mat.roughness = Math.max(mat.roughness, 0.85);
        mat.metalness = 0;
      }
      hookMotion(mat, uniforms, `farm-sheep-${pose}`);
      const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
      hookMotion(depth, uniforms, `farm-sheep-depth-${pose}`);
      const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
      mesh.name = `Sheep_${pose}`;
      mesh.customDepthMaterial = depth;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      spots.forEach(({ s, i }, n) => {
        const sc = s.scale ?? 1;
        q.setFromAxisAngle(up, s.yaw);
        m4.compose(new THREE.Vector3(s.x, ground(s.x, s.z), s.z), q, new THREE.Vector3(sc, sc, sc));
        mesh.setMatrixAt(n, m4);
        tint.copy(tintA).lerp(tintB, tones[i]!).multiplyScalar(opts.gain ?? 1);
        mesh.setColorAt(n, tint);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      group.add(mesh);
      meshes[pose].push(mesh);
      owned.geo.push(geo);
      owned.mat.push(mat, depth);
    }
  }
  for (const p of parts) p.geometry.dispose();
  if (!opts.model) for (const p of parts) p.material.dispose();

  return {
    group,
    meshes,
    update: (t: number) => {
      time.value = Number.isFinite(t) ? t : 0;
    },
    dispose: () => {
      for (const list of Object.values(meshes)) for (const m of list) m.dispose();
      for (const g of owned.geo) g.dispose();
      for (const m of owned.mat) m.dispose();
      group.removeFromParent();
    },
  };
}

export type FlockArea = readonly (readonly [number, number])[];

export interface ScatterFlockOptions {
  area: FlockArea;
  count: number;
  avoid?: readonly (readonly [number, number, number])[];
  margin?: number;
  groupSize?: number;
  mix?: { graze: number; browse: number; alert: number };
  seed?: number;
}

export function insidePolygon(x: number, z: number, poly: FlockArea): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i]!;
    const [xj, zj] = poly[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distanceToEdge(x: number, z: number, poly: FlockArea): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j]!;
    const [bx, bz] = poly[i]!;
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)));
  }
  return best;
}

export function scatterFlock(opts: ScatterFlockOptions): SheepSpot[] {
  const rng = createRng(opts.seed ?? 9);
  const margin = opts.margin ?? 1.2;
  const mix = opts.mix ?? { graze: 0.7, browse: 0.15, alert: 0.15 };
  const total = mix.graze + mix.browse + mix.alert;
  const ok = (x: number, z: number) =>
    insidePolygon(x, z, opts.area) &&
    distanceToEdge(x, z, opts.area) > margin &&
    !(opts.avoid ?? []).some(([ax, az, r]) => Math.hypot(x - ax, z - az) < r);
  const xs = opts.area.map((p) => p[0]);
  const zs = opts.area.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  const groups = Math.max(1, Math.round(opts.count / (opts.groupSize ?? 6)));
  const centres: Array<{ x: number; z: number; heading: number }> = [];
  for (let tries = 0; centres.length < groups && tries < 4000; tries++) {
    const x = x0 + rng() * (x1 - x0);
    const z = z0 + rng() * (z1 - z0);
    if (!ok(x, z) || centres.some((c) => Math.hypot(c.x - x, c.z - z) < 6)) continue;
    centres.push({ x, z, heading: rng() * Math.PI * 2 });
  }
  if (!centres.length) return [];
  const out: SheepSpot[] = [];
  const gauss = () => {
    const u = Math.max(1e-6, rng());
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
  };
  for (let tries = 0; out.length < opts.count && tries < opts.count * 400; tries++) {
    const c = centres[out.length % centres.length]!;
    const x = c.x + gauss() * 2.4;
    const z = c.z + gauss() * 2.4;
    if (!ok(x, z) || out.some((s) => Math.hypot(s.x - x, s.z - z) < 1.25)) continue;
    const r = rng() * total;
    const pose: SheepPose = r < mix.graze ? "graze" : r < mix.graze + mix.browse ? "browse" : "alert";
    out.push({ x, z, yaw: c.heading + gauss() * 0.9, pose, scale: 0.86 + rng() * 0.2 });
  }
  return out;
}
