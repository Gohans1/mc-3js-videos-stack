import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

import {
  type ClonedEyeMaterialEntry,
  cloneEyeMaterial,
  hasEyeMaterialRecord,
  rebindSwappedEyesHandle,
} from "./eyes";
import {
  cloneGeometryIsolatingUnshared,
  collectPersonTextures,
  disposeDroppedPersonTextures,
  disposeGeometryPreservingShared,
  disposeSupersededGeometries,
  disposeSupersededMaterials,
  disposeTrackedMaterial,
  getLazyMorphProvider,
  getLazyMorphRecord,
  isSharedGeometry,
  isSharedMaterial,
  isZeroMorphAttribute,
  type LazyMorphData,
  type LazyMorphDataProvider,
  leanFace,
  makeShallowGeometry,
  registerLazyMorphOverlay,
  registerLazyMorphProvider,
  shareNonLoadPersonOwnership,
  shareOwnedTextures,
  skeletonsMatch,
  stripSharedUserData,
} from "./person";
import {
  attachMaterialShaderHook,
  cloneTextureWithCanvas,
  createDefaultCanvas,
  disposeSupersededOwnedTexture,
  getCanvasDrawableImage,
  isOwnedCanvasTextureOf,
  markOwnedCanvasTexture,
  markPersistentTexture,
} from "./skin";

export * from "./garment";

export interface BalaclavaOptions {
  color?: THREE.ColorRepresentation;
  offsetMetres?: number;
  slitPadding?: [number, number];
  roughness?: number;
  hideHair?: boolean;
  material?: THREE.MeshStandardMaterial;
}

export interface SwapHeadOptions {
  headPattern?: RegExp;
  copyFaceBones?: boolean;
  keepNeck?: boolean | [number, number, number];
}

export type RgbColor = [number, number, number];

export interface FattenOptions {
  amount?: number;
  face?: number;
  bonePrefix?: string;
}

export type DyeTopZone = "top" | "bottom" | "shoes" | "skip";

export interface DyeTopOptions {
  top: RgbColor | THREE.ColorRepresentation;
  bottom?: RgbColor | THREE.ColorRepresentation;
  shoes?: RgbColor | THREE.ColorRepresentation;
  topMean?: number;
  bottomMean?: number;
  contrast?: number;
  shortSleeves?: boolean;
  materialMatch?: RegExp;
  zone?: (u: number, v: number, r: number, g: number, b: number) => DyeTopZone | null | undefined;
  createCanvas?: RecolorAtlasOptions["createCanvas"];
}

export type BodySpacePaint = (pos: THREE.Vector3, rgb: RgbColor) => RgbColor | null;

export interface PaintClothesOptions {
  materialMatch?: RegExp;
  sharper?: number;
  maxSize?: number;
  createCanvas?: RecolorAtlasOptions["createCanvas"];
}

export interface SkinnedShellOptions {
  name: string;
  bones: RegExp;
  from: number;
  to: number;
  rows: number;
  out: (v: number, angle: number) => number;
  material: THREE.Material;
  uv?: [number, number];
  thick?: number;
  radialSegments?: number;
  bodyPattern?: RegExp;
}

export interface Canvas2DContextLike {
  drawImage: (image: CanvasImageSource, dx: number, dy: number) => void;
  getImageData: (sx: number, sy: number, sw: number, sh: number) => { data: Uint8ClampedArray };
  putImageData: (imageData: { data: Uint8ClampedArray }, dx: number, dy: number) => void;
}

export interface AtlasCanvasLike {
  width: number;
  height: number;
  getContext: (
    contextId: "2d",
    settings?: { willReadFrequently?: boolean },
  ) => Canvas2DContextLike | null;
}

export interface RecolorAtlasOptions {
  createCanvas?: (width: number, height: number) => AtlasCanvasLike | null;
  prepare?: (
    pixels: Uint8ClampedArray,
    width: number,
    height: number,
    material: THREE.Material,
  ) => void;
}

export type AtlasTexelPaint = (
  r: number,
  g: number,
  b: number,
  u: number,
  v: number,
) => [number, number, number] | null;

export interface DyeMaterialsOptions {
  keepMap?: boolean;
}

const HEAD_PART_RE = /eyebrow|^Human\.(short|long|ponytail|bob|braid)|_opacity$/;
const DEFAULT_HEAD_PATTERN = /_(head|opacity)$/;
const ATTRIBUTE_NAMES = ["position", "normal", "uv", "skinIndex", "skinWeight"] as const;

type TypedArrayConstructor = new (length: number) => THREE.TypedArray;

function collectSkinnedMeshes(root: THREE.Object3D): THREE.SkinnedMesh[] {
  const meshes: THREE.SkinnedMesh[] = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh) meshes.push(obj);
  });
  return meshes;
}

function hasMaterialMatch(mesh: THREE.Mesh, pattern: RegExp): boolean {
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  return materials.some((mat) => pattern.test(mat.name));
}

function measureEyeBounds(
  person: THREE.Object3D,
  personInv: THREE.Matrix4,
  human: THREE.SkinnedMesh | undefined,
  meshes: readonly THREE.SkinnedMesh[],
): THREE.Box3 {
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  if (human) {
    const lashes =
      meshes.find((m) => hasMaterialMatch(m, /eyelashes/)) ??
      meshes.find((m) => m.userData.MhObjectType === "Eyelashes");
    if (!lashes) {
      throw new Error(`balaclava: ${person.name || "person"} has no MakeHuman eyelashes`);
    }
    const lashPos = lashes.geometry.getAttribute("position");
    for (let i = 0; i < lashPos.count; i++) {
      lashes.getVertexPosition(i, point).applyMatrix4(lashes.matrixWorld).applyMatrix4(personInv);
      bounds.expandByPoint(point);
    }
    return bounds;
  }

  for (const side of ["Left", "Right"] as const) {
    const eye = person.getObjectByName(`mixamorig${side}Eye`);
    if (!eye) {
      throw new Error(`balaclava: ${person.name || "person"} has no mixamorig${side}Eye bone`);
    }
    eye.getWorldPosition(point).applyMatrix4(personInv);
    bounds.expandByPoint(point);
  }
  bounds.expandByVector(new THREE.Vector3(0.018, 0.006, 0.012));
  return bounds;
}

function createKnitMaterial(
  opts: BalaclavaOptions,
  slitRadius: THREE.Vector2,
  slitFront: number,
): THREE.MeshStandardMaterial {
  const knitMaterial = opts.material
    ? opts.material.clone()
    : new THREE.MeshStandardMaterial({
        name: "balaclava",
        color: opts.color ?? "#141414",
        roughness: opts.roughness ?? 1,
      });

  if (opts.material) {
    stripSharedUserData(knitMaterial);
    if (!knitMaterial.name) knitMaterial.name = "balaclava";
    if (opts.color !== undefined) knitMaterial.color.set(opts.color);
    if (opts.roughness !== undefined) knitMaterial.roughness = opts.roughness;
  }

  attachMaterialShaderHook(
    knitMaterial,
    "real-actor-balaclava",
    "real-actor-balaclava-slit",
    (shader) => {
      shader.uniforms.slitRadius = { value: slitRadius };
      shader.uniforms.slitFront = { value: slitFront };
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>
attribute vec3 rest;
varying vec3 vRest;`,
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
vRest = rest;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
uniform vec2 slitRadius;
uniform float slitFront;
varying vec3 vRest;`,
        )
        .replace(
          "#include <clipping_planes_fragment>",
          `#include <clipping_planes_fragment>
vec2 slitAt = abs(vRest.xy) / slitRadius;
if (vRest.z > slitFront && pow(slitAt.x, 4.0) + pow(slitAt.y, 4.0) < 1.0) discard;`,
        );
    },
  );
  return knitMaterial;
}

function hasHeadOrNeckWeights(mesh: THREE.SkinnedMesh): boolean {
  const joints = mesh.geometry.getAttribute("skinIndex");
  const weights = mesh.geometry.getAttribute("skinWeight");
  const bones = mesh.skeleton?.bones;
  if (!joints || !weights || !bones?.length) return false;
  const headBone = bones.find((b) => b.name.endsWith("Head"));
  const isUnderHead = (bone: THREE.Object3D | null): boolean =>
    Boolean(bone && (bone === headBone || isUnderHead(bone.parent)));
  const headBones = new Set(
    bones.flatMap((bone, idx) => (bone.name.endsWith("Neck") || isUnderHead(bone) ? [idx] : [])),
  );
  if (headBones.size === 0) return false;
  for (let i = 0; i < joints.count; i++) {
    let w = 0;
    for (let k = 0; k < 4; k++) {
      if (headBones.has(joints.getComponent(i, k))) w += weights.getComponent(i, k);
    }
    if (w >= 0.1) return true;
  }
  return false;
}

export function createBalaclava(
  person: THREE.Object3D,
  opts: BalaclavaOptions = {},
): THREE.SkinnedMesh {
  const meshes = collectSkinnedMeshes(person);
  const humanCandidates = meshes.filter(
    (m) => hasMaterialMatch(m, /^Human\.body$/) || m.userData.MhObjectType === "Basemesh",
  );
  const headHuman = humanCandidates.filter(hasHeadOrNeckWeights);
  const sources = headHuman.length
    ? headHuman
    : humanCandidates.length
      ? [humanCandidates[0]!]
      : meshes.filter((m) => hasMaterialMatch(m, /_head$/));
  const human = headHuman[0] ?? humanCandidates[0];
  const body = sources[0];
  if (!body) {
    throw new Error(
      `balaclava: ${person.name || "person"} has neither a MakeHuman body nor a Rocketbox head`,
    );
  }

  person.updateMatrixWorld(true);
  for (const srcMesh of sources) srcMesh.skeleton.update();
  const personInv = person.matrixWorld.clone().invert();
  const eyes = measureEyeBounds(person, personInv, human, meshes);

  const eyeMid = eyes.getCenter(new THREE.Vector3());
  eyeMid.y -= 0.002;
  const eyeSize = eyes.getSize(new THREE.Vector3());
  const [padX, padY] = opts.slitPadding ?? [0.01, 0.01];
  const slitRadius = new THREE.Vector2(eyeSize.x / 2 + padX, eyeSize.y / 2 + padY);
  const slitFront = eyes.min.z - 0.03 - eyeMid.z;

  const bodyBoneIndexByBone = new Map<THREE.Bone, number>(
    body.skeleton.bones.map((bone, idx) => [bone, idx]),
  );
  const usedEntries: { mesh: THREE.SkinnedMesh; idx: number; boneMap?: number[] }[] = [];
  const mergedIndices: number[] = [];

  for (const srcMesh of sources) {
    const geometry = srcMesh.geometry;
    const pos = geometry.getAttribute("position");
    const joints = geometry.getAttribute("skinIndex");
    const weights = geometry.getAttribute("skinWeight");
    if (!pos || !joints || !weights) continue;
    const bones = srcMesh.skeleton.bones;
    const headBone = bones.find((b) => b.name.endsWith("Head"));
    const isUnderHead = (bone: THREE.Object3D | null): boolean =>
      Boolean(bone && (bone === headBone || isUnderHead(bone.parent)));
    const headBones = new Set(
      bones.flatMap((bone, idx) => (bone.name.endsWith("Neck") || isUnderHead(bone) ? [idx] : [])),
    );
    const isHeadVertex = (vertexIdx: number) => {
      let totalWeight = 0;
      for (let k = 0; k < 4; k++) {
        if (headBones.has(joints.getComponent(vertexIdx, k))) {
          totalWeight += weights.getComponent(vertexIdx, k);
        }
      }
      return totalWeight >= 0.1;
    };

    const triIndices = geometry.index
      ? Array.from(geometry.index.array)
      : Array.from({ length: pos.count }, (_, idx) => idx);
    const keptLocal: number[] = [];
    for (let t = 0; t + 2 < triIndices.length; t += 3) {
      const a = triIndices[t]!;
      const b = triIndices[t + 1]!;
      const c = triIndices[t + 2]!;
      if (isHeadVertex(a) && isHeadVertex(b) && isHeadVertex(c)) {
        keptLocal.push(a, b, c);
      }
    }
    if (!keptLocal.length) continue;

    const boneMap =
      srcMesh.skeleton === body.skeleton
        ? undefined
        : bones.map((b) => {
            const direct = bodyBoneIndexByBone.get(b);
            if (direct !== undefined) return direct;
            const byName = body.skeleton.bones.findIndex((x) => x.name === b.name);
            return byName >= 0 ? byName : 0;
          });
    const localRemap = new Map<number, number>();
    for (const vertexIdx of keptLocal) {
      let outIdx = localRemap.get(vertexIdx);
      if (outIdx === undefined) {
        outIdx = usedEntries.length;
        localRemap.set(vertexIdx, outIdx);
        usedEntries.push({ mesh: srcMesh, idx: vertexIdx, boneMap });
      }
      mergedIndices.push(outIdx);
    }
  }

  if (!mergedIndices.length) {
    throw new Error(`balaclava: ${person.name || "person"} has no head vertices weighted to Neck/Head`);
  }

  const knitGeometry = new THREE.BufferGeometry();
  const baseGeometry = body.geometry;

  for (const attrName of ATTRIBUTE_NAMES) {
    const template = baseGeometry.getAttribute(attrName);
    if (!template) continue;
    const forceFloat = attrName === "position" || attrName === "normal";
    const Ctor = forceFloat ? Float32Array : (template.array.constructor as TypedArrayConstructor);
    const data = new Ctor(usedEntries.length * template.itemSize);
    const copy = new THREE.BufferAttribute(
      data,
      template.itemSize,
      forceFloat ? false : template.normalized,
    );
    for (let i = 0; i < usedEntries.length; i++) {
      const entry = usedEntries[i]!;
      const src = entry.mesh.geometry.getAttribute(attrName);
      if (!src) continue;
      for (let k = 0; k < template.itemSize; k++) {
        let val = src.getComponent(entry.idx, k);
        if (attrName === "skinIndex" && entry.boneMap) {
          val = entry.boneMap[val] ?? val;
        }
        copy.setComponent(i, k, val);
      }
    }
    knitGeometry.setAttribute(attrName, copy);
  }
  knitGeometry.setIndex(mergedIndices);
  if (!knitGeometry.getAttribute("normal")) {
    knitGeometry.computeVertexNormals();
  }

  const rest = new Float32Array(usedEntries.length * 3);
  const restPoint = new THREE.Vector3();
  for (let i = 0; i < usedEntries.length; i++) {
    const entry = usedEntries[i]!;
    entry.mesh
      .getVertexPosition(entry.idx, restPoint)
      .applyMatrix4(entry.mesh.matrixWorld)
      .applyMatrix4(personInv)
      .sub(eyeMid)
      .toArray(rest, i * 3);
  }
  knitGeometry.setAttribute("rest", new THREE.BufferAttribute(rest, 3));

  const outPos = knitGeometry.getAttribute("position") as THREE.BufferAttribute;
  const outNormal = knitGeometry.getAttribute("normal") as THREE.BufferAttribute;
  const offsetMetres = opts.offsetMetres ?? 0.004;

  const toWorld3 = new THREE.Matrix3().setFromMatrix4(body.matrixWorld);
  const invertible = Math.abs(toWorld3.determinant()) > 1e-12;
  const worldToLocal3 = invertible ? toWorld3.clone().invert() : new THREE.Matrix3();
  const normalToWorld3 = invertible ? worldToLocal3.clone().transpose() : new THREE.Matrix3();

  const localPos = new THREE.Vector3();
  const localDir = new THREE.Vector3();
  const baseWorld = new THREE.Vector3();
  const tipWorld = new THREE.Vector3();

  for (let i = 0; i < outPos.count; i++) {
    const entry = usedEntries[i]!;
    localPos.fromBufferAttribute(outPos, i);
    localDir.fromBufferAttribute(outNormal, i);
    if (localDir.lengthSq() > 1e-12) {
      if (invertible) {
        localDir.applyMatrix3(normalToWorld3).normalize().applyMatrix3(worldToLocal3);
      } else {
        localDir.normalize();
      }
    }
    baseWorld.copy(localPos);
    entry.mesh.applyBoneTransform(entry.idx, baseWorld).applyMatrix4(entry.mesh.matrixWorld);
    tipWorld.copy(localPos).add(localDir);
    entry.mesh.applyBoneTransform(entry.idx, tipWorld).applyMatrix4(entry.mesh.matrixWorld);
    const stepMetres = tipWorld.distanceTo(baseWorld);
    if (stepMetres > 1e-9) {
      localPos.addScaledVector(localDir, offsetMetres / stepMetres);
    }
    outPos.setXYZ(i, localPos.x, localPos.y, localPos.z);
  }

  const knitMaterial = createKnitMaterial(opts, slitRadius, slitFront);
  const mask = new THREE.SkinnedMesh(knitGeometry, knitMaterial);
  mask.name = `${person.name ? `${person.name} ` : ""}balaclava`;
  mask.receiveShadow = true;
  mask.frustumCulled = false;

  const host = body.parent ?? person;
  host.add(mask);
  mask.position.copy(body.position);
  mask.quaternion.copy(body.quaternion);
  mask.scale.copy(body.scale);
  mask.bind(body.skeleton, body.bindMatrix);

  if (opts.hideHair ?? true) {
    person.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || obj === mask) return;
      const kind = obj.userData.MhObjectType;
      if (kind === "Hair" || kind === "Eyebrows" || hasMaterialMatch(obj, HEAD_PART_RE)) {
        obj.visible = false;
      }
    });
  }

  return mask;
}

