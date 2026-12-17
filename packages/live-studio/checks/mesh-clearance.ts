import * as THREE from "three";
import { type HitPointInfo, MeshBVH } from "three-mesh-bvh";

export interface MeshClearanceOptions {
  contactMm?: number;
  nearGapMm?: number;
  includeHierarchy?: boolean;
  maxSamplesPerMesh?: number;
}

export interface ClearanceFinding {
  meshA: string;
  meshB: string;
  kind: "nearGap" | "clipping";
  distanceMm: number;
  point: [number, number, number];
}

export interface MeshClearanceReport {
  ok: boolean;
  nearGaps: ClearanceFinding[];
  clippings: ClearanceFinding[];
  pairsChecked: number;
  elapsedMs: number;
}

interface AuditedMeshEntry {
  mesh: THREE.Mesh;
  name: string;
  geometry: THREE.BufferGeometry;
  worldBox: THREE.Box3;
  expandedBox: THREE.Box3;
  invMatrix: THREE.Matrix4;
  normalMatrix: THREE.Matrix3;
  worldSpaceBvh: boolean;
  negativeDet: boolean;
  worldSamples: THREE.Vector3[];
}

const IDENTITY_MATRIX = new THREE.Matrix4();
const IDENTITY_NORMAL_MATRIX = new THREE.Matrix3();

function hasNonUniformScale(m: THREE.Matrix4): boolean {
  const e = m.elements;
  const sx = Math.hypot(e[0]!, e[1]!, e[2]!);
  const sy = Math.hypot(e[4]!, e[5]!, e[6]!);
  const sz = Math.hypot(e[8]!, e[9]!, e[10]!);
  const maxS = Math.max(sx, sy, sz);
  const minS = Math.min(sx, sy, sz);
  return maxS - minS > 1e-4 * Math.max(1, maxS);
}

function buildWorldBakedGeometry(geom: THREE.BufferGeometry, matrixWorld: THREE.Matrix4): THREE.BufferGeometry {
  const baked = new THREE.BufferGeometry();
  const srcPos = geom.attributes.position!;
  const dstArr = new Float32Array(srcPos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < srcPos.count; i++) {
    v.fromBufferAttribute(srcPos, i).applyMatrix4(matrixWorld);
    dstArr[i * 3] = v.x;
    dstArr[i * 3 + 1] = v.y;
    dstArr[i * 3 + 2] = v.z;
  }
  baked.setAttribute("position", new THREE.BufferAttribute(dstArr, 3));
  if (geom.index) baked.setIndex(geom.index);
  baked.computeBoundingBox();
  return baked;
}

const SKIP_NAME_RE = /\b(?:helper|gizmo|sky|skydome|cloud|particle|fog|grass|foliage)\b/i;

function isWorldVisible(obj: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = obj; p; p = p.parent) {
    if (!p.visible) return false;
  }
  return true;
}

function hasOpaqueSolidMaterial(material: THREE.Material | THREE.Material[] | undefined): boolean {
  if (!material) return false;
  if (Array.isArray(material)) return material.some(hasOpaqueSolidMaterial);
  return Boolean(material.visible && (!material.transparent || material.opacity >= 0.5));
}

function isAncestor(maybeParent: THREE.Object3D, maybeChild: THREE.Object3D): boolean {
  for (let p = maybeChild.parent; p; p = p.parent) {
    if (p === maybeParent) return true;
  }
  return false;
}

function meshDisplayName(mesh: THREE.Mesh, index: number): string {
  if (mesh.name) return mesh.name;
  for (let p = mesh.parent; p; p = p.parent) {
    if (p.name) return p.name;
  }
  return `mesh#${index}`;
}

function collectWorldSamples(mesh: THREE.Mesh, maxSamples: number): THREE.Vector3[] {
  const geom = mesh.geometry;
  const pos = geom.attributes.position;
  if (!pos || pos.count === 0) return [];
  const samples: THREE.Vector3[] = [];
  const vStride = Math.max(1, Math.ceil(pos.count / maxSamples));
  for (let i = 0; i < pos.count; i += vStride) {
    samples.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld));
  }

  const idx = geom.index;
  const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
  const maxCentroids = Math.max(16, Math.floor(maxSamples / 2));
  const tStride = Math.max(1, Math.ceil(triCount / maxCentroids));
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  for (let t = 0; t < triCount; t += tStride) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    if (i0 >= pos.count || i1 >= pos.count || i2 >= pos.count) continue;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    samples.push(
      new THREE.Vector3()
        .copy(a)
        .add(b)
        .add(c)
        .multiplyScalar(1 / 3)
        .applyMatrix4(mesh.matrixWorld),
    );
  }
  return samples;
}

const triScratch = new THREE.Triangle();
const aScratch = new THREE.Vector3();
const bScratch = new THREE.Vector3();
const cScratch = new THREE.Vector3();

