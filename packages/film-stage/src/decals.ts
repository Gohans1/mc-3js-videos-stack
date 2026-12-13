import {
  area as polyArea,
  center as polyCenter,
  fracture as fracturePolygon,
  impactBias,
  type Point,
  type Polygon,
  rectangle,
  sampleImpulse,
  seededRandom,
} from "@abeall/fracture/algorithm";
import * as THREE from "three";
import { CONTAINED, INTERSECTED, MeshBVH, NOT_INTERSECTED } from "three-mesh-bvh";

import { mulberry32 } from "./random";

export type DecalVec3 = readonly [number, number, number] | THREE.Vector3;

export interface DecalGeometryOptions {
  maxAngle?: number;
  local?: boolean;
  normalOffset?: number;
  useBvh?: boolean;
}

interface DecalVertex {
  position: THREE.Vector3;
  normal: THREE.Vector3;
}

const TAU = Math.PI * 2;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const positiveOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

function toVec3(input: DecalVec3 | undefined, fallback: readonly [number, number, number]): THREE.Vector3 {
  if (input instanceof THREE.Vector3) {
    return new THREE.Vector3(
      finiteOr(input.x, fallback[0]),
      finiteOr(input.y, fallback[1]),
      finiteOr(input.z, fallback[2]),
    );
  }
  if (input) {
    return new THREE.Vector3(
      finiteOr(input[0], fallback[0]),
      finiteOr(input[1], fallback[1]),
      finiteOr(input[2], fallback[2]),
    );
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

function orientationToQuaternion(orientation: THREE.Euler | THREE.Quaternion | DecalVec3): THREE.Quaternion {
  if (orientation instanceof THREE.Quaternion) return orientation.clone().normalize();
  if (orientation instanceof THREE.Euler) return new THREE.Quaternion().setFromEuler(orientation);
  const normal = toVec3(orientation, [0, 1, 0]);
  if (normal.lengthSq() < 1e-10) normal.set(0, 1, 0);
  normal.normalize();
  const up = Math.abs(normal.y) < 0.98 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const m = new THREE.Matrix4().lookAt(normal, new THREE.Vector3(0, 0, 0), up);
  return new THREE.Quaternion().setFromRotationMatrix(m);
}

function clipPolygonAgainstPlane(
  inVertices: DecalVertex[],
  planeNormal: THREE.Vector3,
  halfExtent: number,
): DecalVertex[] {
  const out: DecalVertex[] = [];
  if (inVertices.length < 3) return out;

  const interpolate = (a: DecalVertex, b: DecalVertex, t: number): DecalVertex => ({
    position: new THREE.Vector3().lerpVectors(a.position, b.position, t),
    normal: new THREE.Vector3().lerpVectors(a.normal, b.normal, t).normalize(),
  });

  const clipTri = (v0: DecalVertex, v1: DecalVertex, v2: DecalVertex): void => {
    const d0 = v0.position.dot(planeNormal) - halfExtent;
    const d1 = v1.position.dot(planeNormal) - halfExtent;
    const d2 = v2.position.dot(planeNormal) - halfExtent;

    const out0 = d0 > 0;
    const out1 = d1 > 0;
    const out2 = d2 > 0;
    const totalOut = (out0 ? 1 : 0) + (out1 ? 1 : 0) + (out2 ? 1 : 0);

    if (totalOut === 3) return;
    if (totalOut === 0) {
      out.push(v0, v1, v2);
      return;
    }

    if (totalOut === 1) {
      if (out0) {
        const n1 = interpolate(v0, v1, d0 / (d0 - d1));
        const n2 = interpolate(v0, v2, d0 / (d0 - d2));
        out.push(n1, v1, v2, n1, v2, n2);
      } else if (out1) {
        const n1 = interpolate(v1, v2, d1 / (d1 - d2));
        const n2 = interpolate(v1, v0, d1 / (d1 - d0));
        out.push(n1, v2, v0, n1, v0, n2);
      } else {
        const n1 = interpolate(v2, v0, d2 / (d2 - d0));
        const n2 = interpolate(v2, v1, d2 / (d2 - d1));
        out.push(n1, v0, v1, n1, v1, n2);
      }
      return;
    }

    if (!out0) {
      const n1 = interpolate(v0, v1, d0 / (d0 - d1));
      const n2 = interpolate(v0, v2, d0 / (d0 - d2));
      out.push(v0, n1, n2);
    } else if (!out1) {
      const n1 = interpolate(v1, v2, d1 / (d1 - d2));
      const n2 = interpolate(v1, v0, d1 / (d1 - d0));
      out.push(v1, n1, n2);
    } else {
      const n1 = interpolate(v2, v0, d2 / (d2 - d0));
      const n2 = interpolate(v2, v1, d2 / (d2 - d1));
      out.push(v2, n1, n2);
    }
  };

  for (let i = 0; i < inVertices.length; i += 3) {
    clipTri(inVertices[i], inVertices[i + 1], inVertices[i + 2]);
  }
  return out;
}

const CLIP_PLANES: readonly [THREE.Vector3, 0 | 1 | 2][] = [
  [new THREE.Vector3(1, 0, 0), 0],
  [new THREE.Vector3(-1, 0, 0), 0],
  [new THREE.Vector3(0, 1, 0), 1],
  [new THREE.Vector3(0, -1, 0), 1],
  [new THREE.Vector3(0, 0, 1), 2],
  [new THREE.Vector3(0, 0, -1), 2],
];

export function createDecalGeometry(
  mesh: THREE.Mesh,
  position: DecalVec3,
  orientation: THREE.Euler | THREE.Quaternion | DecalVec3,
  size: DecalVec3 | number,
  opts: DecalGeometryOptions = {},
): THREE.BufferGeometry {
  const posVec = toVec3(position, [0, 0, 0]);
  const quat = orientationToQuaternion(orientation);
  const sizeVec =
    typeof size === "number"
      ? new THREE.Vector3(positiveOr(size, 1), positiveOr(size, 1), positiveOr(size, 1))
      : new THREE.Vector3(
          positiveOr(size instanceof THREE.Vector3 ? size.x : size[0], 1),
          positiveOr(size instanceof THREE.Vector3 ? size.y : size[1], 1),
          positiveOr(size instanceof THREE.Vector3 ? size.z : size[2], 1),
        );

  const maxAngle = clamp(finiteOr(opts.maxAngle, Math.PI * 0.45), 0.05, Math.PI);
  const minDot = Math.cos(maxAngle);
  const local = opts.local ?? true;
  const normalOffset = Math.max(0, finiteOr(opts.normalOffset, 0.002));

  mesh.updateMatrixWorld(true);
  const projectorMatrix = new THREE.Matrix4().compose(posVec, quat, new THREE.Vector3(1, 1, 1));
  const projectorMatrixInverse = projectorMatrix.clone().invert();
  const meshToProjector = new THREE.Matrix4().multiplyMatrices(
    projectorMatrixInverse,
    mesh.matrixWorld,
  );
  const normalToProjector = new THREE.Matrix3().getNormalMatrix(meshToProjector);

  const srcGeo = mesh.geometry;
  const posAttr = srcGeo.getAttribute("position");
  const normAttr = srcGeo.getAttribute("normal");
  if (!posAttr) {
    return new THREE.BufferGeometry();
  }

  const geomWithBvh = srcGeo as THREE.BufferGeometry & { boundsTree?: MeshBVH };
  const bvh = geomWithBvh.boundsTree ?? (opts.useBvh ? new MeshBVH(srcGeo, { indirect: true }) : null);
  const index = srcGeo.index;
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(posAttr.count / 3);
  const candidateTris: number[] = [];

  if (bvh) {
    const projectorToMesh = meshToProjector.clone().invert();
    const half = sizeVec.clone().multiplyScalar(0.5);
    const localBox = new THREE.Box3();
    const corner = new THREE.Vector3();
    for (let cx = -1; cx <= 1; cx += 2) {
      for (let cy = -1; cy <= 1; cy += 2) {
        for (let cz = -1; cz <= 1; cz += 2) {
          corner.set(cx * half.x, cy * half.y, cz * half.z).applyMatrix4(projectorToMesh);
          localBox.expandByPoint(corner);
        }
      }
    }
    bvh.shapecast({
      intersectsBounds: (box) => {
        if (!localBox.intersectsBox(box)) return NOT_INTERSECTED;
        return localBox.containsBox(box) ? CONTAINED : INTERSECTED;
      },
      intersectsRange: (offset, count) => {
        for (let i = 0; i < count; i++) {
          candidateTris.push(bvh.indirect ? bvh.resolveTriangleIndex(offset + i) : offset + i);
        }
        return false;
      },
    });
  } else {
    for (let t = 0; t < triCount; t++) candidateTris.push(t);
  }

  const halfExtents: readonly [number, number, number] = [
    sizeVec.x * 0.5,
    sizeVec.y * 0.5,
    sizeVec.z * 0.5,
  ];
  const collected: DecalVertex[] = [];
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();

  const readVert = (vIdx: number): DecalVertex => {
    const p = new THREE.Vector3().fromBufferAttribute(posAttr, vIdx).applyMatrix4(meshToProjector);
    const n = normAttr
      ? new THREE.Vector3().fromBufferAttribute(normAttr, vIdx).applyMatrix3(normalToProjector).normalize()
      : new THREE.Vector3(0, 0, 1);
    return { position: p, normal: n };
  };

  for (let ci = 0; ci < candidateTris.length; ci++) {
    const t = candidateTris[ci];
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

    const v0 = readVert(i0);
    const v1 = readVert(i1);
    const v2 = readVert(i2);

    e1.subVectors(v1.position, v0.position);
    e2.subVectors(v2.position, v0.position);
    faceN.crossVectors(e1, e2);
    if (faceN.lengthSq() < 1e-12) continue;
    faceN.normalize();
    if (faceN.z < minDot) continue;

    if (!normAttr) {
      v0.normal.copy(faceN);
      v1.normal.copy(faceN);
      v2.normal.copy(faceN);
    }

    let poly: DecalVertex[] = [v0, v1, v2];
    for (let p = 0; p < CLIP_PLANES.length && poly.length > 0; p++) {
      const [planeNormal, axis] = CLIP_PLANES[p];
      poly = clipPolygonAgainstPlane(poly, planeNormal, halfExtents[axis]);
    }
    for (let k = 0; k < poly.length; k++) {
      collected.push(poly[k]);
    }
  }

  const outPositions = new Float32Array(collected.length * 3);
  const outNormals = new Float32Array(collected.length * 3);
  const outUvs = new Float32Array(collected.length * 2);
  const normalToWorld = new THREE.Matrix3().getNormalMatrix(projectorMatrix);

  for (let i = 0; i < collected.length; i++) {
    const v = collected[i];
    const u = 0.5 + v.position.x / sizeVec.x;
    const vCoord = 0.5 + v.position.y / sizeVec.y;
    const p = v.position.clone().addScaledVector(v.normal, normalOffset);
    const n = v.normal.clone();
    if (!local) {
      p.applyMatrix4(projectorMatrix);
      n.applyMatrix3(normalToWorld).normalize();
    }
    outPositions[i * 3] = p.x;
    outPositions[i * 3 + 1] = p.y;
    outPositions[i * 3 + 2] = p.z;
    outNormals[i * 3] = n.x;
    outNormals[i * 3 + 1] = n.y;
    outNormals[i * 3 + 2] = n.z;
    outUvs[i * 2] = clamp(u, 0, 1);
    outUvs[i * 2 + 1] = clamp(vCoord, 0, 1);
  }

  const outGeo = new THREE.BufferGeometry();
  outGeo.setAttribute("position", new THREE.BufferAttribute(outPositions, 3));
  outGeo.setAttribute("normal", new THREE.BufferAttribute(outNormals, 3));
  outGeo.setAttribute("uv", new THREE.BufferAttribute(outUvs, 2));
  outGeo.computeBoundingSphere();
  return outGeo;
}

export type DecalKind = "scorch" | "bullet" | "footprint" | "splatter" | "blood" | "mud";

function buildDecalTexture(kind: DecalKind, size = 64, seed = 13): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const rand = mulberry32(seed + kind.charCodeAt(0) * 31);
  const drops: { x: number; y: number; r: number }[] = [];
  for (let i = 0; i < 12; i++) {
    const a = rand() * TAU;
    const d = 0.25 + rand() * 0.6;
    drops.push({ x: Math.cos(a) * d, y: Math.sin(a) * d, r: 0.06 + rand() * 0.14 });
  }

  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      const r = Math.hypot(nx, ny);
      const ang = Math.atan2(ny, nx);
      const jagged = 0.08 * Math.sin(ang * 7) + 0.05 * Math.cos(ang * 13);
      let cr = 30;
      let cg = 28;
      let cb = 26;
      let alpha = 0;

      if (kind === "scorch") {
        alpha = clamp(Math.pow(Math.max(0, 1 - (r + jagged)), 1.6), 0, 1);
        const ember = clamp(1 - r * 2.5, 0, 1);
        cr = Math.round(18 + ember * 26);
        cg = Math.round(16 + ember * 14);
        cb = Math.round(15 + ember * 8);
      } else if (kind === "bullet") {
        const hole = r < 0.24 ? 1 : 0;
        const rim = Math.exp(-Math.pow((r - 0.32) / 0.11, 2));
        const cracks = clamp(Math.pow(Math.max(0, Math.cos(ang * 6 + 0.4)), 14) * (1 - r), 0, 1);
        alpha = clamp(hole + rim * 0.85 + cracks * 0.65, 0, 1) * (r < 0.92 ? 1 : 0);
        const shade = hole ? 14 : rim > 0.3 ? 110 : 52;
        cr = shade;
        cg = shade;
        cb = shade;
      } else if (kind === "footprint") {
        const sole = Math.hypot(nx * 1.9, (ny - 0.22) * 1.35) < 0.62;
        const heel = Math.hypot(nx * 2.1, (ny + 0.48) * 2.0) < 0.52;
        alpha = sole || heel ? 0.72 : 0;
        cr = 58;
        cg = 46;
        cb = 36;
      } else {
        let blob = clamp(1 - Math.pow(Math.max(0, r + jagged * 1.6), 1.8), 0, 1);
        for (let i = 0; i < drops.length; i++) {
          const d = Math.hypot(nx - drops[i].x, ny - drops[i].y);
          blob = Math.max(blob, clamp(1 - d / drops[i].r, 0, 1));
        }
        alpha = blob * (kind === "splatter" ? 0.55 : 0.88);
        if (kind === "blood") {
          cr = 105;
          cg = 12;
          cb = 12;
        } else if (kind === "mud") {
          cr = 74;
          cg = 56;
          cb = 38;
        } else {
          cr = 175;
          cg = 212;
          cb = 235;
        }
      }

      const idx = (y * size + x) * 4;
      data[idx] = cr;
      data[idx + 1] = cg;
      data[idx + 2] = cb;
      data[idx + 3] = Math.round(clamp(alpha, 0, 1) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export interface DecalPoolOptions {
  maxDecals?: number;
  textureSize?: number;
  polygonOffsetFactor?: number;
  polygonOffsetUnits?: number;
  maxAngle?: number;
  seed?: number;
}

export interface DecalStampOptions {
  kind?: DecalKind;
  opacity?: number;
  color?: THREE.ColorRepresentation;
  material?: THREE.Material;
  maxAngle?: number;
  useBvh?: boolean;
}

export interface DecalPoolHandle {
  group: THREE.Group;
  readonly count: number;
  readonly maxDecals: number;
  stamp: (
    targetMesh: THREE.Mesh,
    position: DecalVec3,
    orientationOrNormal: THREE.Euler | THREE.Quaternion | DecalVec3,
    size: DecalVec3 | number,
    opts?: DecalKind | DecalStampOptions,
  ) => THREE.Mesh | null;
  clear: () => void;
  dispose: () => void;
}

export function createDecalPool(opts: DecalPoolOptions = {}): DecalPoolHandle {
  const maxDecals = clamp(Math.round(positiveOr(opts.maxDecals, 64)), 1, 1024);
  const textureSize = clamp(Math.round(positiveOr(opts.textureSize, 64)), 16, 256);
  const polyFactor = finiteOr(opts.polygonOffsetFactor, -4);
  const polyUnits = finiteOr(opts.polygonOffsetUnits, -4);
  const defaultMaxAngle = clamp(finiteOr(opts.maxAngle, Math.PI * 0.45), 0.05, Math.PI);
  const seed = Math.round(finiteOr(opts.seed, 19));

  const group = new THREE.Group();
  group.name = "decal-pool";

  const textures = new Map<DecalKind, THREE.DataTexture>();
  const baseMaterials = new Map<DecalKind, THREE.MeshStandardMaterial>();

  const getMaterialForKind = (kind: DecalKind): THREE.MeshStandardMaterial => {
    const cached = baseMaterials.get(kind);
    if (cached) return cached;
    const tex = buildDecalTexture(kind, textureSize, seed);
    textures.set(kind, tex);
    const mat = new THREE.MeshStandardMaterial({
      name: `decal-${kind}`,
      map: tex,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: polyFactor,
      polygonOffsetUnits: polyUnits,
      roughness: kind === "splatter" || kind === "blood" ? 0.18 : 0.88,
      metalness: 0,
    });
    baseMaterials.set(kind, mat);
    return mat;
  };

  const slots: THREE.Mesh[] = [];
  let cursor = 0;

  const stamp: DecalPoolHandle["stamp"] = (
    targetMesh,
    position,
    orientationOrNormal,
    size,
    kindOrOpts = "scorch",
  ) => {
    const sOpts: DecalStampOptions =
      typeof kindOrOpts === "string" ? { kind: kindOrOpts } : kindOrOpts;
    const kind = sOpts.kind ?? "scorch";
    const geo = createDecalGeometry(targetMesh, position, orientationOrNormal, size, {
      local: true,
      maxAngle: sOpts.maxAngle ?? defaultMaxAngle,
      useBvh: sOpts.useBvh,
    });
    if (!geo.getAttribute("position") || geo.getAttribute("position").count === 0) {
      geo.dispose();
      return null;
    }

    let mat: THREE.Material;
    let ownedCustomMat: THREE.Material | null = null;
    if (sOpts.material) {
      mat = sOpts.material;
    } else {
      const base = getMaterialForKind(kind);
      if (sOpts.opacity !== undefined || sOpts.color !== undefined) {
        const cloned = base.clone();
        if (sOpts.opacity !== undefined) cloned.opacity = clamp(sOpts.opacity, 0, 1);
        if (sOpts.color !== undefined) cloned.color.set(sOpts.color);
        ownedCustomMat = cloned;
        mat = cloned;
      } else {
        mat = base;
      }
    }

    const posVec = toVec3(position, [0, 0, 0]);
    const quat = orientationToQuaternion(orientationOrNormal);

    let decalMesh: THREE.Mesh;
    if (slots.length < maxDecals) {
      decalMesh = new THREE.Mesh(geo, mat);
      decalMesh.name = `decal-${kind}-${slots.length}`;
      decalMesh.renderOrder = 2;
      decalMesh.userData.__ownedDecalMat = ownedCustomMat;
      slots.push(decalMesh);
      group.add(decalMesh);
    } else {
      const idx = cursor % maxDecals;
      decalMesh = slots[idx];
      const prevOwned = decalMesh.userData.__ownedDecalMat as THREE.Material | null | undefined;
      if (prevOwned) prevOwned.dispose();
      decalMesh.geometry.dispose();
      decalMesh.geometry = geo;
      decalMesh.material = mat;
      decalMesh.userData.__ownedDecalMat = ownedCustomMat;
    }
    cursor++;

    decalMesh.position.copy(posVec);
    decalMesh.quaternion.copy(quat);
    decalMesh.visible = true;
    return decalMesh;
  };

  const clear = (): void => {
    for (let i = 0; i < slots.length; i++) {
      const prevOwned = slots[i].userData.__ownedDecalMat as THREE.Material | null | undefined;
      if (prevOwned) {
        prevOwned.dispose();
        slots[i].userData.__ownedDecalMat = null;
      }
      slots[i].removeFromParent();
      slots[i].geometry.dispose();
    }
    slots.length = 0;
    cursor = 0;
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    clear();
    group.removeFromParent();
    for (const mat of baseMaterials.values()) mat.dispose();
    baseMaterials.clear();
    for (const tex of textures.values()) tex.dispose();
    textures.clear();
  };

  return {
    group,
    get count() {
      return slots.length;
    },
    maxDecals,
    stamp,
    clear,
    dispose,
  };
}

export type ImpactSurfaceKind = "concrete" | "metal" | "wood" | "dirt" | "water" | "glass";

export interface ImpactEvent {
  time?: number;
  position: DecalVec3;
  normal: DecalVec3;
  impulse: number;
  surfaceKind: ImpactSurfaceKind;
  targetMesh?: THREE.Mesh;
}

export interface ImpactVfxBridgeOptions {
  maxDecals?: number;
  maxWaterRings?: number;
  sparksPerImpact?: number;
  maxSparkEvents?: number;
  seed?: number;
}

export interface ImpactVfxBridgeHandle {
  group: THREE.Group;
  decalPool: DecalPoolHandle;
  waterRingsMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  sparksMesh: THREE.InstancedMesh;
  recordImpact: (event: ImpactEvent) => void;
  clearImpacts: () => void;
  update: (t: number) => void;
  dispose: () => void;
}

const MAX_BRIDGE_RINGS = 16;

const CAUCHY_RING_VERTEX = `
out vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CAUCHY_RING_FRAGMENT = `
precision highp float;
uniform float uTime;
uniform int uRingCount;
uniform vec4 uRings[${MAX_BRIDGE_RINGS}];
uniform vec2 uRingParams[${MAX_BRIDGE_RINGS}];
in vec3 vWorldPos;
out vec4 fragColor;

void main() {
  float accum = 0.0;
  for (int i = 0; i < ${MAX_BRIDGE_RINGS}; i++) {
    if (i >= uRingCount) break;
    vec4 rData = uRings[i];
    float age = uTime - rData.w;
    if (age <= 0.0 || age > 4.0) continue;
    float dist = length(vWorldPos.xz - rData.xz);
    float amp = uRingParams[i].x;
    float cSpeed = uRingParams[i].y;
    float front = cSpeed * age;
    float dWave = (dist - front) / max(0.35 + age * 0.45, 0.2);
    float waveEnv = exp(-(dWave * dWave));
    float k = 6.28318 / max(0.42 + age * 0.28, 0.2);
    float omega = sqrt(9.81 * k);
    float ring = max(0.0, cos(k * dist - omega * age)) * waveEnv * exp(-age * 0.95) * amp;
    accum += ring;
  }
  float a = clamp(accum * 0.72, 0.0, 0.95);
  if (a < 0.004) discard;
  fragColor = vec4(vec3(0.86, 0.95, 1.0) * (1.2 + accum * 0.6), a);
}
`;

interface SparkBurstRecord {
  time: number;
  origin: THREE.Vector3;
  normal: THREE.Vector3;
  impulse: number;
  color: THREE.Color;
  seed: number;
}

export function createImpactVfxBridge(
  scene: THREE.Scene | THREE.Group,
  opts: ImpactVfxBridgeOptions = {},
): ImpactVfxBridgeHandle {
  const maxWaterRings = clamp(Math.round(positiveOr(opts.maxWaterRings, MAX_BRIDGE_RINGS)), 1, MAX_BRIDGE_RINGS);
  const sparksPerImpact = clamp(Math.round(positiveOr(opts.sparksPerImpact, 24)), 4, 64);
  const maxSparkEvents = clamp(Math.round(positiveOr(opts.maxSparkEvents, 12)), 1, 32);
  const seed = Math.round(finiteOr(opts.seed, 101));

  const group = new THREE.Group();
  group.name = "impact-vfx-bridge";
  scene.add(group);

  const decalPool = createDecalPool({ maxDecals: opts.maxDecals ?? 64, seed });
  group.add(decalPool.group);

  const ringVecs = Array.from({ length: MAX_BRIDGE_RINGS }, () => new THREE.Vector4(0, 0, 0, -100));
  const ringParams = Array.from({ length: MAX_BRIDGE_RINGS }, () => new THREE.Vector2(0, 1.8));
  let ringCount = 0;

  const ringGeo = new THREE.PlaneGeometry(120, 120);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.ShaderMaterial({
    name: "impact-cauchy-rings",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uTime: { value: 0 },
      uRingCount: { value: 0 },
      uRings: { value: ringVecs },
      uRingParams: { value: ringParams },
    },
    vertexShader: CAUCHY_RING_VERTEX,
    fragmentShader: CAUCHY_RING_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const waterRingsMesh = new THREE.Mesh(ringGeo, ringMat);
  waterRingsMesh.name = "impact-water-rings";
  waterRingsMesh.position.y = 0.015;
  waterRingsMesh.visible = false;
  group.add(waterRingsMesh);

  const totalSparkSlots = sparksPerImpact * maxSparkEvents;
  const sparkGeo = new THREE.PlaneGeometry(0.028, 0.14);
  const sparkMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffffff).multiplyScalar(3.0),
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const sparksMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, totalSparkSlots);
  sparksMesh.name = "impact-sparks";
  sparksMesh.frustumCulled = false;
  sparksMesh.instanceColor = new THREE.InstancedBufferAttribute(
    new Float32Array(totalSparkSlots * 3).fill(1),
    3,
  );
  group.add(sparksMesh);

  const sparkEvents: SparkBurstRecord[] = [];
  let eventSerial = 0;

  const surfaceToDecalKind = (surface: ImpactSurfaceKind): DecalKind => {
    if (surface === "metal" || surface === "concrete" || surface === "glass") return "bullet";
    if (surface === "dirt") return "mud";
    if (surface === "wood") return "scorch";
    return "splatter";
  };

  const surfaceToSparkColor = (surface: ImpactSurfaceKind): THREE.Color => {
    if (surface === "metal") return new THREE.Color("#ffbb44");
    if (surface === "water") return new THREE.Color("#cceeff");
    if (surface === "glass") return new THREE.Color("#e8f4ff");
    if (surface === "dirt") return new THREE.Color("#9e8260");
    return new THREE.Color("#ff9933");
  };

  const recordImpact = (event: ImpactEvent): void => {
    const pos = toVec3(event.position, [0, 0, 0]);
    const normal = toVec3(event.normal, [0, 1, 0]);
    if (normal.lengthSq() < 1e-10) normal.set(0, 1, 0);
    normal.normalize();
    const impulse = Math.max(0.05, finiteOr(event.impulse, 1));
    const t0 = finiteOr(event.time, 0);
    eventSerial++;

    if (event.surfaceKind === "water") {
      const idx = ringCount < maxWaterRings ? ringCount++ : eventSerial % maxWaterRings;
      ringVecs[idx].set(pos.x, pos.y, pos.z, t0);
      ringParams[idx].set(clamp(impulse * 0.45, 0.25, 2.5), clamp(1.4 + impulse * 0.3, 1.2, 4.2));
      ringMat.uniforms.uRingCount.value = ringCount;
      waterRingsMesh.position.y = pos.y + 0.015;
      waterRingsMesh.visible = true;
    } else if (event.targetMesh) {
      const decalSize = clamp(0.18 + Math.sqrt(impulse) * 0.16, 0.12, 2.0);
      decalPool.stamp(
        event.targetMesh,
        pos,
        normal,
        [decalSize, decalSize, decalSize],
        surfaceToDecalKind(event.surfaceKind),
      );
    }

    const burst: SparkBurstRecord = {
      time: t0,
      origin: pos,
      normal,
      impulse,
      color: surfaceToSparkColor(event.surfaceKind),
      seed: seed + eventSerial * 97,
    };
    if (sparkEvents.length < maxSparkEvents) {
      sparkEvents.push(burst);
    } else {
      sparkEvents[(eventSerial - 1) % maxSparkEvents] = burst;
    }
  };

  const dummyMat = new THREE.Matrix4();
  const dummyPos = new THREE.Vector3();
  const dummyQuat = new THREE.Quaternion();
  const dummyScale = new THREE.Vector3();
  const velDir = new THREE.Vector3();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const refUp = new THREE.Vector3(0, 1, 0);
  const refX = new THREE.Vector3(1, 0, 0);
  const right = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const tmpCol = new THREE.Color();

  const clearZero = (idx: number): void => {
    dummyScale.set(0, 0, 0);
    dummyPos.set(0, 0, 0);
    dummyQuat.identity();
    dummyMat.compose(dummyPos, dummyQuat, dummyScale);
    sparksMesh.setMatrixAt(idx, dummyMat);
  };

  const update = (t: number): void => {
    const time = Number.isFinite(t) ? t : 0;
    ringMat.uniforms.uTime.value = time;

    let slot = 0;
    for (let e = 0; e < sparkEvents.length; e++) {
      const ev = sparkEvents[e];
      const age = time - ev.time;
      const maxLife = 0.55 + Math.min(ev.impulse * 0.12, 0.6);
      if (age < 0 || age > maxLife) {
        for (let i = 0; i < sparksPerImpact; i++) clearZero(slot++);
        continue;
      }

      const rand = mulberry32(ev.seed);
      right
        .crossVectors(Math.abs(ev.normal.y) < 0.95 ? refUp : refX, ev.normal)
        .normalize();
      tangent.crossVectors(ev.normal, right).normalize();

      const drag = 1.6;
      const gravity = -9.81;
      for (let i = 0; i < sparksPerImpact; i++) {
        const theta = rand() * TAU;
        const spread = Math.sqrt(rand()) * 1.05;
        const spd = (1.8 + rand() * 4.5) * clamp(Math.sqrt(ev.impulse), 0.5, 3.0);
        const pLife = maxLife * (0.55 + rand() * 0.45);
        if (age >= pLife) {
          clearZero(slot++);
          continue;
        }
        const sinS = Math.sin(spread);
        const cosS = Math.cos(spread);
        const vx = (ev.normal.x * cosS + (right.x * Math.cos(theta) + tangent.x * Math.sin(theta)) * sinS) * spd;
        const vy = (ev.normal.y * cosS + (right.y * Math.cos(theta) + tangent.y * Math.sin(theta)) * sinS) * spd;
        const vz = (ev.normal.z * cosS + (right.z * Math.cos(theta) + tangent.z * Math.sin(theta)) * sinS) * spd;

        const expD = Math.exp(-drag * age);
        const a = (1 - expD) / drag;
        const b = (age - a) / drag;
        dummyPos.set(
          ev.origin.x + vx * a,
          ev.origin.y + vy * a + gravity * b,
          ev.origin.z + vz * a,
        );
        const vxNow = vx * expD;
        const vyNow = vy * expD + gravity * a;
        const vzNow = vz * expD;
        const spdNow = Math.hypot(vxNow, vyNow, vzNow);
        if (spdNow > 1e-4) {
          velDir.set(vxNow / spdNow, vyNow / spdNow, vzNow / spdNow);
          dummyQuat.setFromUnitVectors(yAxis, velDir);
        } else {
          dummyQuat.identity();
        }
        const fade = 1 - age / pLife;
        dummyScale.set(fade, fade * (1 + spdNow * 0.22), fade);
        dummyMat.compose(dummyPos, dummyQuat, dummyScale);
        sparksMesh.setMatrixAt(slot, dummyMat);
        tmpCol.copy(ev.color).multiplyScalar(fade);
        sparksMesh.setColorAt(slot, tmpCol);
        slot++;
      }
    }
    while (slot < totalSparkSlots) clearZero(slot++);
    sparksMesh.instanceMatrix.needsUpdate = true;
    if (sparksMesh.instanceColor) sparksMesh.instanceColor.needsUpdate = true;
  };

  update(0);

  const clearImpacts = (): void => {
    decalPool.clear();
    sparkEvents.length = 0;
    ringCount = 0;
    ringMat.uniforms.uRingCount.value = 0;
    waterRingsMesh.visible = false;
    for (let i = 0; i < MAX_BRIDGE_RINGS; i++) ringVecs[i].set(0, 0, 0, -100);
    update(0);
  };

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    decalPool.dispose();
    group.removeFromParent();
    ringGeo.dispose();
    ringMat.dispose();
    sparksMesh.dispose();
    sparkGeo.dispose();
    sparkMat.dispose();
  };

  return {
    group,
    decalPool,
    waterRingsMesh,
    sparksMesh,
    recordImpact,
    clearImpacts,
    update,
    dispose,
  };
}

export interface ShatterShard {
  mesh: THREE.Mesh;
  restPosition: THREE.Vector3;
  restQuaternion: THREE.Quaternion;
  velocity: THREE.Vector3;
  angularVelocity: THREE.Vector3;
  area: number;
  mass: number;
}

export interface ShatterMeshOptions {
  impactPoint?: DecalVec3;
  impactNormal?: DecalVec3;
  impulse?: number;
  thickness?: number;
  density?: number;
  gravity?: number;
  floorY?: number;
  triggerAt?: number;
  seed?: number;
  radialCracks?: number;
  generations?: number;
  coreAreaFraction?: number;
  branchProbability?: number;
  outwardAreaGrowth?: number;
  material?: THREE.Material;
}

export interface ShatterHandle {
  group: THREE.Group;
  shards: readonly ShatterShard[];
  at: (t: number) => void;
  update: (t: number) => void;
  dispose: () => void;
}

function extrudeConvexShard(
  poly: Polygon,
  centroid: Point,
  width: number,
  height: number,
  thickness: number,
): THREE.BufferGeometry {
  const n = poly.length;
  const halfT = thickness * 0.5;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    nx: number,
    ny: number,
    nz: number,
    au: number,
    av: number,
    bu: number,
    bv: number,
    cu: number,
    cv: number,
  ): void => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    uvs.push(au, av, bu, bv, cu, cv);
  };

  const invW = 1 / Math.max(width, 1e-4);
  const invH = 1 / Math.max(height, 1e-4);

  const p0 = poly[0];
  for (let i = 1; i < n - 1; i++) {
    const p1 = poly[i];
    const p2 = poly[i + 1];
    const x0 = p0.x - centroid.x;
    const y0 = p0.y - centroid.y;
    const x1 = p1.x - centroid.x;
    const y1 = p1.y - centroid.y;
    const x2 = p2.x - centroid.x;
    const y2 = p2.y - centroid.y;

    pushTri(
      x0, y0, halfT, x1, y1, halfT, x2, y2, halfT,
      0, 0, 1,
      p0.x * invW, p0.y * invH, p1.x * invW, p1.y * invH, p2.x * invW, p2.y * invH,
    );
    pushTri(
      x0, y0, -halfT, x2, y2, -halfT, x1, y1, -halfT,
      0, 0, -1,
      p0.x * invW, p0.y * invH, p2.x * invW, p2.y * invH, p1.x * invW, p1.y * invH,
    );
  }

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const ax = a.x - centroid.x;
    const ay = a.y - centroid.y;
    const bx = b.x - centroid.x;
    const by = b.y - centroid.y;
    const ex = bx - ax;
    const ey = by - ay;
    const len = Math.max(Math.hypot(ex, ey), 1e-5);
    const snx = ey / len;
    const sny = -ex / len;

    pushTri(
      ax, ay, halfT, ax, ay, -halfT, bx, by, -halfT,
      snx, sny, 0,
      a.x * invW, a.y * invH, a.x * invW, a.y * invH, b.x * invW, b.y * invH,
    );
    pushTri(
      ax, ay, halfT, bx, by, -halfT, bx, by, halfT,
      snx, sny, 0,
      a.x * invW, a.y * invH, b.x * invW, b.y * invH, b.x * invW, b.y * invH,
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeBoundingSphere();
  return geo;
}

export function shatterMesh(mesh: THREE.Mesh, opts: ShatterMeshOptions = {}): ShatterHandle {
  mesh.updateMatrixWorld(true);
  mesh.geometry.computeBoundingBox();
  const localBox = mesh.geometry.boundingBox?.clone() ?? new THREE.Box3(
    new THREE.Vector3(-0.5, -0.5, -0.05),
    new THREE.Vector3(0.5, 0.5, 0.05),
  );
  const localSize = new THREE.Vector3();
  const localCenter = new THREE.Vector3();
  localBox.getSize(localSize);
  localBox.getCenter(localCenter);

  const worldScale = new THREE.Vector3();
  const worldPos = new THREE.Vector3();
  const worldQuat = new THREE.Quaternion();
  mesh.matrixWorld.decompose(worldPos, worldQuat, worldScale);

  const width = Math.max(0.05, localSize.x * Math.abs(worldScale.x));
  const height = Math.max(0.05, localSize.y * Math.abs(worldScale.y));
  const thickness = positiveOr(
    opts.thickness,
    Math.max(0.012, localSize.z * Math.abs(worldScale.z)),
  );
  const density = positiveOr(opts.density, 2500);
  const gravity = finiteOr(opts.gravity, -9.81);
  const triggerAt = finiteOr(opts.triggerAt, 0);
  const impulseScale = positiveOr(opts.impulse, 1.0);
  const seed = Math.round(finiteOr(opts.seed, 42));
  const floorY = typeof opts.floorY === "number" && Number.isFinite(opts.floorY) ? opts.floorY : null;

  const worldCenter = localCenter.clone().applyMatrix4(mesh.matrixWorld);
  const impactWorld = opts.impactPoint ? toVec3(opts.impactPoint, [0, 0, 0]) : worldCenter.clone();
  const invQuat = worldQuat.clone().invert();
  const relImpact = impactWorld.clone().sub(worldCenter).applyQuaternion(invQuat);

  const pxPerMeter = 240;
  const rectW = Math.max(64, width * pxPerMeter);
  const rectH = Math.max(64, height * pxPerMeter);
  const impact2D: Point = {
    x: clamp((relImpact.x / width + 0.5) * rectW, 4, rectW - 4),
    y: clamp((relImpact.y / height + 0.5) * rectH, 4, rectH - 4),
  };

  const rand = seededRandom(seed);
  const polygons = fracturePolygon(rectangle(rectW, rectH), impact2D, {
    random: rand,
    ...(opts.radialCracks !== undefined ? { radialCracks: opts.radialCracks } : {}),
    ...(opts.generations !== undefined ? { generations: opts.generations } : {}),
    ...(opts.coreAreaFraction !== undefined ? { coreAreaFraction: opts.coreAreaFraction } : {}),
    ...(opts.branchProbability !== undefined ? { branchProbability: opts.branchProbability } : {}),
    ...(opts.outwardAreaGrowth !== undefined ? { outwardAreaGrowth: opts.outwardAreaGrowth } : {}),
  });

  const bias = impactBias(impact2D, rectW, rectH);
  const srcMat = opts.material ?? (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material);
  const ownedMaterial = srcMat.clone();
  const group = new THREE.Group();
  group.name = `${mesh.name || "mesh"}-shatter`;

  const impactForward = opts.impactNormal
    ? toVec3(opts.impactNormal, [0, 0, 1]).normalize()
    : new THREE.Vector3(0, 0, 1).applyQuaternion(worldQuat).normalize();

  const shards: ShatterShard[] = [];
  const geometries: THREE.BufferGeometry[] = [];

  for (let i = 0; i < polygons.length; i++) {
    const polyPx = polygons[i];
    if (polyPx.length < 3) continue;
    const cPx = polyCenter(polyPx);
    const aPx = polyArea(polyPx);
    if (aPx < 1) continue;

    const polyMeters: Polygon = polyPx.map((pt) => ({
      x: (pt.x / rectW) * width,
      y: (pt.y / rectH) * height,
    }));
    const cMeters: Point = {
      x: (cPx.x / rectW) * width,
      y: (cPx.y / rectH) * height,
    };

    const shardGeo = extrudeConvexShard(polyMeters, cMeters, width, height, thickness);
    geometries.push(shardGeo);

    const shardMesh = new THREE.Mesh(shardGeo, ownedMaterial);
    shardMesh.name = `shard-${i}`;
    shardMesh.castShadow = mesh.castShadow;
    shardMesh.receiveShadow = mesh.receiveShadow;

    const localOff = new THREE.Vector3(cMeters.x - width * 0.5, cMeters.y - height * 0.5, 0);
    const restPos = localOff.applyQuaternion(worldQuat).add(worldCenter);
    const restQuat = worldQuat.clone();

    const imp = sampleImpulse(cPx.x - impact2D.x, cPx.y - impact2D.y, { random: rand, bias });
    const velLocal = new THREE.Vector3(
      (imp.velocity.x / pxPerMeter) * 0.35,
      (imp.velocity.y / pxPerMeter) * 0.35,
      (imp.velocity.z / pxPerMeter) * 0.45,
    ).multiplyScalar(impulseScale);
    const velocity = velLocal
      .applyQuaternion(worldQuat)
      .addScaledVector(impactForward, 1.4 * impulseScale);
    const angularVelocity = new THREE.Vector3(imp.spin.x, imp.spin.y, imp.spin.z).multiplyScalar(
      clamp(impulseScale, 0.25, 3.0),
    );

    const areaM2 = aPx / (pxPerMeter * pxPerMeter);
    const mass = Math.max(0.005, areaM2 * thickness * density);

    shardMesh.position.copy(restPos);
    shardMesh.quaternion.copy(restQuat);
    group.add(shardMesh);

    shards.push({
      mesh: shardMesh,
      restPosition: restPos,
      restQuaternion: restQuat,
      velocity,
      angularVelocity,
      area: areaM2,
      mass,
    });
  }

  const spinAxis = new THREE.Vector3();
  const spinQuat = new THREE.Quaternion();

  const at = (t: number): void => {
    const time = Number.isFinite(t) ? t : 0;
    const age = Math.max(0, time - triggerAt);
    for (let i = 0; i < shards.length; i++) {
      const s = shards[i];
      if (age <= 0) {
        s.mesh.position.copy(s.restPosition);
        s.mesh.quaternion.copy(s.restQuaternion);
        continue;
      }
      const px = s.restPosition.x + s.velocity.x * age;
      let py = s.restPosition.y + s.velocity.y * age + 0.5 * gravity * age * age;
      const pz = s.restPosition.z + s.velocity.z * age;
      if (floorY !== null && py < floorY) {
        py = floorY;
      }
      s.mesh.position.set(px, py, pz);

      const omega = s.angularVelocity.length();
      if (omega > 1e-5) {
        spinAxis.copy(s.angularVelocity).divideScalar(omega);
        spinQuat.setFromAxisAngle(spinAxis, omega * age);
        s.mesh.quaternion.copy(spinQuat).multiply(s.restQuaternion);
      } else {
        s.mesh.quaternion.copy(s.restQuaternion);
      }
    }
  };

  at(triggerAt);

  let disposed = false;
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    group.removeFromParent();
    for (let i = 0; i < geometries.length; i++) geometries[i].dispose();
    ownedMaterial.dispose();
  };

  return { group, shards, at, update: at, dispose };
}