function buildNeckSleeve(
  body: THREE.Object3D,
  oldHeads: readonly THREE.SkinnedMesh[],
  gain: [number, number, number],
): THREE.SkinnedMesh | null {
  const headBone = body.getObjectByName("mixamorigHead") ?? body.getObjectByName("Head");
  const primary = oldHeads[0];
  if (!headBone || !primary) return null;

  body.updateMatrixWorld(true);
  const bodyInv = body.matrixWorld.clone().invert();
  const top = headBone.getWorldPosition(new THREE.Vector3()).applyMatrix4(bodyInv).y;
  const primaryBoneIndexByBone = new Map<THREE.Bone, number>(
    primary.skeleton.bones.map((bone, idx) => [bone, idx]),
  );
  const p = new THREE.Vector3();
  const usedEntries: { mesh: THREE.SkinnedMesh; idx: number; boneMap?: number[] }[] = [];
  const mergedIndices: number[] = [];

  for (const oldHead of oldHeads) {
    const index = oldHead.geometry.getIndex();
    const uv = oldHead.geometry.getAttribute("uv");
    const pos = oldHead.geometry.getAttribute("position");
    if (!index || !uv || !pos) continue;

    oldHead.skeleton.update();
    const toPerson = bodyInv.clone().multiply(oldHead.matrixWorld);
    const lowFlags = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      oldHead.getVertexPosition(i, p).applyMatrix4(toPerson);
      const u = uv.getX(i);
      const v = uv.getY(i);
      const cutoff = p.z < 0.01 ? top - 0.03 : top;
      if (p.y < cutoff && !(u > 0.6 && v > 0.955 - u * 0.36)) lowFlags[i] = 1;
    }
    const keptLocal: number[] = [];
    for (let i = 0; i + 2 < index.count; i += 3) {
      const a = index.getX(i);
      const b = index.getX(i + 1);
      const c = index.getX(i + 2);
      if (lowFlags[a] && lowFlags[b] && lowFlags[c]) keptLocal.push(a, b, c);
    }
    if (!keptLocal.length) continue;

    const boneMap =
      oldHead.skeleton === primary.skeleton
        ? undefined
        : oldHead.skeleton.bones.map((b) => {
            const direct = primaryBoneIndexByBone.get(b);
            if (direct !== undefined) return direct;
            const byName = primary.skeleton.bones.findIndex((x) => x.name === b.name);
            return byName >= 0 ? byName : 0;
          });
    const localRemap = new Map<number, number>();
    for (const vertexIdx of keptLocal) {
      let outIdx = localRemap.get(vertexIdx);
      if (outIdx === undefined) {
        outIdx = usedEntries.length;
        localRemap.set(vertexIdx, outIdx);
        usedEntries.push({ mesh: oldHead, idx: vertexIdx, boneMap });
      }
      mergedIndices.push(outIdx);
    }
  }
  if (!mergedIndices.length) return null;

  const neckGeo = new THREE.BufferGeometry();
  for (const attrName of ATTRIBUTE_NAMES) {
    const template = primary.geometry.getAttribute(attrName);
    if (!template) continue;
    const Ctor = template.array.constructor as TypedArrayConstructor;
    const data = new Ctor(usedEntries.length * template.itemSize);
    const copy = new THREE.BufferAttribute(data, template.itemSize, template.normalized);
    for (let i = 0; i < usedEntries.length; i++) {
      const entry = usedEntries[i]!;
      const src = entry.mesh.geometry.getAttribute(attrName);
      if (!src) continue;
      for (let k = 0; k < template.itemSize; k++) {
        let val = src.getComponent(entry.idx, k);
        if (attrName === "skinIndex" && entry.boneMap) {
          val = entry.boneMap[val] ?? val;
        }
        copy.setComponent(i, k, val);
      }
    }
    neckGeo.setAttribute(attrName, copy);
  }
  neckGeo.setIndex(mergedIndices);
  neckGeo.computeBoundingBox();
  neckGeo.computeBoundingSphere();

  const srcMat = Array.isArray(primary.material) ? primary.material[0]! : primary.material;
  const material = (srcMat as THREE.MeshStandardMaterial).clone();
  stripSharedUserData(material);
  material.name = "neck";
  material.color.setRGB(gain[0], gain[1], gain[2]);
  const neck = new THREE.SkinnedMesh(neckGeo, material);
  neck.name = "Neck";
  neck.position.copy(primary.position);
  neck.quaternion.copy(primary.quaternion);
  neck.scale.copy(primary.scale);
  neck.castShadow = primary.castShadow;
  neck.receiveShadow = primary.receiveShadow;
  neck.frustumCulled = primary.frustumCulled;
  neck.bind(primary.skeleton, primary.bindMatrix);
  return neck;
}

export function swapHead(
  body: THREE.Object3D,
  donor: THREE.Object3D,
  opts: SwapHeadOptions = {},
): THREE.SkinnedMesh[] {
  const headPattern = opts.headPattern ?? DEFAULT_HEAD_PATTERN;
  const oldHeads = collectSkinnedMeshes(body).filter((m) => hasMaterialMatch(m, headPattern));
  if (!oldHeads.length) {
    throw new Error(`swapHead: ${body.name || "body"} has no matching head skin`);
  }

  const bodyBones = new Map<string, THREE.Bone>();
  body.traverse((obj) => {
    if (obj instanceof THREE.Bone) bodyBones.set(obj.name, obj);
  });

  const donorHeads = collectSkinnedMeshes(donor).filter((m) => hasMaterialMatch(m, headPattern));
  const donorMappedBones: THREE.Bone[][] = donorHeads.map((donorMesh) => {
    if (!donorMesh.skeleton) {
      throw new Error(`swapHead: ${donorMesh.name || "donor head"} has no skeleton`);
    }
    return donorMesh.skeleton.bones.map((bone) => {
      const targetBone = bodyBones.get(bone.name);
      if (!targetBone) {
        throw new Error(`swapHead: ${body.name || "body"} has no bone ${bone.name}`);
      }
      return targetBone;
    });
  });

  const parent = oldHeads[0]!.parent ?? body;
  const oldHeadSet = new Set(oldHeads);
  let neckMesh: THREE.SkinnedMesh | null = null;
  const clonedDonorMats = new Map<THREE.Material, THREE.Material>();
  const clonedDonorTexs = new Map<THREE.Texture, THREE.Texture>();
  const clonedDonorGeos = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  const addedEyeEntries: ClonedEyeMaterialEntry[] = [];
  const createdSkeletons: THREE.Skeleton[] = [];
  const added: THREE.SkinnedMesh[] = [];

  const isolateDonorTextures = (mat: THREE.Material) => {
    const rec = mat as unknown as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      const val = rec[key];
      if (val instanceof THREE.Texture && isOwnedCanvasTextureOf(val, donor)) {
        let nextTex = clonedDonorTexs.get(val);
        if (!nextTex) {
          nextTex = val.clone();
          stripSharedUserData(nextTex);
          nextTex.source = new THREE.TextureSource(val.source.data);
          nextTex.needsUpdate = true;
          markOwnedCanvasTexture(nextTex, body);
          clonedDonorTexs.set(val, nextTex);
        }
        rec[key] = nextTex;
      }
    }
  };

  const cloneDonorMaterial = (m: THREE.Material): THREE.Material => {
    const cached = clonedDonorMats.get(m);
    if (cached) return cached;
    if (hasEyeMaterialRecord(m)) {
      const entry = cloneEyeMaterial(m);
      if (entry) {
        isolateDonorTextures(entry.material);
        addedEyeEntries.push(entry);
        clonedDonorMats.set(m, entry.material);
        return entry.material;
      }
    }
    if (!isSharedMaterial(m)) {
      const nextMat = m.clone();
      stripSharedUserData(nextMat);
      isolateDonorTextures(nextMat);
      clonedDonorMats.set(m, nextMat);
      return nextMat;
    }
    return m;
  };

  const cloneDonorGeometry = (g: THREE.BufferGeometry): THREE.BufferGeometry => {
    if (isSharedGeometry(g)) return g;
    let nextGeo = clonedDonorGeos.get(g);
    if (!nextGeo) {
      nextGeo = cloneGeometryIsolatingUnshared(g);
      clonedDonorGeos.set(g, nextGeo);
    }
    return nextGeo;
  };

  try {
    if (opts.keepNeck) {
      const matchedHeads = oldHeads.filter((m) => hasMaterialMatch(m, /_head$/));
      const neckSources = matchedHeads.length ? matchedHeads : [oldHeads[0]!];
      const gain: [number, number, number] = Array.isArray(opts.keepNeck)
        ? opts.keepNeck
        : [1, 1, 1];
      neckMesh = buildNeckSleeve(body, neckSources, gain);
    }

    const existingSkeletons: THREE.Skeleton[] = [];
    for (const m of collectSkinnedMeshes(body)) {
      if (oldHeadSet.has(m)) continue;
      if (m.skeleton && !existingSkeletons.includes(m.skeleton)) {
        existingSkeletons.push(m.skeleton);
      }
    }
    if (neckMesh?.skeleton && !existingSkeletons.includes(neckMesh.skeleton)) {
      existingSkeletons.push(neckMesh.skeleton);
    }

    for (let i = 0; i < donorHeads.length; i++) {
      const donorMesh = donorHeads[i]!;
      const mappedBones = donorMappedBones[i]!;
      const cloned = donorMesh.clone();
      cloned.geometry = cloneDonorGeometry(donorMesh.geometry);
      cloned.material = Array.isArray(donorMesh.material)
        ? donorMesh.material.map(cloneDonorMaterial)
        : cloneDonorMaterial(donorMesh.material);
      if (donorMesh.customDepthMaterial) {
        cloned.customDepthMaterial = cloneDonorMaterial(donorMesh.customDepthMaterial);
      }
      if (donorMesh.customDistanceMaterial) {
        cloned.customDistanceMaterial = cloneDonorMaterial(donorMesh.customDistanceMaterial);
      }
      const matchedSkel = existingSkeletons.find((s) =>
        skeletonsMatch(s.bones, s.boneInverses, mappedBones, donorMesh.skeleton.boneInverses),
      );
      const skel =
        matchedSkel ??
        new THREE.Skeleton(
          mappedBones,
          donorMesh.skeleton.boneInverses.map((inv) => inv.clone()),
        );
      if (!matchedSkel) {
        existingSkeletons.push(skel);
        createdSkeletons.push(skel);
      }
      cloned.bind(skel, donorMesh.bindMatrix.clone());
      added.push(cloned);
    }
  } catch (err) {
    if (neckMesh) {
      neckMesh.geometry.dispose();
      const neckMats = Array.isArray(neckMesh.material)
        ? neckMesh.material
        : [neckMesh.material];
      for (const m of neckMats) m.dispose();
    }
    for (const skel of createdSkeletons) skel.dispose();
    for (const entry of addedEyeEntries) entry.detach();
    for (const tex of clonedDonorTexs.values()) disposeSupersededOwnedTexture(tex, body);
    for (const mat of clonedDonorMats.values()) mat.dispose();
    for (const geo of clonedDonorGeos.values()) disposeGeometryPreservingShared(geo);
    throw err;
  }

  if (neckMesh) parent.add(neckMesh);
  for (const oldMesh of oldHeads) {
    oldMesh.removeFromParent();
  }

  if (opts.copyFaceBones ?? true) {
    const donorHead = donor.getObjectByName("mixamorigHead") ?? donor.getObjectByName("Head");
    const bodyHead = body.getObjectByName("mixamorigHead") ?? body.getObjectByName("Head");
    if (donorHead && bodyHead) {
      bodyHead.traverse((bone) => {
        if (bone === bodyHead) return;
        const from = donorHead.getObjectByName(bone.name);
        if (from) {
          bone.position.copy(from.position);
          bone.quaternion.copy(from.quaternion);
          bone.scale.copy(from.scale);
        }
      });
    }
  }

  for (const cloned of added) {
    parent.add(cloned);
  }
  if (added.length > 0) {
    const copiedDonorTextures = new Set<THREE.Texture>();
    const collectMatTex = (m: THREE.Material | null | undefined) => {
      if (!m) return;
      for (const val of Object.values(m as unknown as Record<string, unknown>)) {
        if (val instanceof THREE.Texture) copiedDonorTextures.add(val);
      }
    };
    for (const mesh of added) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) collectMatTex(m);
      collectMatTex(mesh.customDepthMaterial);
      collectMatTex(mesh.customDistanceMaterial);
    }
    shareOwnedTextures(donor, body, copiedDonorTextures);
    shareNonLoadPersonOwnership(donor, body);
  }

  const activeSkeletons = new Set<THREE.Skeleton>();
  const activeMats = new Set<THREE.Material>();
  const activeTextures = new Set<THREE.Texture>();
  body.traverse((obj) => {
    if (obj instanceof THREE.SkinnedMesh && obj.skeleton) activeSkeletons.add(obj.skeleton);
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const allMats = [...mats, obj.customDepthMaterial, obj.customDistanceMaterial];
    for (const m of allMats) {
      if (!m) continue;
      activeMats.add(m);
      for (const val of Object.values(m as unknown as Record<string, unknown>)) {
        if (val instanceof THREE.Texture) activeTextures.add(val);
      }
    }
  });

  rebindSwappedEyesHandle(body, activeMats, addedEyeEntries);

  disposeSupersededGeometries(
    body,
    oldHeads.map((m) => m.geometry),
  );

  const disposedSkeletons = new Set<THREE.Skeleton>();
  const disposedMats = new Set<THREE.Material>();
  const droppedTextures = new Set<THREE.Texture>();
  for (const oldMesh of oldHeads) {
    if (
      oldMesh.skeleton &&
      !activeSkeletons.has(oldMesh.skeleton) &&
      !disposedSkeletons.has(oldMesh.skeleton)
    ) {
      disposedSkeletons.add(oldMesh.skeleton);
      oldMesh.skeleton.dispose();
    }
    const mats = Array.isArray(oldMesh.material) ? oldMesh.material : [oldMesh.material];
    const allOldMats = [...mats, oldMesh.customDepthMaterial, oldMesh.customDistanceMaterial];
    for (const m of allOldMats) {
      if (!m) continue;
      const sharedMat = isSharedMaterial(m);
      for (const val of Object.values(m as unknown as Record<string, unknown>)) {
        if (val instanceof THREE.Texture) {
          if (sharedMat) activeTextures.add(val);
          else droppedTextures.add(val);
        }
      }
      if (!sharedMat && !activeMats.has(m) && !disposedMats.has(m)) {
        disposedMats.add(m);
        disposeTrackedMaterial(m);
      }
    }
    if (oldMesh.customDepthMaterial) {
      oldMesh.customDepthMaterial = undefined as unknown as THREE.Material;
    }
    if (oldMesh.customDistanceMaterial) {
      oldMesh.customDistanceMaterial = undefined as unknown as THREE.Material;
    }
  }
  if (droppedTextures.size > 0) {
    disposeDroppedPersonTextures(droppedTextures, activeTextures, body);
  }

  body.updateMatrixWorld(true);
  return added;
}

export function recolorAtlas(
  root: THREE.Object3D,
  materialMatch: RegExp,
  paint: AtlasTexelPaint,
  opts: RecolorAtlasOptions = {},
): number {
  const createCanvas = opts.createCanvas ?? createDefaultCanvas;
  const clonedMaterials = new Map<THREE.Material, THREE.Material>();
  const supersededMaps = new Set<THREE.Texture>();

  const recolorMaterial = (material: THREE.Material): THREE.Material => {
    const cached = clonedMaterials.get(material);
    if (cached) return cached;

    const std = material as THREE.MeshStandardMaterial;
    if (!materialMatch.test(std.name) || !std.map) {
      return material;
    }

    const image = getCanvasDrawableImage(std.map);
    if (!image) return material;
    const { width, height } = image;

    const canvas = createCanvas(width, height);
    if (!canvas) return material;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return material;

    try {
      ctx.drawImage(image, 0, 0);
    } catch {
      return material;
    }
    const imageData = ctx.getImageData(0, 0, width, height);
    const pixels = imageData.data;
    opts.prepare?.(pixels, width, height, material);
    for (let i = 0; i < pixels.length; i += 4) {
      const texelIdx = i / 4;
      const u = (texelIdx % width) / width;
      const v = Math.floor(texelIdx / width) / height;
      const out = paint(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, u, v);
      if (out) {
        pixels[i] = out[0];
        pixels[i + 1] = out[1];
        pixels[i + 2] = out[2];
      }
    }
    ctx.putImageData(imageData, 0, 0);

    const nextMaterial = std.clone();
    stripSharedUserData(nextMaterial);
    nextMaterial.map = cloneTextureWithCanvas(std.map, canvas, root);
    if (!isSharedMaterial(material) && std.map instanceof THREE.Texture) {
      supersededMaps.add(std.map);
    }
    clonedMaterials.set(material, nextMaterial);
    return nextMaterial;
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.material = Array.isArray(obj.material)
      ? obj.material.map(recolorMaterial)
      : recolorMaterial(obj.material);
  });

  if (supersededMaps.size > 0) {
    disposeDroppedPersonTextures(
      supersededMaps,
      collectPersonTextures(root, clonedMaterials.keys()),
      root,
    );
  }
  disposeSupersededMaterials(root, clonedMaterials.keys());

  return clonedMaterials.size;
}

