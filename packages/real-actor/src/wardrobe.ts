import * as THREE from "three";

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
    if (!knitMaterial.name) knitMaterial.name = "balaclava";
    if (opts.color !== undefined) knitMaterial.color.set(opts.color);
    if (opts.roughness !== undefined) knitMaterial.roughness = opts.roughness;
  }

  knitMaterial.customProgramCacheKey = () => "real-actor-balaclava-slit";
  knitMaterial.onBeforeCompile = (shader) => {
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
  };
  return knitMaterial;
}

export function createBalaclava(
  person: THREE.Object3D,
  opts: BalaclavaOptions = {},
): THREE.SkinnedMesh {
  const meshes = collectSkinnedMeshes(person);
  const human =
    meshes.find((m) => hasMaterialMatch(m, /^Human\.body$/)) ??
    meshes.find((m) => m.userData.MhObjectType === "Basemesh");
  const body = human ?? meshes.find((m) => hasMaterialMatch(m, /_head$/));
  if (!body) {
    throw new Error(
      `balaclava: ${person.name || "person"} has neither a MakeHuman body nor a Rocketbox head`,
    );
  }

  person.updateMatrixWorld(true);
  body.skeleton.update();
  const personInv = person.matrixWorld.clone().invert();
  const eyes = measureEyeBounds(person, personInv, human, meshes);

  const eyeMid = eyes.getCenter(new THREE.Vector3());
  eyeMid.y -= 0.002;
  const eyeSize = eyes.getSize(new THREE.Vector3());
  const [padX, padY] = opts.slitPadding ?? [0.01, 0.01];
  const slitRadius = new THREE.Vector2(eyeSize.x / 2 + padX, eyeSize.y / 2 + padY);
  const slitFront = eyes.min.z - 0.03 - eyeMid.z;

  const geometry = body.geometry;
  const pos = geometry.getAttribute("position");
  const joints = geometry.getAttribute("skinIndex");
  const weights = geometry.getAttribute("skinWeight");
  const bones = body.skeleton.bones;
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
  const keptIndices: number[] = [];
  for (let t = 0; t + 2 < triIndices.length; t += 3) {
    const a = triIndices[t]!;
    const b = triIndices[t + 1]!;
    const c = triIndices[t + 2]!;
    if (isHeadVertex(a) && isHeadVertex(b) && isHeadVertex(c)) {
      keptIndices.push(a, b, c);
    }
  }
  if (!keptIndices.length) {
    throw new Error(`balaclava: ${person.name || "person"} has no head vertices weighted to Neck/Head`);
  }

  const usedVertices = [...new Set(keptIndices)];
  const remap = new Map(usedVertices.map((vertexIdx, i) => [vertexIdx, i]));
  const knitGeometry = new THREE.BufferGeometry();

  for (const attrName of ATTRIBUTE_NAMES) {
    const src = geometry.getAttribute(attrName);
    if (!src) continue;
    const forceFloat = attrName === "position" || attrName === "normal";
    const Ctor = forceFloat ? Float32Array : (src.array.constructor as TypedArrayConstructor);
    const data = new Ctor(usedVertices.length * src.itemSize);
    const copy = new THREE.BufferAttribute(data, src.itemSize, forceFloat ? false : src.normalized);
    for (let i = 0; i < usedVertices.length; i++) {
      const srcIdx = usedVertices[i]!;
      for (let k = 0; k < src.itemSize; k++) {
        copy.setComponent(i, k, src.getComponent(srcIdx, k));
      }
    }
    knitGeometry.setAttribute(attrName, copy);
  }
  knitGeometry.setIndex(keptIndices.map((vertexIdx) => remap.get(vertexIdx)!));
  if (!knitGeometry.getAttribute("normal")) {
    knitGeometry.computeVertexNormals();
  }

  const rest = new Float32Array(usedVertices.length * 3);
  const restPoint = new THREE.Vector3();
  for (let i = 0; i < usedVertices.length; i++) {
    const srcIdx = usedVertices[i]!;
    body
      .getVertexPosition(srcIdx, restPoint)
      .applyMatrix4(body.matrixWorld)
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
    const srcIdx = usedVertices[i]!;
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
    body.applyBoneTransform(srcIdx, baseWorld).applyMatrix4(body.matrixWorld);
    tipWorld.copy(localPos).add(localDir);
    body.applyBoneTransform(srcIdx, tipWorld).applyMatrix4(body.matrixWorld);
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

  const parent = oldHeads[0]!.parent ?? body;
  for (const oldMesh of oldHeads) {
    oldMesh.removeFromParent();
  }

  const bodyBones = new Map<string, THREE.Bone>();
  body.traverse((obj) => {
    if (obj instanceof THREE.Bone) bodyBones.set(obj.name, obj);
  });

  const donorHeads = collectSkinnedMeshes(donor).filter((m) => hasMaterialMatch(m, headPattern));
  const added: THREE.SkinnedMesh[] = [];
  for (const donorMesh of donorHeads) {
    const cloned = donorMesh.clone();
    const mappedBones = donorMesh.skeleton.bones.map((bone) => {
      const targetBone = bodyBones.get(bone.name);
      if (!targetBone) {
        throw new Error(`swapHead: ${body.name || "body"} has no bone ${bone.name}`);
      }
      return targetBone;
    });
    const boneInverses = donorMesh.skeleton.boneInverses.map((inv) => inv.clone());
    cloned.bind(new THREE.Skeleton(mappedBones, boneInverses), donorMesh.bindMatrix.clone());
    parent.add(cloned);
    added.push(cloned);
  }
  return added;
}

function defaultCreateCanvas(width: number, height: number): AtlasCanvasLike | null {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas as unknown as AtlasCanvasLike;
  }
  if (typeof OffscreenCanvas !== "undefined") {
    return new OffscreenCanvas(width, height) as unknown as AtlasCanvasLike;
  }
  return null;
}