function faceNormalLocal(geom: THREE.BufferGeometry, faceIndex: number, out: THREE.Vector3): THREE.Vector3 {
  const pos = geom.attributes.position!;
  const idx = geom.index;
  const i0 = idx ? idx.getX(faceIndex * 3) : faceIndex * 3;
  const i1 = idx ? idx.getX(faceIndex * 3 + 1) : faceIndex * 3 + 1;
  const i2 = idx ? idx.getX(faceIndex * 3 + 2) : faceIndex * 3 + 2;
  triScratch.a.fromBufferAttribute(pos, i0);
  triScratch.b.fromBufferAttribute(pos, i1);
  triScratch.c.fromBufferAttribute(pos, i2);
  return triScratch.getNormal(out);
}

const parityRay = new THREE.Ray();
const parityDirs = [
  new THREE.Vector3(),
  new THREE.Vector3(0.413, -0.719, 0.558).normalize(),
  new THREE.Vector3(-0.611, 0.487, -0.624).normalize(),
];

function isPointInsideClosedMesh(
  bvh: MeshBVH,
  geom: THREE.BufferGeometry,
  pLocal: THREE.Vector3,
  hitNormalLocal: THREE.Vector3,
): boolean {
  if (geom.boundingBox && !geom.boundingBox.containsPoint(pLocal)) return false;
  parityDirs[0]!
    .set(-hitNormalLocal.x + 0.0317, -hitNormalLocal.y + 0.0193, -hitNormalLocal.z + 0.0271)
    .normalize();
  let insideVotes = 0;
  for (const dir of parityDirs) {
    parityRay.origin.copy(pLocal);
    parityRay.direction.copy(dir);
    const hits = bvh.raycast(parityRay, THREE.DoubleSide);
    if (hits.length === 0) continue;
    hits.sort((x, y) => x.distance - y.distance);
    let uniqueCount = 0;
    let lastDist = -Infinity;
    for (const h of hits) {
      if (Math.abs(h.distance - lastDist) > 1e-5) {
        uniqueCount++;
        lastDist = h.distance;
      }
    }
    if (uniqueCount % 2 === 1) insideVotes++;
  }
  return insideVotes >= 2;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function auditMeshClearance(
  scene: THREE.Object3D,
  opts: MeshClearanceOptions = {},
): MeshClearanceReport {
  const t0 = performance.now();
  const contactMm = opts.contactMm ?? 0.5;
  const nearGapMm = opts.nearGapMm ?? 5.0;
  const nearGapM = nearGapMm / 1000;
  const includeHierarchy = opts.includeHierarchy ?? false;
  const maxSamples = opts.maxSamplesPerMesh ?? 512;

  scene.updateMatrixWorld(true);

  const entries: AuditedMeshEntry[] = [];
  scene.traverse((obj) => {
    if (!isWorldVisible(obj)) return;
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj instanceof THREE.SkinnedMesh || obj instanceof THREE.InstancedMesh) return;
    if ("isBatchedMesh" in obj && (obj as { isBatchedMesh?: boolean }).isBatchedMesh) return;
    if (obj.userData?.isHelper || obj.userData?.skipClearance) return;
    if (obj.type.endsWith("Helper") || SKIP_NAME_RE.test(obj.name)) return;
    if (!hasOpaqueSolidMaterial(obj.material)) return;
    const geom = obj.geometry;
    const pos = geom?.attributes?.position;
    if (!geom || !pos || pos.count < 3) return;
    if (!geom.boundingBox) geom.computeBoundingBox();
    if (!geom.boundingBox || geom.boundingBox.isEmpty()) return;

    const det = obj.matrixWorld.determinant();
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return;

    const worldBox = geom.boundingBox.clone().applyMatrix4(obj.matrixWorld);
    const expandedBox = worldBox.clone().expandByScalar(nearGapM + 1e-4);
    const worldSpaceBvh = hasNonUniformScale(obj.matrixWorld);
    const invMatrix = worldSpaceBvh ? IDENTITY_MATRIX : obj.matrixWorld.clone().invert();
    const normalMatrix = worldSpaceBvh
      ? IDENTITY_NORMAL_MATRIX
      : new THREE.Matrix3().getNormalMatrix(obj.matrixWorld);
    const worldSamples = collectWorldSamples(obj, maxSamples);
    if (!worldSamples.length) return;

    entries.push({
      mesh: obj,
      name: meshDisplayName(obj, entries.length),
      geometry: geom,
      worldBox,
      expandedBox,
      invMatrix,
      normalMatrix,
      worldSpaceBvh,
      negativeDet: det < 0,
      worldSamples,
    });
  });

  const bvhs = new Map<THREE.BufferGeometry, MeshBVH>();
  const worldGeoms: THREE.BufferGeometry[] = [];
  const worldEntryData = new Map<AuditedMeshEntry, { geom: THREE.BufferGeometry; bvh: MeshBVH }>();
  const getBvhTarget = (entry: AuditedMeshEntry): { geom: THREE.BufferGeometry; bvh: MeshBVH } => {
    if (entry.worldSpaceBvh) {
      let cached = worldEntryData.get(entry);
      if (!cached) {
        const baked = buildWorldBakedGeometry(entry.geometry, entry.mesh.matrixWorld);
        worldGeoms.push(baked);
        cached = { geom: baked, bvh: new MeshBVH(baked, { indirect: true }) };
        worldEntryData.set(entry, cached);
      }
      return cached;
    }
    let bvh = bvhs.get(entry.geometry);
    if (!bvh) {
      bvh = new MeshBVH(entry.geometry, { indirect: true });
      bvhs.set(entry.geometry, bvh);
    }
    return { geom: entry.geometry, bvh };
  };

  const nearGaps: ClearanceFinding[] = [];
  const clippings: ClearanceFinding[] = [];
  let pairsChecked = 0;

  const pLocal = aScratch;
  const hitWorld = bScratch;
  const normalLocal = cScratch;
  const normalWorld = new THREE.Vector3();
  const deltaWorld = new THREE.Vector3();
  const hitTarget: HitPointInfo = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };

  try {
    for (let i = 0; i < entries.length; i++) {
      const a = entries[i]!;
      for (let j = i + 1; j < entries.length; j++) {
        const b = entries[j]!;
        if (!includeHierarchy && (isAncestor(a.mesh, b.mesh) || isAncestor(b.mesh, a.mesh))) {
          continue;
        }
        if (!a.expandedBox.intersectsBox(b.worldBox)) continue;
        pairsChecked++;

        let maxPenetrationMm = 0;
        let maxPenPoint: [number, number, number] = [0, 0, 0];
        let minGapMm = Infinity;
        let minVertGapMm = Infinity;
        let minVertPoint: [number, number, number] = [0, 0, 0];

        const evaluateSide = (src: AuditedMeshEntry, dst: AuditedMeshEntry) => {
          const { geom: dstGeom, bvh: bvhDst } = getBvhTarget(dst);
          for (const pWorld of src.worldSamples) {
            if (!dst.expandedBox.containsPoint(pWorld)) continue;
            pLocal.copy(pWorld);
            if (!dst.worldSpaceBvh) pLocal.applyMatrix4(dst.invMatrix);
            const hit = bvhDst.closestPointToPoint(pLocal, hitTarget, 0, Infinity);
            if (!hit) continue;
            hitWorld.copy(hit.point);
            if (!dst.worldSpaceBvh) hitWorld.applyMatrix4(dst.mesh.matrixWorld);
            const distMm = pWorld.distanceTo(hitWorld) * 1000;

            faceNormalLocal(dstGeom, hit.faceIndex, normalLocal);
            if (dst.worldSpaceBvh && dst.negativeDet) normalLocal.negate();
            normalWorld.copy(normalLocal);
            if (!dst.worldSpaceBvh) normalWorld.applyMatrix3(dst.normalMatrix);
            normalWorld.normalize();
            deltaWorld.copy(pWorld).sub(hitWorld);
            const signedDot = deltaWorld.dot(normalWorld);

            if (signedDot < 0 && distMm > contactMm) {
              if (isPointInsideClosedMesh(bvhDst, dstGeom, pLocal, normalLocal)) {
                if (distMm > maxPenetrationMm) {
                  maxPenetrationMm = distMm;
                  maxPenPoint = [round3(pWorld.x), round3(pWorld.y), round3(pWorld.z)];
                }
                continue;
              }
            }

            if (distMm < minGapMm) minGapMm = distMm;
            if (distMm > nearGapMm) continue;
            const len = deltaWorld.length();
            const isVerticalSupport =
              Math.abs(normalWorld.y) > 0.5 || (len > 1e-7 && Math.abs(deltaWorld.y) / len > 0.5);
            if (isVerticalSupport && distMm < minVertGapMm) {
              minVertGapMm = distMm;
              minVertPoint = [round3(pWorld.x), round3(pWorld.y), round3(pWorld.z)];
            }
          }
        };

        evaluateSide(a, b);
        evaluateSide(b, a);

        if (maxPenetrationMm > contactMm) {
          clippings.push({
            meshA: a.name,
            meshB: b.name,
            kind: "clipping",
            distanceMm: round3(maxPenetrationMm),
            point: maxPenPoint,
          });
        } else if (minGapMm > contactMm && minVertGapMm > contactMm && minVertGapMm <= nearGapMm) {
          nearGaps.push({
            meshA: a.name,
            meshB: b.name,
            kind: "nearGap",
            distanceMm: round3(minVertGapMm),
            point: minVertPoint,
          });
        }
      }
    }
  } finally {
    bvhs.clear();
    worldEntryData.clear();
    for (const baked of worldGeoms) baked.dispose();
  }

  return {
    ok: clippings.length === 0 && nearGaps.length === 0,
    nearGaps,
    clippings,
    pairsChecked,
    elapsedMs: round3(performance.now() - t0),
  };
}