export function dyeMaterials(
  root: THREE.Object3D,
  materialMatch: RegExp,
  color: THREE.ColorRepresentation,
  opts: DyeMaterialsOptions = {},
): number {
  const clonedMaterials = new Map<THREE.Material, THREE.Material>();
  const supersededMaps = new Set<THREE.Texture>();

  const dyeOne = (material: THREE.Material): THREE.Material => {
    const cached = clonedMaterials.get(material);
    if (cached) return cached;
    if (!materialMatch.test(material.name)) return material;

    const cloned = material.clone() as THREE.MeshStandardMaterial;
    stripSharedUserData(cloned);
    cloned.color.set(color);
    if (!opts.keepMap && "map" in cloned) {
      if (!isSharedMaterial(material) && cloned.map instanceof THREE.Texture) {
        supersededMaps.add(cloned.map);
      }
      cloned.map = null;
    }
    clonedMaterials.set(material, cloned);
    return cloned;
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.material = Array.isArray(obj.material) ? obj.material.map(dyeOne) : dyeOne(obj.material);
  });

  if (supersededMaps.size > 0) {
    disposeDroppedPersonTextures(
      supersededMaps,
      collectPersonTextures(root, clonedMaterials.keys()),
      root,
    );
  }
  disposeSupersededMaterials(root, clonedMaterials.keys());

  return clonedMaterials.size;
}

type CurvePoints = readonly (readonly [number, number])[];

function evalCurve(keys: CurvePoints, x: number): number {
  if (x <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const [x1, y1] = keys[i]!;
    const [x0, y0] = keys[i - 1]!;
    if (x <= x1) return y0 + (y1 - y0) * THREE.MathUtils.smoothstep(x, x0, x1);
  }
  return keys[keys.length - 1]![1];
}

function gaussianBump(x: number, at: number, width: number): number {
  return Math.exp(-(((x - at) / width) ** 2));
}

const FATTEN_SIDE: CurvePoints = [
  [-0.4, 0.2],
  [-0.05, 0.36],
  [0.25, 0.46],
  [0.6, 0.34],
  [0.85, 0.14],
  [1.05, 0.04],
];
const FATTEN_FRONT: CurvePoints = [
  [-0.4, 0.15],
  [-0.18, 0.45],
  [0.06, 1.2],
  [0.32, 1.3],
  [0.62, 0.72],
  [0.85, 0.24],
  [1.05, 0.06],
];
const FATTEN_BACK: CurvePoints = [
  [-0.4, 0.3],
  [0, 0.4],
  [0.4, 0.34],
  [0.8, 0.2],
  [1.05, 0.1],
];
const FATTEN_UPPER_ARM: CurvePoints = [
  [0, 0.24],
  [0.45, 0.5],
  [1, 0.34],
];
const FATTEN_FOREARM: CurvePoints = [
  [0, 0.34],
  [0.3, 0.38],
  [1, 0.1],
];
const FATTEN_THIGH: CurvePoints = [
  [0, 0.3],
  [0.4, 0.36],
  [1, 0.22],
];
const FATTEN_CALF: CurvePoints = [
  [0, 0.22],
  [0.35, 0.28],
  [1, 0.1],
];

export function fattenGrowth(h: number) {
  return {
    side: evalCurve(FATTEN_SIDE, h),
    front: evalCurve(FATTEN_FRONT, h),
    back: evalCurve(FATTEN_BACK, h),
  };
}

export function fatten(
  person: THREE.Object3D,
  amountOrOpts: number | FattenOptions = {},
  faceAmount?: number,
): THREE.Object3D {
  const opts: FattenOptions =
    typeof amountOrOpts === "number"
      ? { amount: amountOrOpts, face: faceAmount ?? amountOrOpts }
      : amountOrOpts;
  const amount = opts.amount ?? 1;
  const face = opts.face ?? amount;
  person.userData.fattened = amount;
  const prefix = opts.bonePrefix ?? "mixamorig";

  person.updateMatrixWorld(true);
  const toPerson = person.matrixWorld.clone().invert();
  const at = (name: string) => {
    const bone = person.getObjectByName(`${prefix}${name}`) ?? person.getObjectByName(name);
    if (!bone) throw new Error(`fatten: ${person.name || "person"} has no bone ${name}`);
    return bone.getWorldPosition(new THREE.Vector3()).applyMatrix4(toPerson);
  };
  const hips = at("Hips");
  const neck = at("Neck");
  const head = at("Head");
  const skull = new THREE.Box3();
  const meshes = collectSkinnedMeshes(person);

  type DeformField = (p: THREE.Vector3, out: THREE.Vector3) => void;
  const axis = new THREE.Vector3();
  const foot = new THREE.Vector3();
  const limb = (a: THREE.Vector3, b: THREE.Vector3, grow: CurvePoints): DeformField => (p, out) => {
    axis.subVectors(b, a);
    const lenSq = axis.lengthSq();
    const u = lenSq > 1e-12 ? THREE.MathUtils.clamp(foot.subVectors(p, a).dot(axis) / lenSq, 0, 1) : 0;
    foot.copy(a).addScaledVector(axis, u);
    out.subVectors(p, foot).multiplyScalar(evalCurve(grow, u) * amount);
  };
  const thigh = (s: 1 | -1, a: THREE.Vector3, b: THREE.Vector3, grow: CurvePoints): DeformField => {
    const round = limb(a, b, grow);
    return (p, out) => {
      round(p, out);
      const inner = (p.x + out.x) * s;
      if (inner < 0.004) out.x = p.x * s < 0.004 ? 0 : 0.004 * s - p.x;
    };
  };
  const torso: DeformField = (p, out) => {
    const span = Math.max(1e-4, neck.y - hips.y);
    const h = (p.y - hips.y) / span;
    const z = p.z - hips.z;
    const ahead = THREE.MathUtils.smoothstep(z, -0.02, 0.1);
    const belly = gaussianBump(h, 0.05, 0.28) * ahead;
    out.set(
      p.x * evalCurve(FATTEN_SIDE, h) * amount,
      -0.05 * belly * amount,
      z * THREE.MathUtils.lerp(evalCurve(FATTEN_BACK, h), evalCurve(FATTEN_FRONT, h), ahead) * amount,
    );
  };
  const throat = (p: THREE.Vector3) => {
    const up = p.y - (skull.max.y - 0.232);
    return (
      gaussianBump(up, -0.03, 0.034) *
      gaussianBump(p.x, 0, 0.07) *
      THREE.MathUtils.smoothstep(p.z - head.z, -0.04, 0.03)
    );
  };
  const headField: DeformField = (p, out) => {
    const chin = skull.max.y - 0.232;
    const up = p.y - chin;
    const side = Math.sign(p.x) || 1;
    const front = THREE.MathUtils.smoothstep(p.z - head.z, -0.06, 0.05);
    const cheek = gaussianBump(up, 0.062, 0.04) * gaussianBump(Math.abs(p.x), 0.062, 0.032) * front;
    const jowl = gaussianBump(up, 0.004, 0.034) * gaussianBump(Math.abs(p.x), 0.055, 0.04);
    const wide = gaussianBump(up, 0.035, 0.075);
    const roll = throat(p);
    out.set(
      side * (0.013 * cheek + 0.01 * jowl) * face + p.x * 0.075 * wide * face,
      (-0.009 * jowl - 0.012 * roll) * face,
      (0.008 * cheek + 0.006 * jowl + 0.045 * roll) * face,
    );
  };
  const tube = limb(neck.clone().setY(neck.y - 0.05), head, [
    [0, 0.3],
    [0.6, 0.46],
    [1, 0.42],
  ]);
  const neckRound: DeformField = (p, out) => {
    tube(p, out);
    const roll = throat(p) * face;
    out.z += 0.05 * roll;
    out.y -= 0.012 * roll;
  };

  const fields = new Map<string, DeformField>();
  for (const b of ["Hips", "Spine", "Spine1", "Spine2"]) fields.set(b, torso);
  fields.set("Neck", neckRound);
  for (const b of ["Head", "HeadTop_End"]) fields.set(b, headField);
  for (const [side, s] of [
    ["Left", 1],
    ["Right", -1],
  ] as const) {
    const [arm, fore, hand] = [at(`${side}Arm`), at(`${side}ForeArm`), at(`${side}Hand`)];
    const [up, knee, ankle] = [at(`${side}UpLeg`), at(`${side}Leg`), at(`${side}Foot`)];
    fields.set(`${side}Shoulder`, torso);
    fields.set(`${side}Arm`, limb(arm, fore, FATTEN_UPPER_ARM));
    fields.set(`${side}ForeArm`, limb(fore, hand, FATTEN_FOREARM));
    fields.set(`${side}UpLeg`, thigh(s, up, knee, FATTEN_THIGH));
    fields.set(`${side}Leg`, thigh(s, knee, ankle, FATTEN_CALF));
  }
  const zeroField: DeformField = (_, out) => out.set(0, 0, 0);
  const fieldOf = (bone: THREE.Object3D): DeformField => {
    for (let o: THREE.Object3D | null = bone; o && o !== person; o = o.parent) {
      const name = prefix && o.name.startsWith(prefix) ? o.name.slice(prefix.length) : o.name;
      const found = fields.get(name);
      if (found) return found;
      if (/Hand|Foot/.test(name)) return zeroField;
    }
    return zeroField;
  };

  const p = new THREE.Vector3();
  const part = new THREE.Vector3();
  const skin = new THREE.Matrix4();
  const one = new THREE.Matrix4();
  const back = new THREE.Matrix4();
  const perVertex = (
    mesh: THREE.SkinnedMesh,
    visit: (i: number, weights: [number, number][]) => void,
  ) => {
    mesh.skeleton.update();
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (!position || !skinIndex || !skinWeight) return;
    const bones = mesh.skeleton.bones.map((b, i) =>
      new THREE.Matrix4().multiplyMatrices(b.matrixWorld, mesh.skeleton.boneInverses[i]!),
    );
    const outer = new THREE.Matrix4()
      .multiplyMatrices(toPerson, mesh.matrixWorld)
      .multiply(mesh.bindMatrixInverse);
    for (let i = 0; i < position.count; i++) {
      const weights: [number, number][] = [];
      skin.elements.fill(0);
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.getComponent(i, k);
        if (w <= 0) continue;
        const j = skinIndex.getComponent(i, k);
        weights.push([j, w]);
        for (let e = 0; e < 16; e++) skin.elements[e]! += bones[j]!.elements[e]! * w;
      }
      if (!weights.length) continue;
      one.multiplyMatrices(outer, skin).multiply(mesh.bindMatrix);
      visit(i, weights);
    }
  };
  for (const mesh of meshes) {
    perVertex(mesh, (i, weights) => {
      const lead = mesh.skeleton.bones[weights.reduce((a, b) => (b[1] > a[1] ? b : a))[0]]!;
      if (lead.name.endsWith("Head")) {
        skull.expandByPoint(
          p.fromBufferAttribute(mesh.geometry.attributes.position!, i).applyMatrix4(one),
        );
      }
    });
  }
  if (skull.isEmpty()) skull.setFromCenterAndSize(head, new THREE.Vector3(0.2, 0.24, 0.2));

  const moved = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const jacobian = new THREE.Matrix3();
  const eps = 0.002;
  const superseded = new Set<THREE.BufferGeometry>();
  for (const mesh of meshes) {
    const srcGeo = mesh.geometry;
    const lazy = getLazyMorphRecord(srcGeo);
    if (!lazy) leanFace(mesh, superseded);
    const baseGeo = mesh.geometry;
    const nextGeo = makeShallowGeometry(baseGeo, !lazy);
    const { position, normal } = nextGeo.attributes;
    if (!position) continue;
    mesh.geometry = nextGeo;
    const bent = mesh.skeleton.bones.map(fieldOf);
    const pos = new Float32Array(position.count * 3);
    const nor = normal ? new Float32Array(position.count * 3) : null;
    for (let i = 0; i < position.count; i++) {
      pos[i * 3] = position.getX(i);
      pos[i * 3 + 1] = position.getY(i);
      pos[i * 3 + 2] = position.getZ(i);
      if (normal && nor) {
        nor[i * 3] = normal.getX(i);
        nor[i * 3 + 1] = normal.getY(i);
        nor[i * 3 + 2] = normal.getZ(i);
      }
    }
    const n = new THREE.Vector3();
    const turn = new THREE.Matrix3();
    perVertex(mesh, (i, weights) => {
      const rest = new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(one);
      moved.forEach((m, probe) => {
        p.copy(rest);
        if (probe) p.setComponent(probe - 1, p.getComponent(probe - 1) + eps);
        m.copy(p);
        for (const [j, w] of weights) {
          bent[j]!(p, part);
          m.addScaledVector(part, w);
        }
      });
      const [o, dx, dy, dz] = moved as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
      back.copy(one).invert();
      o.applyMatrix4(back).toArray(pos, i * 3);
      if (normal && nor) {
        jacobian.set(
          dx.x - o.x,
          dy.x - o.x,
          dz.x - o.x,
          dx.y - o.y,
          dy.y - o.y,
          dz.y - o.y,
          dx.z - o.z,
          dy.z - o.z,
          dz.z - o.z,
        );
        turn.setFromMatrix4(one);
        n.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize();
        if (Math.abs(jacobian.determinant()) > 1e-12) {
          n.applyMatrix3(jacobian.invert().transpose()).normalize();
        }
        n.applyMatrix3(turn.setFromMatrix4(back)).normalize().toArray(nor, i * 3);
      }
    });
    const posAttr = new THREE.BufferAttribute(pos, 3);
    const norAttr = nor ? new THREE.BufferAttribute(nor, 3) : null;
    mesh.geometry.setAttribute("position", posAttr);
    if (norAttr) mesh.geometry.setAttribute("normal", norAttr);
    mesh.geometry.computeBoundingBox();
    mesh.geometry.computeBoundingSphere();
    if (lazy) {
      registerLazyMorphOverlay(mesh.geometry, srcGeo, lazy.dictionary);
    }
    superseded.add(srcGeo);
    if (baseGeo !== srcGeo) superseded.add(baseGeo);
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
  }
  disposeSupersededGeometries(person, superseded);
  return person;
}

function toRgb255(color: RgbColor | THREE.ColorRepresentation): RgbColor {
  if (Array.isArray(color)) return [color[0], color[1], color[2]];
  const srgb = { r: 0, g: 0, b: 0 };
  new THREE.Color(color).getRGB(srgb, THREE.SRGBColorSpace);
  return [Math.round(srgb.r * 255), Math.round(srgb.g * 255), Math.round(srgb.b * 255)];
}

export function dyeClothTexel(
  r: number,
  g: number,
  b: number,
  to: RgbColor,
  mean = 0.5,
  contrast = 0.8,
): RgbColor {
  const lum = (r * 0.3 + g * 0.59 + b * 0.11) / 255;
  const safeMean = Math.max(0.02, mean);
  const k = Math.max(0.12, 1 + (lum / safeMean - 1) * contrast);
  return [
    Math.min(255, Math.round(to[0] * k)),
    Math.min(255, Math.round(to[1] * k)),
    Math.min(255, Math.round(to[2] * k)),
  ];
}

function isAtlasSkinTexel(r: number, g: number, b: number, darkest = 95): boolean {
  return r > darkest && r > g * 1.12 && g > b * 1.02;
}

interface BodyTriangle {
  corners: THREE.Vector2[];
  arm: boolean;
  handCorners: number;
  finger: boolean;
  foot: boolean;
  legCorners: number;
  torsoCorners: number;
}