export function recolorAtlas(
  root: THREE.Object3D,
  materialMatch: RegExp,
  paint: AtlasTexelPaint,
  opts: RecolorAtlasOptions = {},
): number {
  const createCanvas = opts.createCanvas ?? defaultCreateCanvas;
  const clonedMaterials = new Map<THREE.Material, THREE.Material>();

  const recolorMaterial = (material: THREE.Material): THREE.Material => {
    const cached = clonedMaterials.get(material);
    if (cached) return cached;

    const std = material as THREE.MeshStandardMaterial;
    if (!materialMatch.test(std.name) || !std.map || !std.map.image) {
      return material;
    }

    const image = std.map.image as CanvasImageSource & { width?: number; height?: number };
    const width = image.width ?? 0;
    const height = image.height ?? 0;
    if (width <= 0 || height <= 0) return material;

    const canvas = createCanvas(width, height);
    if (!canvas) return material;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return material;

    ctx.drawImage(image, 0, 0);
    const imageData = ctx.getImageData(0, 0, width, height);
    const pixels = imageData.data;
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

    const nextMap = std.map.clone();
    nextMap.source = new THREE.Source(canvas as unknown as HTMLCanvasElement);
    nextMap.needsUpdate = true;

    const nextMaterial = std.clone();
    nextMaterial.map = nextMap;
    clonedMaterials.set(material, nextMaterial);
    return nextMaterial;
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.material = Array.isArray(obj.material)
      ? obj.material.map(recolorMaterial)
      : recolorMaterial(obj.material);
  });

  return clonedMaterials.size;
}

export function dyeMaterials(
  root: THREE.Object3D,
  materialMatch: RegExp,
  color: THREE.ColorRepresentation,
  opts: DyeMaterialsOptions = {},
): number {
  const clonedMaterials = new Map<THREE.Material, THREE.Material>();

  const dyeOne = (material: THREE.Material): THREE.Material => {
    const cached = clonedMaterials.get(material);
    if (cached) return cached;
    if (!materialMatch.test(material.name)) return material;

    const cloned = material.clone() as THREE.MeshStandardMaterial;
    cloned.color.set(color);
    if (!opts.keepMap && "map" in cloned) {
      cloned.map = null;
    }
    clonedMaterials.set(material, cloned);
    return cloned;
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.material = Array.isArray(obj.material) ? obj.material.map(dyeOne) : dyeOne(obj.material);
  });

  return clonedMaterials.size;
}