function bodyUvs(meshes: THREE.SkinnedMesh[]) {
  const hands: THREE.Vector2[] = [];
  const triangles: BodyTriangle[] = [];
  for (const mesh of meshes) {
    const uv = mesh.geometry.getAttribute("uv");
    const joints = mesh.geometry.getAttribute("skinIndex");
    const weights = mesh.geometry.getAttribute("skinWeight");
    if (!uv || !joints || !weights) continue;
    const leads = Array.from({ length: uv.count }, (_, i) => {
      let lead = 0;
      for (let k = 1; k < 4; k++) {
        if (weights.getComponent(i, k) > weights.getComponent(i, lead)) lead = k;
      }
      return mesh.skeleton.bones[joints.getComponent(i, lead)]!.name;
    });
    const corners = leads.map((bone, i) => {
      const at = new THREE.Vector2(uv.getX(i), uv.getY(i));
      if (/Hand/.test(bone)) hands.push(at);
      return at;
    });
    const armed = leads.map((bone) => /Arm|Hand|Finger|ForeTwist/i.test(bone));
    const handed = leads.map((bone) => /Hand|Finger/i.test(bone));
    const fingered = leads.map((bone) => /Finger(?!0$)|Hand(Thumb(?!1$)|Index|Middle|Ring|Pinky)/i.test(bone));
    const footed = leads.map((bone) => /Foot|Toe/i.test(bone));
    const legged = leads.map((bone) => !/Arm/i.test(bone) && /Leg|Thigh|Calf|Foot|Toe/i.test(bone));
    const chested = leads.map((bone) => /Spine|Neck|Clavicle|Shoulder/i.test(bone));
    const index = mesh.geometry.index;
    for (let i = 0, n = index?.count ?? uv.count; i + 2 < n; i += 3) {
      const own = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k));
      triangles.push({
        corners: own.map((v) => corners[v]!),
        arm: own.filter((v) => armed[v]).length > 1,
        handCorners: own.filter((v) => handed[v]).length,
        finger: own.filter((v) => fingered[v]).length > 1,
        foot: own.filter((v) => footed[v]).length > 1,
        legCorners: own.filter((v) => legged[v]).length,
        torsoCorners: own.filter((v) => chested[v]).length,
      });
    }
  }
  return { hands, triangles };
}

const UPPER = 1;
const ARM = 2;
const LEG = 3;
const HAND = 4;
const FOOT = 5;
const ARM_WITH_HAND = 6;

function islandParts(triangles: BodyTriangle[]): number[] {
  const parent = new Map<string, string>();
  const rootOf = (key: string): string => {
    const up = parent.get(key) ?? key;
    if (up === key) return key;
    const root = rootOf(up);
    parent.set(key, root);
    return root;
  };
  const keys = triangles.map(({ corners }) => corners.map((uv) => `${uv.x.toFixed(4)},${uv.y.toFixed(4)}`));
  for (const [first, ...rest] of keys) {
    for (const key of rest) parent.set(rootOf(key), rootOf(first!));
  }
  const islands = new Map<
    string,
    { size: number; arm: number; hand: number; fingers: boolean; leg: number; torso: number; foot: number; inner: boolean }
  >();
  triangles.forEach(({ corners, arm, handCorners, finger, foot, legCorners, torsoCorners }, i) => {
    const root = rootOf(keys[i]![0]!);
    const island = islands.get(root) ??
      { size: 0, arm: 0, hand: 0, fingers: false, leg: 0, torso: 0, foot: 0, inner: false };
    islands.set(root, island);
    island.size++;
    island.arm += arm ? 1 : 0;
    island.hand += handCorners > 1 ? 1 : 0;
    island.fingers ||= finger;
    island.leg += legCorners / 3;
    island.torso += torsoCorners / 3;
    island.foot += foot ? 1 : 0;
    island.inner ||= corners.some((uv) => Math.abs((((uv.x % 1) + 1) % 1) - 0.5) < 0.2);
  });
  return keys.map(([key]) => {
    const { size, arm, hand, fingers, leg, torso, foot, inner } = islands.get(rootOf(key!))!;
    if (foot > size / 2) return FOOT;
    if (fingers && hand > size / 2) return hand > size * 0.85 ? HAND : ARM_WITH_HAND;
    if (arm > size / 2) return ARM;
    if (torso > size / 4) return UPPER;
    return inner && leg <= size / 2 ? UPPER : LEG;
  });
}

function partTexels(triangles: BodyTriangle[], width: number, height: number, onTop: boolean): Uint8Array {
  const part = new Uint8Array(width * height);
  const island = islandParts(triangles);
  for (const [n, { corners, arm, handCorners, finger }] of triangles.entries()) {
    const gripping = island[n] === ARM_WITH_HAND;
    const kind = gripping ? ARM : island[n]!;
    const whole = onTop && kind === ARM ? UPPER : kind;
    const held = whole === HAND || finger || (gripping && handCorners === 3);
    const own = whole === FOOT ? FOOT : held ? HAND : arm ? ARM : whole;
    const tile = corners[0]!.clone().add(corners[1]!).add(corners[2]!).divideScalar(3).floor();
    const [a, b, c] = corners.map((uv) => ({ x: (uv.x - tile.x) * width, y: (uv.y - tile.y) * height }));
    const area = (b!.x - a!.x) * (c!.y - a!.y) - (b!.y - a!.y) * (c!.x - a!.x);
    if (area === 0) continue;
    const side = (p: { x: number; y: number }, q: { x: number; y: number }, x: number, y: number) =>
      ((q.x - p.x) * (y - p.y) - (q.y - p.y) * (x - p.x)) / area;
    const x1 = Math.min(width - 1, Math.floor(Math.max(a!.x, b!.x, c!.x)));
    const y1 = Math.min(height - 1, Math.floor(Math.max(a!.y, b!.y, c!.y)));
    for (let y = Math.max(0, Math.floor(Math.min(a!.y, b!.y, c!.y))); y <= y1; y++) {
      for (let x = Math.max(0, Math.floor(Math.min(a!.x, b!.x, c!.x))); x <= x1; x++) {
        if (side(a!, b!, x, y) < 0 || side(b!, c!, x, y) < 0 || side(c!, a!, x, y) < 0) continue;
        if (own >= (part[y * width + x] ?? 0) || own === ARM) part[y * width + x] = own;
      }
    }
  }
  const grown = new Int32Array(part.length);
  let tail = 0;
  for (let i = 0; i < part.length; i++) if (part[i]) grown[tail++] = i;
  for (let step = 0, head = 0; step < width * 0.02; step++) {
    for (const stop = tail; head < stop; head++) {
      const i = grown[head]!;
      const x = i % width;
      for (let side = 0; side < 4; side++) {
        const next = side === 0 ? (x > 0 ? i - 1 : -1) : side === 1 ? (x < width - 1 ? i + 1 : -1) : side === 2 ? i - width : i + width;
        if (next < 0 || next >= part.length || part[next]) continue;
        part[next] = part[i]!;
        grown[tail++] = next;
      }
    }
  }
  return part;
}

function skinTone(r: number, g: number, b: number) {
  if (r <= g || r < b) return null;
  const chroma = r - Math.min(g, b);
  return { hue: (60 * (g - b)) / chroma, saturation: chroma / r, light: r + g + b };
}

interface BodyMap {
  hands: THREE.Vector2[];
  onTop: boolean;
  part: Uint8Array;
}

const bodyMaps = new WeakMap<THREE.BufferGeometry, Map<string, BodyMap>>();

function mapBody(person: THREE.Object3D, materialMatch: RegExp, width: number, height: number): BodyMap {
  const meshes = collectSkinnedMeshes(person).filter((mesh) => hasMaterialMatch(mesh, materialMatch));
  const step = Math.max(1, Math.round(width / 1024));
  const across = Math.ceil(width / step);
  const down = Math.ceil(height / step);
  const key = `${width}x${height} ${meshes.map((mesh) => mesh.geometry.id)}`;
  const first = meshes[0]?.geometry;
  let small = first && bodyMaps.get(first)?.get(key);
  if (!small) {
    const { hands, triangles } = bodyUvs(meshes);
    const onTop = hands.length > 0 && hands.reduce((sum, uv) => sum + uv.y, 0) / hands.length < 0.5;
    small = { hands, onTop, part: partTexels(triangles, across, down, onTop) };
    if (first) bodyMaps.set(first, (bodyMaps.get(first) ?? new Map()).set(key, small));
  }
  if (step === 1) return small;
  const part = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    if (y % step) {
      part.copyWithin(row, row - width, row);
      continue;
    }
    for (let x = 0; x < width; x++) part[row + x] = small.part[(y / step) * across + ((x / step) | 0)]!;
  }
  return { ...small, part };
}

const dyeWarnings = new Set<string>();

function warnDyeOnce(message: string): void {
  if (dyeWarnings.has(message)) return;
  dyeWarnings.add(message);
  console.warn(message);
}

function keepOnlyBare(mask: Uint8Array, pixels: Uint8ClampedArray, part: Uint8Array, whose: number): void {
  let size = 0;
  let skin = 0;
  for (let i = 0; i < mask.length; i++) {
    if (part[i] !== whose || Math.max(pixels[i * 4]!, pixels[i * 4 + 1]!, pixels[i * 4 + 2]!) <= 20) continue;
    size++;
    skin += mask[i]!;
  }
  const bare = skin > size * 0.9;
  for (let i = 0; i < mask.length; i++) if (part[i] === whose) mask[i] = bare ? 1 : 0;
}

function handSkinMask(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  hands: THREE.Vector2[],
  part: Uint8Array,
  onTop: boolean,
): Uint8Array | null {
  const at = (t: number, size: number) => Math.min(size - 1, Math.round((((t % 1) + 1) % 1) * size));
  const samples = hands.map((uv) => (at(uv.y, height) * width + at(uv.x, width)) * 4);
  const median = (channel: number) =>
    samples.map((i) => pixels[i + channel]!).sort((a, b) => a - b)[samples.length >> 1]!;
  const hand = skinTone(median(0), median(1), median(2));
  if (!hand || hand.hue < 0 || hand.saturation < 0.2) return null;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) {
    const own = part[i];
    if (!onTop && (!own || own === LEG)) continue;
    const r = pixels[i * 4]!;
    const g = pixels[i * 4 + 1]!;
    const b = pixels[i * 4 + 2]!;
    if (r <= g || r < b) continue;
    const chroma = r - Math.min(g, b);
    const turn = (60 * (g - b)) / chroma - hand.hue;
    if (turn <= -16 || turn >= 8) continue;
    const depth = chroma / r / hand.saturation;
    const shade = (r + g + b) / hand.light;
    const x = i % width;
    const leg = own !== ARM && own !== HAND && i >= width * height * 0.53 && (x < width * 0.32 || x > width * 0.68);
    if (turn > (leg ? -16 : -9) && depth > (onTop ? 0.9 : 0.8) && depth < 1.6 && shade > (leg ? 0.35 : 0.55) && shade < 1.22) {
      mask[i] = 1;
    }
  }
  const lines = onTop ? height : width;
  const length = onTop ? width : height;
  const texel = (line: number, k: number) => (onTop ? line * width + k : k * width + line);
  const run = new Int32Array(lines);
  const skinEnd = new Int32Array(lines).fill(-1);
  const close = (line: number, k: number) => {
    const span = run[line]!;
    if (span >= length * 0.02) {
      const from = skinEnd[line]!;
      if (from >= 0 && k - span - from <= length * 0.08) {
        for (let worn = from; worn < k - span; worn++) mask[texel(line, worn)] = 1;
      }
      skinEnd[line] = k;
    }
    run[line] = 0;
  };
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i++) {
      const line = onTop ? y : x;
      const own = part[i];
      const limb = own === ARM || own === HAND;
      if (limb && mask[i]) {
        run[line]!++;
        continue;
      }
      if (run[line]) close(line, onTop ? x : y);
      if (!limb) skinEnd[line] = -1;
    }
  }
  for (let line = 0; line < lines; line++) close(line, length);
  if (!onTop) for (const whole of [UPPER, FOOT]) keepOnlyBare(mask, pixels, part, whole);
  return mask;
}

function sleevesReadAsSkin(pixels: Uint8ClampedArray, part: Uint8Array, skin: Uint8Array): boolean {
  const tally = [0, 1, 2].map(() => new Uint32Array(256));
  let samples = 0;
  for (let i = 0; i < skin.length; i += 61) {
    if (part[i] !== UPPER || skin[i] || Math.max(pixels[i * 4]!, pixels[i * 4 + 1]!, pixels[i * 4 + 2]!) <= 20) continue;
    samples++;
    for (let c = 0; c < 3; c++) tally[c]![pixels[i * 4 + c]!]!++;
  }
  if (!samples) return false;
  const [r, g, b] = tally.map((counts) => {
    let seen = 0;
    return counts.findIndex((count) => (seen += count) > samples >> 1);
  });
  let arm = 0;
  let worn = 0;
  let refused = 0;
  for (let i = 0; i < skin.length; i++) {
    if (part[i] !== ARM) continue;
    arm++;
    const apart = (pixels[i * 4]! - r!) ** 2 + (pixels[i * 4 + 1]! - g!) ** 2 + (pixels[i * 4 + 2]! - b!) ** 2;
    if (apart > 45 ** 2) continue;
    worn++;
    refused += skin[i]!;
  }
  return worn > arm * 0.05 && refused > worn / 2;
}

type DyeTopAtlas = (
  u: number,
  v: number,
  r: number,
  g: number,
  b: number,
  shortSleeves: boolean,
  skin: boolean,
  part: number,
) => DyeTopZone;

const handsBelowZone: DyeTopAtlas = (u, v, r, g, b, shortSleeves, skin, part) => {
  if (part === FOOT) return skin ? "skip" : "shoes";
  const edge = u < 0.3 || u > 0.7;
  if ((part === LEG || part === 0) && v < 0.44 && edge) return "bottom";
  const bareArm = shortSleeves && edge && v > 0.555 && isAtlasSkinTexel(r, g, b);
  return (part === UPPER || part === ARM) && !skin && !bareArm ? "top" : "skip";
};

const handsOnTopZone: DyeTopAtlas = (u, v, _r, _g, _b, _shortSleeves, skin, part) => {
  if (part === FOOT) return skin ? "skip" : "shoes";
  if ((part === LEG || part === 0) && v >= 0.53 && (u < 0.32 || u > 0.68)) return skin ? "skip" : "bottom";
  return (part === UPPER || part === ARM) && !skin ? "top" : "skip";
};

function warnNothingToDye(person: THREE.Object3D, materialMatch: RegExp, painted: number): void {
  const names = new Set<string>();
  person.traverse((o) => {
    if (o instanceof THREE.Mesh) for (const material of [o.material].flat()) names.add(material.name);
  });
  const who = person.name || "a person";
  const clothes = [...names].filter((name) => name.search(materialMatch) >= 0).join(", ");
  warnDyeOnce(
    painted
      ? `dyeTop: ${who}'s ${clothes} has no skin weights, so torso and sleeves cannot be told and neither is dyed; pass zone`
      : clothes
        ? `dyeTop: ${who} was not dyed: the texture of ${clothes} cannot be read (missing, or KTX2-compressed); load this person with WebP textures, as bun run real-cast writes them`
        : `dyeTop: ${who} has no material matching ${materialMatch}, only ${[...names].join(", ")}, so nothing was dyed; pass materialMatch naming the clothes`,
  );
}

export function dyeTop(person: THREE.Object3D, opts: DyeTopOptions): number {
  const topRgb = toRgb255(opts.top);
  const bottomRgb = opts.bottom !== undefined ? toRgb255(opts.bottom) : null;
  const shoesRgb = opts.shoes !== undefined ? toRgb255(opts.shoes) : null;
  const shortSleeves = opts.shortSleeves ?? false;
  const topMean = opts.topMean ?? (shortSleeves ? 0.17 : 0.5);
  const bottomMean = opts.bottomMean ?? (shortSleeves ? 0.45 : 0.6);
  const contrast = opts.contrast ?? (shortSleeves ? 0.75 : 0.9);
  const materialMatch = opts.materialMatch ?? /_body$/;
  let onTop = false;
  let atlasZone = handsBelowZone;
  let skinned = true;
  let skin: Uint8Array | null = null;
  let part: Uint8Array | null = null;
  let columns = 0;
  let rows = 0;
  let atlas = "";
  let chestDyed = 0;
  let chestBare = 0;
  const painted = recolorAtlas(
    person,
    materialMatch,
    (r, g, b, u, v) => {
      const i = Math.round(v * rows) * columns + Math.round(u * columns);
      if (!opts.zone && !bottomRgb && !part![i]) return null;
      const zone =
        opts.zone?.(u, v, r, g, b) ??
        atlasZone(u, v, r, g, b, shortSleeves, skin?.[i] === 1, part?.[i] ?? 0);
      const chest = onTop ? u >= 0.33 && u < 0.67 && v >= 0.25 && v < 0.53 : part?.[i] === UPPER;
      if (chest && Math.max(r, g, b) > 20) {
        if (zone === "top") chestDyed++;
        else if (skin?.[i]) chestBare++;
      }
      if (zone === "top") return dyeClothTexel(r, g, b, topRgb, topMean, contrast);
      if (zone === "bottom") {
        return bottomRgb ? dyeClothTexel(r, g, b, bottomRgb, bottomMean, contrast) : null;
      }
      if (zone === "shoes") {
        return shoesRgb ? dyeClothTexel(r, g, b, shoesRgb, 0.16, 0.6) : null;
      }
      return null;
    },
    {
      createCanvas: opts.createCanvas,
      prepare: (pixels, width, height, material) => {
        columns = width;
        rows = height;
        atlas = material.name;
        const body = mapBody(person, materialMatch, width, height);
        const { hands } = body;
        onTop = body.onTop;
        atlasZone = onTop ? handsOnTopZone : handsBelowZone;
        part = body.part;
        skinned = part.some(Boolean);
        skin = hands.length ? handSkinMask(pixels, width, height, hands, part, onTop) : null;
        if (skin && !opts.zone && sleevesReadAsSkin(pixels, part, skin)) {
          warnDyeOnce(`dyeTop: ${atlas}'s sleeves have the colour of the hands, so sleeves and arms may come out patchy; look at them, or pass zone`);
        }
        if (skin || !hands.length || opts.zone || (!onTop && shortSleeves)) return;
        warnDyeOnce(`dyeTop: ${atlas}'s hands are not skin-coloured, so bare skin cannot be told from cloth; if any shows, pass ${onTop ? "zone" : "shortSleeves or zone"}`);
      },
    },
  );
  if (!opts.zone && chestBare > 0 && chestDyed < (chestDyed + chestBare) * 0.1) {
    warnDyeOnce(`dyeTop: ${atlas}'s chest has the colour of the hands, so it stays as photographed (bare, or a skin-coloured top); pass zone to dye it`);
  }
  if (!painted || (!skinned && !opts.zone)) warnNothingToDye(person, materialMatch, painted);
  return painted;
}

const SUBTEXELS = [-0.75, -0.25, 0.25, 0.75].flatMap((x) =>
  [-0.75, -0.25, 0.25, 0.75].map((y) => [x, y] as const),
);
const isProbe = ([x, y]: readonly [number, number]) => Math.abs(x) === Math.abs(y) && (x === y || Math.abs(x) > 0.5);
const PROBES = SUBTEXELS.filter(isProbe);
const REST = SUBTEXELS.filter((at) => !isProbe(at));

type AtlasTriangle = {
  corners: [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  ax: number;
  ay: number;
  bx: number;
  by: number;
  cx: number;
  cy: number;
  area: number;
};

function atlasOwners(triangles: AtlasTriangle[], width: number, height: number): Int32Array {
  const owner = new Int32Array(width * height).fill(-1);
  const inside = new Uint8Array(width * height);
  triangles.forEach(({ ax, ay, bx, by, cx, cy, area }, id) => {
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx)) - 1);
    const x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)) + 1);
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy)) - 1);
    const y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)) + 1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const k = y * width + x;
        if (inside[k]) continue;
        const dx = x + 0.5 - ax;
        const dy = y + 0.5 - ay;
        const bv = (dx * (cy - ay) - dy * (cx - ax)) / area;
        const bw = (dy * (bx - ax) - dx * (by - ay)) / area;
        const low = Math.min(1 - bv - bw, bv, bw);
        if (low < -0.35) continue;
        owner[k] = id;
        if (low >= 0) inside[k] = 1;
      }
    }
  });
  return owner;
}

export function paintClothes(
  person: THREE.Object3D,
  paint: BodySpacePaint,
  optsOrSharper: number | PaintClothesOptions = {},
): THREE.Object3D {
  const opts: PaintClothesOptions =
    typeof optsOrSharper === "number" ? { sharper: optsOrSharper } : optsOrSharper;
  const sharper = Math.max(1, Math.round(opts.sharper ?? 1));
  const maxSize = opts.maxSize;
  const match = opts.materialMatch ?? /_body$/;
  const createCanvas = opts.createCanvas ?? createDefaultCanvas;
  const supersededMaps = new Set<THREE.Texture>();
  const supersededMaterials = new Set<THREE.Material>();

  person.updateMatrixWorld(true);
  const toPerson = person.matrixWorld.clone().invert();
  const groupsByMat = new Map<THREE.MeshStandardMaterial, THREE.SkinnedMesh[]>();
  person.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh) || Array.isArray(o.material)) return;
    const from = o.material as THREE.MeshStandardMaterial;
    if (!match.test(from.name) || !from.map) return;
    if (!o.geometry.getAttribute("uv")) return;
    let list = groupsByMat.get(from);
    if (!list) {
      list = [];
      groupsByMat.set(from, list);
    }
    list.push(o);
  });

  for (const [from, meshes] of groupsByMat.entries()) {
    if (!from.map) continue;
    const image = getCanvasDrawableImage(from.map);
    if (!image) continue;
    const w0 = image.width;
    const h0 = image.height;

    const rawW = w0 * sharper;
    const rawH = h0 * sharper;
    const capScale =
      maxSize !== undefined && Number.isFinite(maxSize) && maxSize > 0 && Math.max(rawW, rawH) > maxSize
        ? maxSize / Math.max(rawW, rawH)
        : 1;
    const width = Math.max(1, Math.round(rawW * capScale));
    const height = Math.max(1, Math.round(rawH * capScale));
    const canvas = createCanvas(width, height);
    if (!canvas) continue;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) continue;

    try {
      (ctx.drawImage as (img: CanvasImageSource, dx: number, dy: number, dw?: number, dh?: number) => void)(
        image,
        0,
        0,
        width,
        height,
      );
    } catch {
      continue;
    }
    const data = ctx.getImageData(0, 0, width, height);
    const px = data.data;
    const py = (v: number) => (from.map!.flipY ? 1 - v : v) * height;

    const triangles: AtlasTriangle[] = [];
    for (const o of meshes) {
      const g = o.geometry as THREE.BufferGeometry;
      const uv = g.getAttribute("uv");
      if (!uv) continue;
      const index = g.index;
      const triCount = index ? index.count : uv.count;
      const toBody = toPerson.clone().multiply(o.matrixWorld);
      const spots = Array.from({ length: uv.count }, (_, i) =>
        o.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(toBody),
      );
      for (let i = 0; i + 2 < triCount; i += 3) {
        const [i0, i1, i2] = (
          index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2]
        ) as [number, number, number];
        const ax = uv.getX(i0) * width, ay = py(uv.getY(i0));
        const bx = uv.getX(i1) * width, by = py(uv.getY(i1));
        const cx = uv.getX(i2) * width, cy = py(uv.getY(i2));
        const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if (Math.abs(area) < 1e-6) continue;
        triangles.push({ corners: [spots[i0]!, spots[i1]!, spots[i2]!], ax, ay, bx, by, cx, cy, area });
      }
    }

    const owner = atlasOwners(triangles, width, height);
    const at = new THREE.Vector3();
    const centre = new THREE.Vector3();
    const acrossX = new THREE.Vector3();
    const acrossY = new THREE.Vector3();
    const rgb: RgbColor = [0, 0, 0];
    const sum: RgbColor = [0, 0, 0];
    let painted = false;
    let flat = true;
    let first: RgbColor | null | undefined;
    const sample = (spots: typeof SUBTEXELS) => {
      for (const [sx, sy] of spots) {
        at.copy(centre).addScaledVector(acrossX, sx).addScaledVector(acrossY, sy);
        const to = paint(at, rgb);
        painted ||= to !== null;
        if (first === undefined) first = to && [to[0], to[1], to[2]];
        else if (flat)
          flat = to && first ? to[0] === first[0] && to[1] === first[1] && to[2] === first[2] : to === first;
        const picked = to ?? rgb;
        sum[0] += picked[0];
        sum[1] += picked[1];
        sum[2] += picked[2];
      }
    };
    for (let k = 0; k < owner.length; k++) {
      const t = triangles[owner[k]!];
      if (!t) continue;
      const { corners: [a, b, c], ax, ay, bx, by, cx, cy, area } = t;
      const dx = (k % width) + 0.5 - ax;
      const dy = Math.floor(k / width) + 0.5 - ay;
      const bv = (dx * (cy - ay) - dy * (cx - ax)) / area;
      const bw = (dy * (bx - ax) - dx * (by - ay)) / area;
      centre.set(0, 0, 0).addScaledVector(a, 1 - bv - bw).addScaledVector(b, bv).addScaledVector(c, bw);
      acrossX.set(0, 0, 0).addScaledVector(a, (by - cy) / area).addScaledVector(b, (cy - ay) / area).addScaledVector(c, (ay - by) / area);
      acrossY.set(0, 0, 0).addScaledVector(a, (cx - bx) / area).addScaledVector(b, (ax - cx) / area).addScaledVector(c, (bx - ax) / area);
      rgb[0] = px[k * 4]!;
      rgb[1] = px[k * 4 + 1]!;
      rgb[2] = px[k * 4 + 2]!;
      sum[0] = sum[1] = sum[2] = 0;
      painted = false;
      flat = true;
      first = undefined;
      sample(PROBES);
      let taken = PROBES.length;
      if (!flat) {
        sample(REST);
        taken += REST.length;
      }
      if (painted) {
        px[k * 4] = Math.round(sum[0] / taken);
        px[k * 4 + 1] = Math.round(sum[1] / taken);
        px[k * 4 + 2] = Math.round(sum[2] / taken);
      }
    }
    ctx.putImageData(data, 0, 0);
    const material = from.clone();
    stripSharedUserData(material);
    material.map = cloneTextureWithCanvas(from.map, canvas as unknown as AtlasCanvasLike, person);
    if (!isSharedMaterial(from) && from.map instanceof THREE.Texture) {
      supersededMaps.add(from.map);
    }
    supersededMaterials.add(from);
    for (const o of meshes) o.material = material;
  }
  if (supersededMaps.size > 0) {
    disposeDroppedPersonTextures(
      supersededMaps,
      collectPersonTextures(person, supersededMaterials),
      person,
    );
  }
  disposeSupersededMaterials(person, supersededMaterials);
  return person;
}

function unskinnerOf(mesh: THREE.SkinnedMesh): (vertexIndex: number) => THREE.Matrix4 {
  const si = mesh.geometry.getAttribute("skinIndex");
  const sw = mesh.geometry.getAttribute("skinWeight");
  const sum = new THREE.Matrix4();
  const part = new THREE.Matrix4();
  return (i: number) => {
    sum.elements.fill(0);
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k);
      if (w <= 0) continue;
      const b = si.getComponent(i, k);
      part.multiplyMatrices(mesh.skeleton.bones[b]!.matrixWorld, mesh.skeleton.boneInverses[b]!);
      for (let e = 0; e < 16; e++) sum.elements[e]! += part.elements[e]! * w;
    }
    const m = new THREE.Matrix4().copy(mesh.bindMatrixInverse).multiply(sum).multiply(mesh.bindMatrix);
    return Math.abs(m.determinant()) > 1e-12 ? m.invert() : new THREE.Matrix4();
  };
}

export function createSkinnedShell(
  person: THREE.Object3D,
  opts: SkinnedShellOptions,
): THREE.SkinnedMesh {
  person.updateMatrixWorld(true);
  const meshes = collectSkinnedMeshes(person);
  const bodyPattern = opts.bodyPattern ?? /_body$/;
  const mesh =
    meshes.find((m) => hasMaterialMatch(m, bodyPattern)) ??
    meshes.find((m) => m.userData.MhObjectType === "Basemesh") ??
    meshes[0];
  if (!mesh) {
    throw new Error(`createSkinnedShell: ${person.name || "person"} has no skinned body mesh`);
  }
  mesh.skeleton.update();

  const toPerson = person.matrixWorld.clone().invert();
  const meshToPerson = toPerson.clone().multiply(mesh.matrixWorld);
  const personToMesh = meshToPerson.clone().invert();

  const at = mesh.geometry.getAttribute("position");
  const si = mesh.geometry.getAttribute("skinIndex");
  const sw = mesh.geometry.getAttribute("skinWeight");
  const kept: { i: number; p: THREE.Vector3 }[] = [];
  for (let i = 0; i < at.count; i++) {
    let best = 0;
    for (let k = 1; k < 4; k++) {
      if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
    }
    const bone = mesh.skeleton.bones[si.getComponent(i, best)];
    if (!bone || !opts.bones.test(bone.name)) continue;
    const p = mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(meshToPerson);
    if (p.y > opts.from - 0.09 && p.y < opts.to + 0.09) kept.push({ i, p });
  }
  if (kept.length < 3) {
    throw new Error(
      `createSkinnedShell: ${opts.name} found only ${kept.length} body points between ${opts.from} and ${opts.to}`,
    );
  }

  const rowCount = Math.max(1, Math.round(opts.rows));
  const radial = Math.max(8, Math.round(opts.radialSegments ?? 40));
  const uvScale = opts.uv ?? [1, 1];
  const rows: { c: THREE.Vector3; r: number[] }[] = [];
  for (let j = 0; j <= rowCount; j++) {
    const y = THREE.MathUtils.lerp(opts.from, opts.to, j / rowCount);
    let near = kept.filter(({ p }) => Math.abs(p.y - y) < 0.05);
    if (!near.length) {
      near = [...kept].sort((a, b) => Math.abs(a.p.y - y) - Math.abs(b.p.y - y)).slice(0, 8);
    }
    const box = new THREE.Box3().setFromPoints(near.map(({ p }) => p));
    const c = box.getCenter(new THREE.Vector3()).setY(y);
    const r = Array.from({ length: radial }, (_, n) => {
      const a = (n / radial) * Math.PI * 2;
      let far = 0;
      for (const { p } of near) {
        const proj =
          ((p.x - c.x) * Math.sin(a) + (p.z - c.z) * Math.cos(a)) *
          Math.max(0.2, 1 - Math.abs(p.y - y) * 1.2);
        if (proj > far) far = proj;
      }
      return far;
    });
    rows.push({ c, r });
  }

  const unskin = unskinnerOf(mesh);
  const layers = opts.thick ? [0, 1] : [0];
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const skinI: number[] = [];
  const skinW: number[] = [];
  const v3 = new THREE.Vector3();

  for (const layer of layers) {
    rows.forEach(({ c, r }, j) => {
      for (let n = 0; n <= radial; n++) {
        const a = ((n % radial) / radial) * Math.PI * 2;
        const rn = r[n % radial]!;
        const smoothR = (rn * 2 + r[(n + 1) % radial]! + r[(n + radial - 1) % radial]!) / 4;
        const rad =
          Math.max(smoothR, rn * 0.985) +
          opts.out(j / rowCount, a) -
          layer * (opts.thick ?? 0);
        v3.set(c.x + Math.sin(a) * rad, c.y, c.z + Math.cos(a) * rad);
        let best = kept[0]!;
        let bestDist = Infinity;
        for (const k of kept) {
          const d = k.p.distanceToSquared(v3);
          if (d < bestDist) {
            bestDist = d;
            best = k;
          }
        }
        for (let k = 0; k < 4; k++) {
          skinI.push(si.getComponent(best.i, k));
          skinW.push(sw.getComponent(best.i, k));
        }
        v3.applyMatrix4(personToMesh).applyMatrix4(unskin(best.i));
        pos.push(v3.x, v3.y, v3.z);
        uv.push((n / radial) * uvScale[0], (j / rowCount) * uvScale[1]);
      }
    });
  }

  const ringStride = radial + 1;
  for (const layer of layers) {
    for (let j = 0; j < rowCount; j++) {
      for (let n = 0; n < radial; n++) {
        const a = layer * ringStride * (rowCount + 1) + j * ringStride + n;
        const q = [a, a + 1, a + ringStride, a + ringStride, a + 1, a + ringStride + 1] as const;
        if (layer) index.push(q[0], q[2], q[1], q[3], q[5], q[4]);
        else index.push(q[0], q[1], q[2], q[3], q[4], q[5]);
      }
    }
  }
  if (opts.thick) {
    for (const j of [0, rowCount]) {
      for (let n = 0; n < radial; n++) {
        const a = j * ringStride + n;
        const b = a + ringStride * (rowCount + 1);
        if (j) index.push(a, a + 1, b, b, a + 1, b + 1);
        else index.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinI, 4));
  g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinW, 4));
  g.setIndex(index);
  g.computeVertexNormals();

  const made = new THREE.SkinnedMesh(g, opts.material);
  made.name = opts.name;
  made.castShadow = made.receiveShadow = true;
  made.frustumCulled = false;
  (mesh.parent ?? person).add(made);
  made.position.copy(mesh.position);
  made.quaternion.copy(mesh.quaternion);
  made.scale.copy(mesh.scale);
  made.bind(mesh.skeleton, mesh.bindMatrix);
  made.updateMatrixWorld(true);
  return made;
}

function findBodySkinnedMesh(
  person: THREE.Object3D,
  materialMatch = /_body$/,
): THREE.SkinnedMesh {
  person.updateMatrixWorld(true);
  const meshes = collectSkinnedMeshes(person);
  const body =
    meshes.find((m) => hasMaterialMatch(m, materialMatch)) ??
    meshes.find((m) => m.userData.MhObjectType === "Basemesh") ??
    meshes[0];
  if (!body) {
    throw new Error(`${person.name || "person"} has no skinned body mesh`);
  }
  body.skeleton.update();
  return body;
}

function isTrouserUv(uv: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, i: number): boolean {
  const u = uv.getX(i);
  return uv.getY(i) < 0.44 && (u < 0.3 || u > 0.7);
}

export interface TaperLegsOptions {
  materialMatch?: RegExp;
  bonePrefix?: string;
}

export function taperLegs(
  person: THREE.Object3D,
  opts: TaperLegsOptions = {},
): THREE.SkinnedMesh {
  const mesh = findBodySkinnedMesh(person, opts.materialMatch);
  const prefix = opts.bonePrefix ?? "mixamorig";
  const unskin = unskinnerOf(mesh);
  const inv = mesh.matrixWorld.clone().invert();
  const si = mesh.geometry.getAttribute("skinIndex");
  const sw = mesh.geometry.getAttribute("skinWeight");
  const uv = mesh.geometry.getAttribute("uv");
  const from = mesh.geometry.getAttribute("position");
  const next = new Float32Array(from.count * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const p = new THREE.Vector3();
  const legRe = /(Left|Right)(UpLeg|Leg)$/;
  const trouserLegRe = /(Left|Right)(UpLeg|Leg|Foot)$/;

  for (let i = 0; i < from.count; i++) {
    p.fromBufferAttribute(from, i);
    if (si && sw) {
      let best = 0;
      for (let k = 1; k < 4; k++) {
        if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
      }
      const boneName = mesh.skeleton.bones[si.getComponent(i, best)]?.name ?? "";
      const side = (uv && isTrouserUv(uv, i) ? trouserLegRe : legRe).exec(boneName)?.[1];
      if (side) {
        const knee =
          mesh.skeleton.bones.find((x) => x.name === `${prefix}${side}Leg` || x.name.endsWith(`${side}Leg`));
        const ankle =
          mesh.skeleton.bones.find((x) => x.name === `${prefix}${side}Foot` || x.name.endsWith(`${side}Foot`));
        if (knee && ankle) {
          knee.getWorldPosition(a);
          ankle.getWorldPosition(b);
          const span = a.y - b.y;
          if (Math.abs(span) > 1e-5) {
            mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld);
            const u = (p.y - b.y) / span;
            const k =
              THREE.MathUtils.lerp(0.58, 0.84, THREE.MathUtils.smoothstep(u, 0.05, 0.6)) +
              0.16 * THREE.MathUtils.smoothstep(u, 0.72, 1.12);
            const cx = THREE.MathUtils.lerp(b.x, a.x, u);
            const cz =
              THREE.MathUtils.lerp(b.z, a.z, u) -
              0.018 * THREE.MathUtils.smoothstep(u, 0.2, 0.6) * (1 - THREE.MathUtils.smoothstep(u, 0.8, 1.1));
            p.x = cx + (p.x - cx) * k;
            p.z = cz + (p.z - cz) * k;
            p.applyMatrix4(inv).applyMatrix4(unskin(i));
          }
        }
      }
    }
    p.toArray(next, i * 3);
  }
  const srcGeo = mesh.geometry;
  const lazy = getLazyMorphRecord(srcGeo);
  const superseded: THREE.BufferGeometry[] = [srcGeo];
  if (!lazy) leanFace(mesh, superseded);
  const baseGeo = mesh.geometry;
  mesh.geometry = makeShallowGeometry(baseGeo, !lazy);
  mesh.geometry.setAttribute("position", new THREE.BufferAttribute(next, 3));
  mesh.geometry.computeBoundingBox();
  mesh.geometry.computeBoundingSphere();
  if (lazy) {
    registerLazyMorphOverlay(mesh.geometry, srcGeo, lazy.dictionary);
  }
  if (baseGeo !== srcGeo) superseded.push(baseGeo);
  disposeSupersededGeometries(person, superseded);
  return mesh;
}

export function dropHems(
  person: THREE.Object3D,
  belowY: number,
  opts: { materialMatch?: RegExp } = {},
): THREE.SkinnedMesh {
  const mesh = findBodySkinnedMesh(person, opts.materialMatch);
  const uv = mesh.geometry.getAttribute("uv");
  const pos = mesh.geometry.getAttribute("position");
  const index = mesh.geometry.index;
  if (!uv || !pos || !index) return mesh;

  const p = new THREE.Vector3();
  const hidden = Array.from({ length: pos.count }, (_, i) => {
    if (!isTrouserUv(uv, i)) return false;
    return mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).y < belowY;
  });
  const from = index.array;
  const kept: number[] = [];
  for (let i = 0; i < from.length; i += 3) {
    const a = from[i]!;
    const b = from[i + 1]!;
    const c = from[i + 2]!;
    if (!(hidden[a] && hidden[b] && hidden[c])) kept.push(a, b, c);
  }
  const srcGeo = mesh.geometry;
  const lazy = getLazyMorphRecord(srcGeo);
  const superseded: THREE.BufferGeometry[] = [srcGeo];
  if (!lazy) leanFace(mesh, superseded);
  const baseGeo = mesh.geometry;
  mesh.geometry = makeShallowGeometry(baseGeo, !lazy);
  mesh.geometry.clearGroups();
  mesh.geometry.setIndex(kept);
  mesh.geometry.computeBoundingBox();
  mesh.geometry.computeBoundingSphere();
  if (lazy) {
    registerLazyMorphOverlay(mesh.geometry, srcGeo, lazy.dictionary);
  }
  if (baseGeo !== srcGeo) superseded.push(baseGeo);
  disposeSupersededGeometries(person, superseded);
  return mesh;
}

export interface StitchingSample {
  dark: number;
  brass: number;
}

export function drawStitching(u: number, v: number): StitchingSample {
  let dark = 1;
  let brass = 0;
  for (const side of [-1, 1] as const) {
    const x = (u - 0.5) * side;
    const px = (x - 0.083) / 0.052;
    const py = (v - 0.665) / 0.052;
    const box = Math.max(Math.abs(px), Math.abs(py));
    dark *=
      1 -
      0.3 *
        THREE.MathUtils.smoothstep(box, 0.94, 0.98) *
        (1 - THREE.MathUtils.smoothstep(box, 0.99, 1.04));
    if (Math.abs(px) < 1) {
      const flap = -0.34 + 0.28 * (1 - Math.abs(px));
      dark *= 1 - 0.38 * Math.exp(-(((py - flap) / 0.035) ** 2)) * (py > -1 ? 1 : 0);
      dark *= 1 - 0.12 * Math.exp(-((px / 0.06) ** 2)) * (py > flap && py < 1 ? 1 : 0);
    }
    const d = Math.hypot(px, py + 0.2);
    brass = Math.max(brass, 1 - THREE.MathUtils.smoothstep(d, 0.08, 0.13));
  }
  return { dark, brass };
}

export interface DrapeLapOptions {
  materialMatch?: RegExp;
  bonePrefix?: string;
  gap?: number;
}

export function drapeLap(
  person: THREE.Object3D,
  opts: DrapeLapOptions = {},
): THREE.SkinnedMesh {
  const body = findBodySkinnedMesh(person, opts.materialMatch);
  const uv = body.geometry.getAttribute("uv");
  const pos = body.geometry.getAttribute("position");
  if (!uv || !pos) return body;

  const prefix = opts.bonePrefix ?? "mixamorig";
  const joint = (name: string) => {
    const b = person.getObjectByName(`${prefix}${name}`) ?? person.getObjectByName(name);
    if (!b) throw new Error(`drapeLap: ${person.name || "person"} has no bone ${name}`);
    return b.getWorldPosition(new THREE.Vector3());
  };

  const shirt = (i: number) => uv.getX(i) > 0.325 && uv.getX(i) < 0.675 && uv.getY(i) < 0.87;
  const jeans = (i: number) => !shirt(i) && uv.getY(i) < 0.42;
  const ALONG = 10;
  const ROUND = 24;
  const GAP = opts.gap ?? 0.012;

  const thighs = (["Left", "Right"] as const).map((side) => {
    const hip = joint(`${side}UpLeg`);
    const knee = joint(`${side}Leg`);
    const long = Math.max(1e-4, hip.distanceTo(knee));
    const axis = knee.clone().sub(hip).divideScalar(long);
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(axis, -axis.y);
    if (up.lengthSq() < 1e-10) up.set(0, 0, 1);
    else up.normalize();
    const across = new THREE.Vector3().crossVectors(axis, up).normalize();
    return {
      hip,
      long,
      axis,
      up,
      across,
      wide: Array.from({ length: ALONG }, () => new Float32Array(ROUND)),
    };
  });

  const out = new THREE.Vector3();
  const on = (thigh: (typeof thighs)[number], at: THREE.Vector3) => {
    out.subVectors(at, thigh.hip);
    const far = out.dot(thigh.axis);
    out.addScaledVector(thigh.axis, -far);
    const r = out.length();
    const turn = Math.atan2(out.dot(thigh.across), out.dot(thigh.up)) / (Math.PI * 2);
    return {
      k: far / thigh.long,
      r,
      high: out.dot(thigh.up) / Math.max(r, 1e-4),
      bin: Math.round((turn + 1) * ROUND) % ROUND,
    };
  };
  const row = (k: number) => Math.max(0, Math.min(ALONG - 1, Math.floor(k * ALONG)));

  const unskin = unskinnerOf(body);
  const invWorld = body.matrixWorld.clone().invert();
  const worldPts: THREE.Vector3[] = [];
  for (let i = 0; i < pos.count; i++) {
    const at = body.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(body.matrixWorld);
    worldPts.push(at);
    if (!jeans(i)) continue;
    const thigh = thighs.reduce((a, b) => (on(a, at).r < on(b, at).r ? a : b));
    const { k, r, bin } = on(thigh, at);
    if (k > 0.12 && k < 1) {
      const rIdx = row(k);
      for (const b of [bin, (bin + 1) % ROUND, (bin + ROUND - 1) % ROUND]) {
        thigh.wide[rIdx]![b] = Math.max(thigh.wide[rIdx]![b]!, r);
      }
    }
  }

  const moved = new Float32Array(pos.count * 3);
  const lifted = new Set<number>();
  for (let i = 0; i < pos.count; i++) {
    const at = worldPts[i]!.clone();
    let changed = false;
    if (shirt(i)) {
      for (const thigh of thighs) {
        const { k, r, high, bin } = on(thigh, at);
        if (k < 0.12 || k > 1.08) continue;
        const here = row(Math.max(0, k - 0.05));
        const next = row(k + 0.05);
        const want = Math.max(thigh.wide[here]![bin]!, thigh.wide[next]![bin]!) + GAP;
        const push = (want - r) * THREE.MathUtils.smoothstep(high, -0.5, 0);
        if (push <= 0 || out.lengthSq() < 1e-12) continue;
        at.addScaledVector(out.normalize(), push);
        changed = true;
      }
    }
    if (changed) {
      lifted.add(i);
      at.applyMatrix4(invWorld).applyMatrix4(unskin(i)).toArray(moved, i * 3);
    } else {
      moved[i * 3] = pos.getX(i);
      moved[i * 3 + 1] = pos.getY(i);
      moved[i * 3 + 2] = pos.getZ(i);
    }
  }

  const srcGeo = body.geometry;
  const lazy = getLazyMorphRecord(srcGeo);
  const superseded: THREE.BufferGeometry[] = [srcGeo];
  if (!lazy) leanFace(body, superseded);
  const baseGeo = body.geometry;
  body.geometry = makeShallowGeometry(baseGeo, !lazy);
  const movedAttr = new THREE.BufferAttribute(moved, 3);
  body.geometry.setAttribute("position", movedAttr);
  if (lifted.size > 0) {
    const normAttr = body.geometry.getAttribute("normal");
    if (normAttr) {
      const smoothGeo = new THREE.BufferGeometry();
      smoothGeo.setAttribute("position", movedAttr);
      if (body.geometry.index) smoothGeo.setIndex(body.geometry.index);
      smoothGeo.computeVertexNormals();
      const smoothNorm = smoothGeo.getAttribute("normal");
      if (smoothNorm) {
        const nextNorm = normAttr.clone();
        for (const i of lifted) {
          nextNorm.setXYZ(i, smoothNorm.getX(i), smoothNorm.getY(i), smoothNorm.getZ(i));
        }
        body.geometry.setAttribute("normal", nextNorm);
      }
    }
  }
  body.geometry.computeBoundingBox();
  body.geometry.computeBoundingSphere();
  if (lazy) {
    registerLazyMorphOverlay(body.geometry, srcGeo, lazy.dictionary);
  }
  if (baseGeo !== srcGeo) superseded.push(baseGeo);
  disposeSupersededGeometries(person, superseded);
  return body;
}

function isWarmSkinRgb(rgb: RgbColor): boolean {
  return rgb[0] > rgb[2] * 1.22 && rgb[0] > rgb[1] * 1.08;
}

function medianRgb(list: RgbColor[]): RgbColor {
  if (!list.length) {
    throw new Error("matchSkinTone: no skin-coloured texels to read a skin tone from");
  }
  return [0, 1, 2].map(
    (n) => list.map((c) => c[n]!).sort((x, y) => x - y)[Math.floor(list.length / 2)]!,
  ) as RgbColor;
}

function luminance255(rgb: RgbColor): number {
  return 0.3 * rgb[0] + 0.59 * rgb[1] + 0.11 * rgb[2];
}

export interface MatchSkinToneOptions {
  bodyMatch?: RegExp;
  headMatch?: RegExp;
  createCanvas?: RecolorAtlasOptions["createCanvas"];
}

export function matchSkinTone(
  person: THREE.Object3D,
  opts: MatchSkinToneOptions = {},
): number {
  const headMatch = opts.headMatch ?? /_head$/;
  const bodyMatch = opts.bodyMatch ?? /_body$/;
  const createCanvas = opts.createCanvas ?? createDefaultCanvas;
  const faceSamples: RgbColor[] = [];

  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const uv = o.geometry.getAttribute("uv");
    if (!uv) return;
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      if (!headMatch.test(std.name) || !std.map) continue;
      const image = getCanvasDrawableImage(std.map);
      if (!image) continue;
      const { width, height } = image;
      const canvas = createCanvas(width, height);
      if (!canvas) continue;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) continue;
      try {
        ctx.drawImage(image, 0, 0);
      } catch {
        continue;
      }
      const { data } = ctx.getImageData(0, 0, width, height);
      for (let i = 0; i < uv.count; i++) {
        const vCoord = std.map.flipY ? 1 - uv.getY(i) : uv.getY(i);
        const px = Math.min(width - 1, Math.max(0, Math.floor(uv.getX(i) * (width - 1))));
        const py = Math.min(height - 1, Math.max(0, Math.floor(vCoord * (height - 1))));
        const at = (py * width + px) * 4;
        const rgb: RgbColor = [data[at]!, data[at + 1]!, data[at + 2]!];
        if (isWarmSkinRgb(rgb)) faceSamples.push(rgb);
      }
    }
  });

  if (!faceSamples.length) return 0;
  const face = medianRgb(faceSamples);
  const cloned = new Map<THREE.Material, THREE.Material>();
  const supersededMaps = new Set<THREE.Texture>();

  const recolorBody = (mat: THREE.Material): THREE.Material => {
    const cached = cloned.get(mat);
    if (cached) return cached;
    const std = mat as THREE.MeshStandardMaterial;
    if (!bodyMatch.test(std.name) || !std.map) return mat;
    const image = getCanvasDrawableImage(std.map);
    if (!image) return mat;
    const { width, height } = image;
    const canvas = createCanvas(width, height);
    if (!canvas) return mat;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return mat;
    try {
      ctx.drawImage(image, 0, 0);
    } catch {
      return mat;
    }
    const imageData = ctx.getImageData(0, 0, width, height);
    const px = imageData.data;

    const skin: RgbColor[] = [];
    const spots: number[] = [];
    for (let at = 0; at < px.length; at += 4) {
      const rgb: RgbColor = [px[at]!, px[at + 1]!, px[at + 2]!];
      if (isWarmSkinRgb(rgb)) {
        skin.push(rgb);
        spots.push(at);
      }
    }
    if (!skin.length) return mat;
    const bodyMid = medianRgb(skin);
    const bodyLum = Math.max(1e-4, luminance255(bodyMid));
    const faceRG = face[0] / Math.max(1, face[1]);

    for (let i = 0; i < spots.length; i++) {
      const at = spots[i]!;
      const src = skin[i]!;
      const shade = luminance255(src) / bodyLum;
      const to: RgbColor = [
        face[0] * (0.7 * shade + (0.3 * src[0]) / Math.max(1, bodyMid[0])),
        face[1] * (0.7 * shade + (0.3 * src[1]) / Math.max(1, bodyMid[1])),
        face[2] * (0.7 * shade + (0.3 * src[2]) / Math.max(1, bodyMid[2])),
      ];
      to[0] = Math.min(to[0], to[1] * faceRG * 1.06);
      px[at] = Math.min(255, Math.max(0, Math.round(to[0])));
      px[at + 1] = Math.min(255, Math.max(0, Math.round(to[1])));
      px[at + 2] = Math.min(255, Math.max(0, Math.round(to[2])));
    }
    ctx.putImageData(imageData, 0, 0);

    const nextMat = std.clone();
    stripSharedUserData(nextMat);
    nextMat.map = cloneTextureWithCanvas(std.map, canvas, person);
    if (!isSharedMaterial(mat) && std.map instanceof THREE.Texture) {
      supersededMaps.add(std.map);
    }
    cloned.set(mat, nextMat);
    return nextMat;
  };

  person.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    o.material = Array.isArray(o.material)
      ? o.material.map(recolorBody)
      : recolorBody(o.material);
  });

  if (supersededMaps.size > 0) {
    disposeDroppedPersonTextures(
      supersededMaps,
      collectPersonTextures(person, cloned.keys()),
      person,
    );
  }
  disposeSupersededMaterials(person, cloned.keys());

  return cloned.size;
}

interface SubdivisionTopology {
  pairs: [number, number][];
  faces: number[];
  groups: { start: number; count: number; materialIndex?: number }[];
}

function subdivideTopology(
  index: THREE.BufferAttribute,
  count: number,
  fromGroups: readonly { start: number; count: number; materialIndex?: number }[],
): SubdivisionTopology {
  const pairs: [number, number][] = [];
  const seen = new Map<string, number>();
  const middle = (a: number, b: number) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    const old = seen.get(key);
    if (old !== undefined) return old;
    pairs.push([a, b]);
    seen.set(key, count + pairs.length - 1);
    return count + pairs.length - 1;
  };

  const faces: number[] = [];
  const groups: { start: number; count: number; materialIndex?: number }[] = [];
  const srcGroups = fromGroups.length ? fromGroups : [{ start: 0, count: index.count }];
  for (const group of srcGroups) {
    const start = faces.length;
    for (let i = group.start; i < group.start + group.count; i += 3) {
      const a = index.getX(i);
      const b = index.getX(i + 1);
      const c = index.getX(i + 2);
      const ab = middle(a, b);
      const bc = middle(b, c);
      const ca = middle(c, a);
      faces.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    }
    groups.push({ ...group, start, count: faces.length - start });
  }
  return { pairs, faces, groups };
}

function growAttribute(
  a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  count: number,
  pairs: readonly [number, number][],
): THREE.BufferAttribute {
  const out = new Float32Array((count + pairs.length) * a.itemSize);
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
  }
  for (let n = 0; n < pairs.length; n++) {
    const [p, q] = pairs[n]!;
    for (let k = 0; k < a.itemSize; k++) {
      out[(count + n) * a.itemSize + k] = (a.getComponent(p, k) + a.getComponent(q, k)) * 0.5;
    }
  }
  return new THREE.BufferAttribute(out, a.itemSize);
}

interface SubdivideMorphStep {
  readonly count: number;
  readonly pairs: readonly [number, number][];
}

function createSubdividedMorphProvider(
  sourceProvider: LazyMorphDataProvider,
  steps: readonly SubdivideMorphStep[],
): LazyMorphDataProvider {
  if (steps.length === 0) return sourceProvider;
  return (): LazyMorphData | null => {
    const src = sourceProvider();
    if (!src) return null;
    let currentMorphs: Partial<
      Record<
        keyof THREE.BufferGeometry["morphAttributes"],
        (THREE.BufferAttribute | THREE.InterleavedBufferAttribute)[]
      >
    > = {};
    for (const key of Object.keys(src.morphAttributes) as (keyof typeof src.morphAttributes)[]) {
      const shapes = src.morphAttributes[key];
      if (shapes && shapes.length > 0) currentMorphs[key] = shapes;
    }
    for (const step of steps) {
      const nextMorphs: typeof currentMorphs = {};
      for (const key of Object.keys(currentMorphs) as (keyof typeof currentMorphs)[]) {
        const shapes = currentMorphs[key];
        if (shapes && shapes.length > 0) {
          nextMorphs[key] = shapes.map((s) => growAttribute(s, step.count, step.pairs));
        }
      }
      currentMorphs = nextMorphs;
    }
    return {
      morphAttributes: currentMorphs,
      morphTargetsRelative: src.morphTargetsRelative,
    };
  };
}

function subdivideSkinnedGeometry(
  from: THREE.BufferGeometry,
  mode: "cubic" | "phong",
): { geometry: THREE.BufferGeometry; step: SubdivideMorphStep | null } {
  const index = from.index;
  const position = from.getAttribute("position");
  const normal = from.getAttribute("normal");
  if (!index || !position || !normal) {
    const geometry = from.clone();
    stripSharedUserData(geometry);
    return { geometry, step: null };
  }

  const count = position.count;
  const { pairs, faces, groups } = subdivideTopology(index, count, from.groups);
  const grown = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) =>
    growAttribute(a, count, pairs);

  const to = new THREE.BufferGeometry();
  for (const [name, attr] of Object.entries(from.attributes)) {
    if (!name.startsWith("skin")) to.setAttribute(name, grown(attr));
  }

  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();
  const na = new THREE.Vector3();
  const nb = new THREE.Vector3();
  const edge = new THREE.Vector3();
  const at = new THREE.Vector3();
  const onA = new THREE.Vector3();
  const onB = new THREE.Vector3();
  const outPos = to.getAttribute("position");
  const outNorm = to.getAttribute("normal");

  for (let n = 0; n < pairs.length; n++) {
    const [a, b] = pairs[n]!;
    pa.fromBufferAttribute(position, a);
    pb.fromBufferAttribute(position, b);
    na.fromBufferAttribute(normal, a);
    nb.fromBufferAttribute(normal, b);
    at.addVectors(pa, pb).multiplyScalar(0.5);

    if (mode === "phong") {
      onA.copy(at).addScaledVector(na, -at.clone().sub(pa).dot(na));
      onB.copy(at).addScaledVector(nb, -at.clone().sub(pb).dot(nb));
      const sharp = THREE.MathUtils.smoothstep(na.dot(nb), 0.1, 0.6);
      at.lerp(onA.lerp(onB, 0.5), 0.72 * sharp);
    } else {
      edge.subVectors(pb, pa);
      if (na.dot(nb) > 0.2) {
        at.addScaledVector(na, -edge.dot(na) / 8).addScaledVector(nb, edge.dot(nb) / 8);
      }
    }

    outPos.setXYZ(count + n, at.x, at.y, at.z);
    na.add(nb);
    if (na.lengthSq() > 1e-12) na.normalize();
    else na.set(0, 1, 0);
    outNorm.setXYZ(count + n, na.x, na.y, na.z);
  }

  const skinIndex = from.getAttribute("skinIndex");
  const skinWeight = from.getAttribute("skinWeight");
  if (skinIndex && skinWeight) {
    const bones = new Uint16Array((count + pairs.length) * 4);
    const weights = new Float32Array((count + pairs.length) * 4);
    const write = (i: number, all: Map<number, number>) => {
      const best = [...all].sort((x, y) => y[1] - x[1]).slice(0, 4);
      const sum = best.reduce((s, [, w]) => s + w, 0) || 1;
      for (let k = 0; k < best.length; k++) {
        bones[i * 4 + k] = best[k]![0];
        weights[i * 4 + k] = best[k]![1] / sum;
      }
    };
    const gather = (into: Map<number, number>, i: number) => {
      for (let k = 0; k < 4; k++) {
        const bone = skinIndex.getComponent(i, k);
        const w = skinWeight.getComponent(i, k);
        if (w > 0) into.set(bone, (into.get(bone) ?? 0) + w);
      }
      return into;
    };
    for (let i = 0; i < count; i++) write(i, gather(new Map(), i));
    for (let n = 0; n < pairs.length; n++) {
      const [a, b] = pairs[n]!;
      write(count + n, gather(gather(new Map(), a), b));
    }
    to.setAttribute("skinIndex", new THREE.BufferAttribute(bones, 4));
    to.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4));
  }

  const posMorphs = from.morphAttributes.position;
  if (posMorphs && posMorphs.length > 0) {
    const keepIdx: number[] = [];
    for (let i = 0; i < posMorphs.length; i++) {
      if (!isZeroMorphAttribute(posMorphs[i]!)) keepIdx.push(i);
    }
    if (keepIdx.length > 0) {
      for (const [name, shapes] of Object.entries(from.morphAttributes)) {
        if (shapes) {
          to.morphAttributes[name as "position"] = keepIdx.map((i) => grown(shapes[i]!));
        }
      }
    }
  } else {
    for (const [name, shapes] of Object.entries(from.morphAttributes)) {
      if (shapes && shapes.length > 0) {
        to.morphAttributes[name as "position"] = shapes.map(grown);
      }
    }
  }
  to.morphTargetsRelative = from.morphTargetsRelative;
  to.setIndex(faces);
  if (from.groups.length) {
    for (const g of groups) to.addGroup(g.start, g.count, g.materialIndex);
  }
  to.computeBoundingBox();
  to.computeBoundingSphere();
  return { geometry: to, step: { count, pairs } };
}

export function roundOffGeometry(
  target: THREE.SkinnedMesh | THREE.Object3D,
  opts: { materialMatch?: RegExp } = {},
): number {
  let count = 0;
  const superseded = new Set<THREE.BufferGeometry>();
  const applyMesh = (mesh: THREE.SkinnedMesh) => {
    if (opts.materialMatch && !hasMaterialMatch(mesh, opts.materialMatch)) return;
    const origGeo = mesh.geometry;
    const lazy = getLazyMorphRecord(origGeo);
    const sourceProvider = lazy ? getLazyMorphProvider(origGeo) : null;
    if (!lazy) leanFace(mesh, superseded);
    const baseGeo = mesh.geometry;
    const { geometry: subGeo, step } = subdivideSkinnedGeometry(baseGeo, "cubic");
    mesh.geometry = subGeo;
    if (lazy && sourceProvider) {
      registerLazyMorphProvider(
        subGeo,
        lazy.dictionary,
        createSubdividedMorphProvider(sourceProvider, step ? [step] : []),
      );
    }
    superseded.add(origGeo);
    if (baseGeo !== origGeo) superseded.add(baseGeo);
    count++;
  };
  if (target instanceof THREE.SkinnedMesh && target.children.length === 0) {
    applyMesh(target);
    disposeSupersededGeometries(target, superseded);
    return count;
  }
  target.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) applyMesh(o);
  });
  disposeSupersededGeometries(target, superseded);
  return count;
}

export interface SubdividePhongOptions {
  materialMatch?: RegExp;
  puff?: (u: number, v: number) => number;
}

export function subdividePhong(
  target: THREE.SkinnedMesh | THREE.Object3D,
  levels = 1,
  puffOrOpts?: ((u: number, v: number) => number) | SubdividePhongOptions,
): number {
  const opts: SubdividePhongOptions =
    typeof puffOrOpts === "function" ? { puff: puffOrOpts } : (puffOrOpts ?? {});
  const iters = Math.max(1, Math.round(levels));
  const match = opts.materialMatch ?? /_body$/;
  let count = 0;
  const superseded = new Set<THREE.BufferGeometry>();

  const applyMesh = (mesh: THREE.SkinnedMesh) => {
    if (target !== mesh && !hasMaterialMatch(mesh, match)) return;
    const origGeo = mesh.geometry;
    const lazy = getLazyMorphRecord(origGeo);
    const sourceProvider = lazy ? getLazyMorphProvider(origGeo) : null;
    if (!lazy) leanFace(mesh, superseded);
    const baseGeo = mesh.geometry;
    let g = baseGeo;
    const steps: SubdivideMorphStep[] = [];
    for (let i = 0; i < iters; i++) {
      const prev = g;
      const next = subdivideSkinnedGeometry(prev, "phong");
      if (i > 0) superseded.add(prev);
      g = next.geometry;
      if (next.step) steps.push(next.step);
    }
    if (opts.puff) {
      const hips = mesh.skeleton?.bones[0];
      let scale = 1;
      if (hips && mesh.skeleton.boneInverses[0]) {
        hips.updateWorldMatrix(true, false);
        scale = hips.matrixWorld
          .clone()
          .multiply(mesh.skeleton.boneInverses[0])
          .multiply(mesh.bindMatrix)
          .getMaxScaleOnAxis();
      }
      if (!Number.isFinite(scale) || scale <= 1e-6) scale = 1;
      const at = g.getAttribute("position");
      const nor = g.getAttribute("normal");
      const uv = g.getAttribute("uv");
      if (at && nor && uv) {
        for (let i = 0; i < at.count; i++) {
          const lift = opts.puff(uv.getX(i), uv.getY(i)) / scale;
          at.setXYZ(
            i,
            at.getX(i) + nor.getX(i) * lift,
            at.getY(i) + nor.getY(i) * lift,
            at.getZ(i) + nor.getZ(i) * lift,
          );
        }
        g.computeBoundingBox();
        g.computeBoundingSphere();
      }
    }
    mesh.geometry = g;
    if (lazy && sourceProvider) {
      registerLazyMorphProvider(
        g,
        lazy.dictionary,
        createSubdividedMorphProvider(sourceProvider, steps),
      );
    }
    superseded.add(origGeo);
    if (baseGeo !== origGeo) superseded.add(baseGeo);
    count++;
  };

  if (target instanceof THREE.SkinnedMesh && target.children.length === 0) {
    applyMesh(target);
    disposeSupersededGeometries(target, superseded);
    return count;
  }
  target.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh) applyMesh(o);
  });
  disposeSupersededGeometries(target, superseded);
  return count;
}

export interface FitCollarOptions {
  boneName?: string;
  bodyMatch?: RegExp;
  bandWidth?: number;
  thickness?: number;
  radialSegments?: number;
  color?: THREE.ColorRepresentation;
  createCanvas?: RecolorAtlasOptions["createCanvas"];
}

export interface FitTrackerOptions extends FitCollarOptions {
  withUnit?: boolean;
  lampColor?: THREE.ColorRepresentation;
}

let cachedCollarWebbing: THREE.DataTexture | null = null;

function getCollarWebbingTexture(): THREE.DataTexture {
  if (cachedCollarWebbing) return cachedCollarWebbing;
  const data = new Uint8Array(64 * 64 * 4);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const bx = x & 3;
      const by = y & 3;
      const isWeave = bx < 3 && by < 3;
      const tone = !isWeave ? 128 : ((x >> 2) + (y >> 2)) % 2 ? 92 : 180;
      const idx = (y * 64 + x) * 4;
      data[idx] = tone;
      data[idx + 1] = tone;
      data[idx + 2] = tone;
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, 64, 64, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  markPersistentTexture(tex);
  cachedCollarWebbing = tex;
  return tex;
}

function buildStrapCollar(
  target: THREE.Object3D,
  opts: FitCollarOptions,
): {
  group: THREE.Group;
  bone: THREE.Object3D;
  centre: THREE.Vector3;
  hull: Float32Array;
  ring: number;
  band: number;
  point: (i: number, out: number, z: number) => [number, number, number];
} {
  target.updateMatrixWorld(true);
  const boneNames = opts.boneName
    ? [opts.boneName]
    : ["mixamorigNeck", "Neck", "Cervical_01", "neck_01"];
  let bone: THREE.Object3D | undefined;
  for (const name of boneNames) {
    bone = target.getObjectByName(name);
    if (bone) break;
  }
  if (!bone) {
    throw new Error(`fitCollar: ${target.name || "actor"} has no neck bone`);
  }

  const headTarget =
    target.getObjectByName("mixamorigHead") ??
    target.getObjectByName("Head") ??
    target.getObjectByName("Cervical_02") ??
    bone.children[0];
  const centre = bone.getWorldPosition(new THREE.Vector3());
  if (headTarget) {
    centre.lerp(headTarget.getWorldPosition(new THREE.Vector3()), 0.35);
  }

  const bodyMatch = opts.bodyMatch ?? /Body|_body$|_head$|Basemesh|Human\.body/i;
  const ring = Math.max(16, Math.round(opts.radialSegments ?? 72));
  const band = opts.bandWidth ?? 0.052;
  const thick = opts.thickness ?? 0.009;
  const skins: THREE.Vector3[] = [];
  const v = new THREE.Vector3();

  target.traverse((o) => {
    if (!(o instanceof THREE.SkinnedMesh)) return;
    if (!hasMaterialMatch(o, bodyMatch)) return;
    o.skeleton.update();
    const p = o.geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) {
      o.getVertexPosition(i, v).applyMatrix4(o.matrixWorld);
      if (Math.abs(v.z - centre.z) < 0.085 && Math.abs(v.x - centre.x) < 0.42) {
        skins.push(v.clone());
      }
    }
  });

  const radius = new Float32Array(ring);
  for (const s of skins) {
    const a = Math.atan2(s.y - centre.y, s.x - centre.x);
    const i = Math.round((a / (2 * Math.PI)) * ring + ring) % ring;
    const r = Math.hypot(s.x - centre.x, s.y - centre.y);
    if (r < 0.4) radius[i] = Math.max(radius[i]!, r);
  }
  const hasSamples = radius.some((r) => r > 0);
  if (!hasSamples) radius.fill(0.065);

  const hull = new Float32Array(ring);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < ring; i++) {
      let sum = 0;
      let n = 0;
      for (let k = -4; k <= 4; k++) {
        const r = radius[(i + k + ring) % ring]!;
        if (!r) continue;
        const w = 5 - Math.abs(k);
        sum += r * w;
        n += w;
      }
      hull[i] = Math.max(sum / Math.max(n, 1), pass === 2 ? radius[i]! * 0.985 : 0);
    }
    radius.set(hull);
  }

  const pos: number[] = [];
  const index: number[] = [];
  const point = (i: number, out: number, z: number): [number, number, number] => {
    const a = (i / ring) * Math.PI * 2;
    const r = hull[i % ring]! + out;
    return [centre.x + Math.cos(a) * r, centre.y + Math.sin(a) * r, centre.z + z];
  };
  for (let i = 0; i <= ring; i++) {
    pos.push(
      ...point(i, 0.002, -band / 2),
      ...point(i, 0.002 + thick, -band / 2),
      ...point(i, 0.002 + thick, band / 2),
      ...point(i, 0.002, band / 2),
    );
    if (i === ring) break;
    const a = i * 4;
    for (const [p, q] of [
      [0, 1],
      [1, 2],
      [2, 3],
    ] as const) {
      index.push(a + p, a + q, a + 4 + p, a + q, a + 4 + q, a + 4 + p);
    }
  }

  const strap = new THREE.BufferGeometry();
  strap.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  strap.setIndex(index);
  strap.computeVertexNormals();
  const normal = strap.getAttribute("normal");
  for (let k = 0; k < 4; k++) {
    const n = new THREE.Vector3()
      .fromBufferAttribute(normal, k)
      .add(new THREE.Vector3().fromBufferAttribute(normal, ring * 4 + k))
      .normalize();
    for (const i of [k, ring * 4 + k]) normal.setXYZ(i, n.x, n.y, n.z);
  }
  const strapGeometry = strap.toNonIndexed();
  strap.dispose();

  const sp = strapGeometry.getAttribute("position");
  const uv = new Float32Array(sp.count * 2);
  for (let i = 0; i < sp.count; i++) {
    uv[i * 2] = Math.atan2(sp.getY(i) - centre.y, sp.getX(i) - centre.x) * 9;
    uv[i * 2 + 1] = sp.getZ(i) * 34;
  }
  strapGeometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));

  const weave = getCollarWebbingTexture();

  const webbing = new THREE.MeshStandardMaterial({
    name: "Collar strap",
    color: opts.color ?? "#2a2b22",
    roughness: 0.78,
    bumpMap: weave,
    bumpScale: weave ? 1.4 : 0,
    side: THREE.DoubleSide,
  });
  const steel = new THREE.MeshStandardMaterial({
    name: "Collar steel",
    color: "#b9bbb8",
    roughness: 0.28,
    metalness: 1,
  });

  const group = new THREE.Group();
  group.name = "Collar";
  group.add(new THREE.Mesh(strapGeometry, webbing));

  for (const side of [0.04, 0.46]) {
    const i = Math.round(side * ring);
    const [x, y, z] = point(i, 0.004 + thick, 0);
    const buckle = new THREE.Group();
    const wide = band + 0.018;
    for (const [w, h, ox, oy] of [
      [0.0055, 0.046, 0, wide / 2],
      [0.0055, 0.046, 0, -wide / 2],
      [wide, 0.0055, 0.0215, 0],
      [wide, 0.0055, -0.0215, 0],
      [wide, 0.004, 0, 0],
    ] as const) {
      const bar = new THREE.Mesh(
        new RoundedBoxGeometry(h > w ? h : w, 0.0055, h > w ? w : h, 2, 0.0015),
        steel,
      );
      bar.position.set(h > w ? 0 : ox, 0, h > w ? oy : 0);
      buckle.add(bar);
    }
    const a = (i / ring) * Math.PI * 2;
    buckle.position.set(x, y, z);
    buckle.rotation.z = a - Math.PI / 2;
    group.add(buckle);
  }

  return { group, bone, centre, hull, ring, band, point };
}

export function fitCollar(target: THREE.Object3D, opts: FitCollarOptions = {}): THREE.Group {
  const { group, bone } = buildStrapCollar(target, opts);
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
  });
  bone.updateWorldMatrix(true, false);
  group.applyMatrix4(bone.matrixWorld.clone().invert());
  bone.add(group);
  return group;
}

export function fitTracker(target: THREE.Object3D, opts: FitTrackerOptions = {}): THREE.Group {
  const { group, bone, centre, hull, ring } = buildStrapCollar(target, opts);
  group.name = "Tracker";

  if (opts.withUnit ?? true) {
    const rubber = new THREE.MeshStandardMaterial({
      name: "Tracker case",
      color: "#17191a",
      roughness: 0.42,
    });
    const plate = new THREE.MeshStandardMaterial({
      name: "Tracker plate",
      color: "#23251f",
      roughness: 0.6,
    });
    const steel = new THREE.MeshStandardMaterial({
      name: "Tracker steel",
      color: "#b9bbb8",
      roughness: 0.28,
      metalness: 1,
    });
    const topY =
      centre.y +
      Math.max(
        hull[Math.round(ring * 0.25)]!,
        hull[Math.round(ring * 0.22)]!,
        hull[Math.round(ring * 0.28)]!,
      );
    const unit = new THREE.Group();
    unit.position.set(centre.x, topY + 0.004, centre.z);
    const addPart = (
      g: THREE.BufferGeometry,
      m: THREE.Material,
      x: number,
      y: number,
      z: number,
      rx = 0,
      rz = 0,
    ) => {
      const o = new THREE.Mesh(g, m);
      o.position.set(x, y, z);
      o.rotation.set(rx, 0, rz);
      unit.add(o);
      return o;
    };
    addPart(new RoundedBoxGeometry(0.19, 0.016, 0.15, 3, 0.007), plate, 0, 0.008, 0);
    addPart(new RoundedBoxGeometry(0.112, 0.05, 0.135, 5, 0.018), rubber, 0, 0.04, 0);
    addPart(new RoundedBoxGeometry(0.086, 0.012, 0.105, 4, 0.006), rubber, 0, 0.068, 0);
    for (const x of [-0.079, 0.079]) {
      for (const z of [-0.054, 0.054]) {
        addPart(new THREE.CylinderGeometry(0.0065, 0.0065, 0.006, 6), steel, x, 0.019, z);
      }
    }
    addPart(new THREE.CylinderGeometry(0.007, 0.0095, 0.03, 12), rubber, 0, 0.078, -0.045, -0.5);
    const whip = addPart(
      new THREE.CylinderGeometry(0.0016, 0.0026, 0.24, 8),
      rubber,
      0,
      0.19,
      -0.107,
      -0.5,
    );
    whip.name = "Tracker antenna";
    addPart(new THREE.SphereGeometry(0.0042, 10, 8), rubber, 0, 0.297, -0.166);
    const lamp = addPart(
      new THREE.SphereGeometry(0.0038, 10, 8),
      new THREE.MeshStandardMaterial({
        name: "Tracker lamp",
        color: "#300",
        emissive: opts.lampColor ?? "#ff2a12",
        emissiveIntensity: 2.2,
      }),
      0.03,
      0.075,
      0.03,
    );
    lamp.name = "Tracker lamp";
    group.add(unit);
  }

  group.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
  });
  bone.updateWorldMatrix(true, false);
  group.applyMatrix4(bone.matrixWorld.clone().invert());
  bone.add(group);
  return group;
}

export interface SkinnedWoundOptions {
  from: THREE.Vector3;
  way: THREE.Vector3;
  radius: number;
  emissive?: THREE.ColorRepresentation;
  color?: THREE.ColorRepresentation;
  offset?: number;
  materialMatch?: RegExp;
}

export interface SkinnedWoundHandle {
  readonly mesh: THREE.SkinnedMesh;
  readonly mark: THREE.SkinnedMesh;
  show(size: number): void;
  dispose(): void;
}

export function createSkinnedWound(
  person: THREE.Object3D,
  opts: SkinnedWoundOptions,
): SkinnedWoundHandle {
  person.updateMatrixWorld(true);
  const skins = collectSkinnedMeshes(person).filter(
    (m) => !opts.materialMatch || hasMaterialMatch(m, opts.materialMatch),
  );
  for (const s of skins) s.skeleton.update();

  const originWorld = person.localToWorld(opts.from.clone());
  const dirWorld = opts.way.clone().transformDirection(person.matrixWorld).normalize();
  const ray = new THREE.Raycaster(originWorld, dirWorld, 0, 5);
  const hit = ray.intersectObjects(skins, false)[0];
  if (!hit?.face || !(hit.object instanceof THREE.SkinnedMesh)) {
    throw new Error(`${person.name || "person"}: no skinned mesh where the wound should be`);
  }

  const host = hit.object;
  const face = hit.face;
  const hostGeo = host.geometry;
  const vA = host.getVertexPosition(face.a, new THREE.Vector3()).applyMatrix4(host.matrixWorld);
  const vB = host.getVertexPosition(face.b, new THREE.Vector3()).applyMatrix4(host.matrixWorld);
  const vC = host.getVertexPosition(face.c, new THREE.Vector3()).applyMatrix4(host.matrixWorld);
  const bary = new THREE.Vector3();
  THREE.Triangle.getBarycoord(hit.point, vA, vB, vC, bary);

  const siAttr = hostGeo.getAttribute("skinIndex");
  const swAttr = hostGeo.getAttribute("skinWeight");
  const weightMap = new Map<number, number>();
  if (siAttr && swAttr) {
    const verts = [
      [face.a, bary.x],
      [face.b, bary.y],
      [face.c, bary.z],
    ] as const;
    for (const [vid, bv] of verts) {
      if (bv <= 0) continue;
      for (let k = 0; k < 4; k++) {
        const boneIdx = siAttr.getComponent(vid, k);
        const w = swAttr.getComponent(vid, k) * bv;
        if (w > 0) weightMap.set(boneIdx, (weightMap.get(boneIdx) ?? 0) + w);
      }
    }
  }
  const top = [...weightMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  const wSum = top.reduce((s, [, w]) => s + w, 0) || 1;
  const topBones = [0, 0, 0, 0];
  const topWeights = [0, 0, 0, 0];
  if (top.length > 0) {
    for (let k = 0; k < top.length; k++) {
      topBones[k] = top[k]![0];
      topWeights[k] = top[k]![1] / wSum;
    }
  } else {
    topWeights[0] = 1;
  }

  const skinSum = new THREE.Matrix4();
  skinSum.elements.fill(0);
  const partMat = new THREE.Matrix4();
  for (let k = 0; k < 4; k++) {
    const w = topWeights[k]!;
    if (w <= 0) continue;
    const b = topBones[k]!;
    partMat.multiplyMatrices(host.skeleton.bones[b]!.matrixWorld, host.skeleton.boneInverses[b]!);
    for (let e = 0; e < 16; e++) skinSum.elements[e]! += partMat.elements[e]! * w;
  }
  const bindSkin = new THREE.Matrix4()
    .copy(host.bindMatrixInverse)
    .multiply(skinSum)
    .multiply(host.bindMatrix);
  const unskin =
    Math.abs(bindSkin.determinant()) > 1e-12 ? bindSkin.invert() : new THREE.Matrix4();
  const toHostLocal = new THREE.Matrix4()
    .multiplyMatrices(unskin, host.matrixWorld.clone().invert());

  const worldNormal = dirWorld.clone().negate();
  const ref = Math.abs(worldNormal.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const tangentWorld = new THREE.Vector3().crossVectors(ref, worldNormal).normalize();
  const bitangentWorld = new THREE.Vector3().crossVectors(worldNormal, tangentWorld).normalize();

  const offset = opts.offset ?? 0.008;
  const centerWorld = hit.point.clone().addScaledVector(worldNormal, offset);
  const centerLocal = centerWorld.clone().applyMatrix4(toHostLocal);
  const tipXLocal = centerWorld.clone().add(tangentWorld).applyMatrix4(toHostLocal).sub(centerLocal);
  const tipYLocal = centerWorld.clone().add(bitangentWorld).applyMatrix4(toHostLocal).sub(centerLocal);
  const normalLocal = centerWorld
    .clone()
    .add(worldNormal)
    .applyMatrix4(toHostLocal)
    .sub(centerLocal)
    .normalize();

  const segs = 40;
  const vertCount = segs + 2;
  const unitOffsets = new Float32Array(vertCount * 3);
  const posArr = new Float32Array(vertCount * 3);
  const normArr = new Float32Array(vertCount * 3);
  const uvArr = new Float32Array(vertCount * 2);
  const siArr = new Uint16Array(vertCount * 4);
  const swArr = new Float32Array(vertCount * 4);
  const indices: number[] = [];

  uvArr[0] = 0.5;
  uvArr[1] = 0.5;
  for (let i = 0; i < vertCount; i++) {
    normArr[i * 3] = normalLocal.x;
    normArr[i * 3 + 1] = normalLocal.y;
    normArr[i * 3 + 2] = normalLocal.z;
    for (let k = 0; k < 4; k++) {
      siArr[i * 4 + k] = topBones[k]!;
      swArr[i * 4 + k] = topWeights[k]!;
    }
  }

  const pt = new THREE.Vector3();
  for (let i = 1; i < vertCount; i++) {
    const a = ((i - 1) / segs) * Math.PI * 2;
    const r =
      1 +
      0.05 * Math.sin(a * 3 + 1) +
      0.07 * Math.sin(a * 7 + 2.2) +
      0.04 * Math.sin(a * 13);
    const ux = r * Math.cos(a);
    const uy = r * Math.sin(a);
    pt.copy(tipXLocal).multiplyScalar(ux).addScaledVector(tipYLocal, uy);
    pt.toArray(unitOffsets, i * 3);
    uvArr[i * 2] = 0.5 + 0.5 * Math.cos(a);
    uvArr[i * 2 + 1] = 0.5 + 0.5 * Math.sin(a);
    if (i < vertCount - 1) indices.push(0, i, i + 1);
  }

  const woundGeo = new THREE.BufferGeometry();
  woundGeo.setAttribute("position", new THREE.BufferAttribute(posArr, 3));
  woundGeo.setAttribute("normal", new THREE.BufferAttribute(normArr, 3));
  woundGeo.setAttribute("uv", new THREE.BufferAttribute(uvArr, 2));
  woundGeo.setAttribute("skinIndex", new THREE.BufferAttribute(siArr, 4));
  woundGeo.setAttribute("skinWeight", new THREE.BufferAttribute(swArr, 4));
  woundGeo.setIndex(indices);

  const writeSize = (scale: number) => {
    const r = opts.radius * scale;
    const attr = woundGeo.getAttribute("position") as THREE.BufferAttribute;
    for (let i = 0; i < vertCount; i++) {
      attr.setXYZ(
        i,
        centerLocal.x + unitOffsets[i * 3]! * r,
        centerLocal.y + unitOffsets[i * 3 + 1]! * r,
        centerLocal.z + unitOffsets[i * 3 + 2]! * r,
      );
    }
    attr.needsUpdate = true;
    woundGeo.computeBoundingBox();
    woundGeo.computeBoundingSphere();
  };
  writeSize(1);

  const material = new THREE.MeshStandardMaterial({
    name: "Wet blood",
    color: opts.color ?? "#7a0505",
    emissive: opts.emissive ?? "#2c0101",
    roughness: 0.72,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
    side: THREE.DoubleSide,
  });

  const mark = new THREE.SkinnedMesh(woundGeo, material);
  mark.name = `Wound on ${person.name || "person"}`;
  mark.frustumCulled = false;
  mark.position.copy(host.position);
  mark.quaternion.copy(host.quaternion);
  mark.scale.copy(host.scale);
  (host.parent ?? person).add(mark);
  mark.bind(host.skeleton, host.bindMatrix);
  mark.updateMatrixWorld(true);

  return {
    mesh: mark,
    mark,
    show(size: number) {
      mark.visible = size > 0.01;
      if (mark.visible) writeSize(size);
    },
    dispose() {
      mark.removeFromParent();
      woundGeo.dispose();
      material.dispose();
    },
  };
}