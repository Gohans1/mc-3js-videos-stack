import * as THREE from "three";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { GroundedSkybox } from "three/addons/objects/GroundedSkybox.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";

import {
  type Equirect,
  halfFloats,
  type HdriSun,
  keyEdit,
  splitSun,
  unclippedHdr,
} from "./hdri-sun";
import { mulberry32 } from "./random";

export { type Equirect, type HdriSun, hdriSun, splitSun } from "./hdri-sun";

const gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
export const setModelTextureLoader = (loader: KTX2Loader) => void gltf.setKTX2Loader(loader);
const ANISOTROPY = 8;
const RETRY_DELAYS_MS = [150, 400] as const;
const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "EAI_AGAIN",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ConnectionRefused",
  "FailedToOpenSocket",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);
const TRANSIENT_MSG =
  /\b(?:failed to fetch|fetch failed|network\s*error|load failed|unable to connect|connection reset|connection refused|socket hang up|socket closed|econnreset|econnrefused|etimedout|epipe|broken pipe|timed out|timeout)\b/i;

function httpStatusOf(err: unknown): number | null {
  if (!err || typeof err !== "object") return null;
  const rec = err as { status?: unknown; response?: { status?: unknown }; message?: unknown };
  if (typeof rec.response?.status === "number") return rec.response.status;
  if (typeof rec.status === "number") return rec.status;
  if (typeof rec.message === "string") {
    const m = /\bresponded with (\d{3})\b/.exec(rec.message);
    if (m) return Number(m[1]);
  }
  return null;
}

function isTransientLoadError(err: unknown, retryDomError = false): boolean {
  if (retryDomError && typeof Event !== "undefined" && err instanceof Event && err.type === "error")
    return true;
  const status = httpStatusOf(err);
  if (status !== null) return status >= 500 && status <= 599;
  if (
    !err ||
    typeof err !== "object" ||
    err instanceof SyntaxError ||
    err instanceof RangeError ||
    err instanceof ReferenceError
  )
    return false;
  const rec = err as { code?: unknown; cause?: unknown; message?: unknown; name?: unknown };
  if (rec.name === "AbortError") return false;
  if (typeof rec.code === "string" && TRANSIENT_CODES.has(rec.code)) return true;
  if (typeof rec.message === "string" && TRANSIENT_MSG.test(rec.message)) return true;
  return rec.cause !== undefined && rec.cause !== err && isTransientLoadError(rec.cause);
}

async function retryLoad<T>(
  load: () => Promise<T>,
  opts: { retryDomError?: boolean } = {},
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await load();
    } catch (err) {
      lastError = err;
      if (attempt === RETRY_DELAYS_MS.length || !isTransientLoadError(err, opts.retryDomError))
        throw err;
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
    }
  }
  throw lastError;
}

const models = new Map<string, Promise<THREE.Object3D>>();

const isLowerLod = (o: THREE.Object3D) =>
  typeof o.userData.lod?.index === "number" && o.userData.lod.index > 0;

const hasPrimaryMesh = (o: THREE.Object3D): boolean => {
  if (isLowerLod(o)) return false;
  return o instanceof THREE.Mesh || o.children.some(hasPrimaryMesh);
};

export interface SanitizeMaterialsOptions {
  stripFlatEmissive?: boolean;
  maxEmissiveIntensity?: number;
  minDielectricRoughness?: number;
  maxAlbedo?: number;
  convertUnlit?: boolean;
}

export const DEFAULT_REAL_SANITIZE: Readonly<Required<SanitizeMaterialsOptions>> = Object.freeze({
  stripFlatEmissive: true,
  maxEmissiveIntensity: 2.0,
  minDielectricRoughness: 0.15,
  maxAlbedo: 0.85,
  convertUnlit: true,
});

export interface MaterialSanitizeReport {
  strippedEmissive: number;
  clampedEmissiveIntensity: number;
  clampedRoughness: number;
  clampedAlbedo: number;
  convertedUnlit: number;
}

const srgbByteToLinear = (v: number) =>
  v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;

export function sanitizeMaterials(
  root: THREE.Object3D,
  opts: SanitizeMaterialsOptions = {},
): MaterialSanitizeReport {
  const stripFlatEmissive = opts.stripFlatEmissive ?? true;
  const maxEmissiveIntensity = opts.maxEmissiveIntensity ?? 2.0;
  const minDielectricRoughness = opts.minDielectricRoughness ?? 0.15;
  const maxAlbedoLinear =
    opts.maxAlbedo !== undefined && Number.isFinite(opts.maxAlbedo)
      ? srgbByteToLinear(Math.min(1, Math.max(0, opts.maxAlbedo)))
      : undefined;
  const convertUnlit = opts.convertUnlit ?? false;
  const report: MaterialSanitizeReport = {
    strippedEmissive: 0,
    clampedEmissiveIntensity: 0,
    clampedRoughness: 0,
    clampedAlbedo: 0,
    convertedUnlit: 0,
  };
  const seen = new Map<THREE.Material, THREE.Material>();

  const sanitizeOne = (mat: THREE.Material): THREE.Material => {
    const prev = seen.get(mat);
    if (prev) return prev;
    if (convertUnlit && mat instanceof THREE.MeshBasicMaterial && !mat.transparent) {
      const std = new THREE.MeshStandardMaterial({
        name: mat.name,
        color: mat.color.clone(),
        map: mat.map,
        alphaMap: mat.alphaMap,
        side: mat.side,
        roughness: Math.max(0.7, minDielectricRoughness),
        metalness: 0,
      });
      if (maxAlbedoLinear !== undefined && !std.map) {
        const peak = Math.max(std.color.r, std.color.g, std.color.b);
        if (peak > maxAlbedoLinear) {
          std.color.multiplyScalar(maxAlbedoLinear / peak);
          report.clampedAlbedo++;
        }
      }
      seen.set(mat, std);
      seen.set(std, std);
      mat.dispose();
      report.convertedUnlit++;
      return std;
    }
    seen.set(mat, mat);
    if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;

    const hasEmissiveColor = mat.emissive.r > 1e-4 || mat.emissive.g > 1e-4 || mat.emissive.b > 1e-4;
    if (stripFlatEmissive && hasEmissiveColor && !mat.emissiveMap) {
      mat.emissive.setRGB(0, 0, 0);
      mat.emissiveIntensity = 0;
      report.strippedEmissive++;
    } else if (
      hasEmissiveColor &&
      Number.isFinite(maxEmissiveIntensity) &&
      mat.emissiveIntensity > maxEmissiveIntensity
    ) {
      mat.emissiveIntensity = Math.max(0, maxEmissiveIntensity);
      report.clampedEmissiveIntensity++;
    }

    if (!mat.roughnessMap && mat.metalness < 0.5 && mat.roughness < minDielectricRoughness) {
      mat.roughness = minDielectricRoughness;
      report.clampedRoughness++;
    }

    if (maxAlbedoLinear !== undefined && !mat.map) {
      const peak = Math.max(mat.color.r, mat.color.g, mat.color.b);
      if (peak > maxAlbedoLinear) {
        mat.color.multiplyScalar(maxAlbedoLinear / peak);
        report.clampedAlbedo++;
      }
    }
    return mat;
  };

  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if (Array.isArray(o.material)) {
      o.material = o.material.map(sanitizeOne);
    } else if (o.material) {
      o.material = sanitizeOne(o.material);
    }
  });
  return report;
}

export interface LoadModelOptions {
  name?: string;
  sanitize?: boolean | SanitizeMaterialsOptions;
}

export async function loadModel(
  url: string,
  nameOrOpts: string | LoadModelOptions = url.split("/").pop()!,
  extraOpts?: LoadModelOptions,
) {
  const opts: LoadModelOptions =
    typeof nameOrOpts === "string" ? { name: nameOrOpts, ...extraOpts } : nameOrOpts;
  const name = opts.name ?? url.split("/").pop()!;
  if (!models.has(url)) {
    const pending = retryLoad(() => gltf.loadAsync(url))
      .then(({ scene, animations }) => {
        scene.animations = animations;
        const lowerLods: THREE.Object3D[] = [];
        const keepPrimaryOnly = scene.children.some(hasPrimaryMesh);
        scene.traverse((o) => {
          if (keepPrimaryOnly && isLowerLod(o)) lowerLods.push(o);
          if (!(o instanceof THREE.Mesh)) return;
          if (o instanceof THREE.SkinnedMesh) o.frustumCulled = false;
          o.castShadow = o.receiveShadow = true;
          for (const m of [o.material].flat())
            for (const v of Object.values(m))
              if (v instanceof THREE.Texture) v.anisotropy = ANISOTROPY;
        });
        for (const lod of lowerLods) lod.removeFromParent();
        return scene;
      })
      .catch((e) => {
        if (models.get(url) === pending) models.delete(url);
        throw e;
      });
    models.set(url, pending);
  }
  const root = clone(await models.get(url)!);
  root.name = name;
  if (opts.sanitize) {
    const cloned = new Map<THREE.Material, THREE.Material>();
    const cloneOne = (m: THREE.Material): THREE.Material => {
      const prev = cloned.get(m);
      if (prev) return prev;
      const copy = m.clone();
      cloned.set(m, copy);
      return copy;
    };
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (Array.isArray(o.material)) o.material = o.material.map(cloneOne);
      else if (o.material) o.material = cloneOne(o.material);
    });
    sanitizeMaterials(root, opts.sanitize === true ? {} : opts.sanitize);
  }
  return root;
}

export interface PickPartOptions {
  centerXZ?: boolean;
}

const hasMesh = (o: THREE.Object3D): boolean => o instanceof THREE.Mesh || o.children.some(hasMesh);

function meshPartNames(model: THREE.Object3D): string[] {
  const available: string[] = [];
  const seen = new Set<string>();
  model.traverse((o) => {
    if (o === model || !o.name || o instanceof THREE.Bone || seen.has(o.name)) return;
    if (hasMesh(o)) {
      seen.add(o.name);
      available.push(o.name);
    }
  });
  return available;
}

export function pickPart(
  model: THREE.Object3D,
  name: string,
  options: PickPartOptions = {},
): THREE.Group {
  const part = model.getObjectByName(name);
  if (!part) {
    const available = meshPartNames(model);
    throw new Error(
      available.length
        ? `${model.name || "model"} has no part "${name}"; available parts: ${available.join(", ")}`
        : `${model.name || "model"} has no part "${name}" (no named mesh parts found)`,
    );
  }
  if (!hasMesh(part)) {
    const available = meshPartNames(model);
    throw new Error(
      available.length
        ? `${model.name || "model"} part "${name}" has no mesh geometry; available parts: ${available.join(", ")}`
        : `${model.name || "model"} part "${name}" has no mesh geometry (no named mesh parts found)`,
    );
  }
  const descendants = new Set<THREE.Object3D>();
  part.traverse((o) => descendants.add(o));
  let externalSkinned = false;
  part.traverse((o) => {
    if (externalSkinned || !(o instanceof THREE.SkinnedMesh)) return;
    const bones = o.skeleton?.bones ?? [];
    if (bones.some((bone) => !bone || !descendants.has(bone))) externalSkinned = true;
  });
  if (externalSkinned) {
    throw new Error(
      `${model.name || "model"} part "${name}" is skinned to bones outside "${name}" (sibling rig); use the whole loadModel(...) instead, or clone the full model and hide sibling meshes`,
    );
  }
  const { centerXZ = true } = options;
  model.updateMatrixWorld(true);
  const copy = clone(part);
  const rel = model.matrixWorld.clone().invert().multiply(part.matrixWorld);
  rel.decompose(copy.position, copy.quaternion, copy.scale);
  copy.updateMatrix();
  const wrapper = new THREE.Group();
  wrapper.name = part.name;
  wrapper.add(copy);
  const clips = model.animations?.length ? model.animations : part.animations;
  if (clips?.length) wrapper.animations = [...clips];
  if (centerXZ) {
    wrapper.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(wrapper, true);
    if (!box.isEmpty()) {
      const center = box.getCenter(new THREE.Vector3());
      copy.position.x -= center.x;
      copy.position.z -= center.z;
    }
  }
  return wrapper;
}

export function standModel(model: THREE.Object3D, heightMetres: number) {
  if (!Number.isFinite(heightMetres) || heightMetres <= 0)
    throw new Error(
      `${model.name || "model"} target height must be a positive finite number, got ${heightMetres}`,
    );
  model.updateMatrixWorld(true);
  const measured = new THREE.Box3().setFromObject(model, true);
  if (measured.isEmpty()) throw new Error(`${model.name || "model"} has no geometry to measure`);
  const measuredHeight = measured.getSize(new THREE.Vector3()).y;
  if (!(measuredHeight > 1e-6))
    throw new Error(
      `${model.name || "model"} is flat (height ${measuredHeight} m) and cannot be scaled to ${heightMetres} m`,
    );
  const footprint = new THREE.Group();
  footprint.name = model.name;
  footprint.animations = [...model.animations];
  const hadParent = Boolean(model.parent);
  if (hadParent) {
    footprint.attach(model);
    footprint.updateMatrixWorld(true);
  } else {
    footprint.add(model);
  }
  const box = hadParent ? new THREE.Box3().setFromObject(footprint, true) : measured;
  const height = box.getSize(new THREE.Vector3()).y;
  const scale = heightMetres / height;
  const centre = box.getCenter(new THREE.Vector3());
  model.scale.multiplyScalar(scale);
  model.position.sub(new THREE.Vector3(centre.x, box.min.y, centre.z)).multiplyScalar(scale);
  return footprint;
}

export interface ScatterOptions {
  count: number;
  radius: number;
  at?: [number, number];
  seed?: number;
  scale?: [number, number];
  groundAt?: (x: number, z: number) => number;
  variants?: boolean;
}

export function scatterModel(model: THREE.Object3D, options: ScatterOptions) {
  const {
    count,
    radius,
    at = [0, 0],
    seed = 1,
    scale = [0.8, 1.2],
    groundAt,
    variants = false,
  } = options;
  const random = mulberry32(seed);
  const spots = Array.from({ length: count }, () => {
    const r = radius * Math.sqrt(random());
    const a = random() * Math.PI * 2;
    const x = at[0] + r * Math.cos(a);
    const z = at[1] + r * Math.sin(a);
    return new THREE.Matrix4().compose(
      new THREE.Vector3(x, groundAt?.(x, z) ?? 0, z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), random() * Math.PI * 2),
      new THREE.Vector3().setScalar(THREE.MathUtils.lerp(scale[0], scale[1], random())),
    );
  });
  const meshesOf = (root: THREE.Object3D) => {
    const meshes: THREE.Mesh[] = [];
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o instanceof THREE.SkinnedMesh)
        throw new Error(
          `${o.name} is skinned: scatterModel takes still models, clone people instead`,
        );
      meshes.push(o);
    });
    return meshes;
  };
  const variantPieces = variants
    ? model.children
        .map((piece) => [piece, meshesOf(piece)] as const)
        .filter(([, meshes]) => meshes.length > 0)
    : [];
  if (variants && !variantPieces.length)
    throw new Error(`${model.name} has no pieces to pick variants from`);
  const pieces: [THREE.Object3D, THREE.Mesh[], THREE.Matrix4[]][] = variants
    ? variantPieces.map(([piece, meshes], k, all) => [
        piece,
        meshes,
        spots.filter((_, i) => i % all.length === k),
      ])
    : [[model, meshesOf(model), spots]];
  model.updateMatrixWorld(true);
  const toModel = new THREE.Matrix4()
    .compose(new THREE.Vector3(), model.quaternion, model.scale)
    .multiply(model.matrixWorld.clone().invert());
  const field = new THREE.Group();
  field.name = `${model.name} field`;
  const part = new THREE.Matrix4();
  const centerShift = new THREE.Matrix4();
  const pieceBox = new THREE.Box3();
  const pieceCenter = new THREE.Vector3();
  const vertex = new THREE.Vector3();
  for (const [, meshes, planted] of pieces) {
    if (!planted.length) continue;
    centerShift.identity();
    if (variants && meshes.length) {
      pieceBox.makeEmpty();
      for (const o of meshes) {
        part.multiplyMatrices(toModel, o.matrixWorld);
        const pos = o.geometry.getAttribute("position");
        if (!pos) continue;
        for (let i = 0; i < pos.count; i++) {
          vertex.fromBufferAttribute(pos, i).applyMatrix4(part);
          pieceBox.expandByPoint(vertex);
        }
      }
      if (!pieceBox.isEmpty()) {
        pieceBox.getCenter(pieceCenter);
        centerShift.makeTranslation(-pieceCenter.x, 0, -pieceCenter.z);
      }
    }
    for (const o of meshes) {
      part.multiplyMatrices(toModel, o.matrixWorld);
      if (variants) part.premultiply(centerShift);
      const copies = new THREE.InstancedMesh(o.geometry, o.material, planted.length);
      copies.name = o.name;
      copies.castShadow = o.castShadow;
      copies.receiveShadow = o.receiveShadow;
      planted.forEach((spot, i) => copies.setMatrixAt(i, spot.clone().multiply(part)));
      copies.computeBoundingSphere();
      field.add(copies);
    }
  }
  return field;
}

const BACKDROP_DRAWS_BEFORE_ANY_MODEL = -1;

export interface SkyOptions {
  backdrop?: "grounded" | "sphere" | "none";
  cameraHeight?: number;
  groundRadius?: number;
  rotationDeg?: number;
  sun?: "auto" | "sky" | "key";
}

export async function loadSky(
  renderer: THREE.WebGLRenderer,
  url: string,
  options: SkyOptions = {},
) {
  const {
    backdrop = "grounded",
    cameraHeight = 1.8,
    groundRadius = 60,
    rotationDeg = 0,
    sun: sunOption = "auto",
  } = options;
  const equirect = await retryLoad(() => unclippedHdr().loadAsync(url));
  const unclipped = equirect.image as Equirect;
  const split = splitSun(unclipped);
  const sunGoes: "key" | "sky" =
    sunOption === "auto" ? (split.sun.hard ? "key" : "sky") : sunOption;
  const gpuImage = (data: Float32Array) =>
    new THREE.TextureSource({ ...unclipped, data: halfFloats(data) });
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.type = THREE.HalfFloatType;
  equirect.source = gpuImage(unclipped.data);
  const lightSource = sunGoes === "key" ? equirect.clone() : equirect;
  if (lightSource !== equirect) lightSource.source = gpuImage(split.sky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envTarget = pmrem.fromEquirectangular(lightSource);
  pmrem.dispose();
  if (lightSource !== equirect) lightSource.dispose();
  const rotation = THREE.MathUtils.degToRad(rotationDeg);
  const sun = {
    ...split.sun,
    azimuth: THREE.MathUtils.euclideanModulo(split.sun.azimuth + rotationDeg + 180, 360) - 180,
  };
  const dome =
    backdrop === "grounded"
      ? new GroundedSkybox(equirect, cameraHeight, groundRadius)
      : new THREE.Group();
  dome.position.y = backdrop === "grounded" ? cameraHeight - 0.01 : 0;
  dome.rotation.y = rotation;
  dome.renderOrder = BACKDROP_DRAWS_BEFORE_ANY_MODEL;
  dome.name = "Sky";
  return {
    dome,
    env: envTarget.texture,
    equirect,
    sun,
    sunGoes,
    apply(scene: THREE.Scene) {
      scene.environment = envTarget.texture;
      scene.environmentRotation.set(0, rotation, 0);
      if (backdrop === "sphere") {
        scene.background = equirect;
        scene.backgroundRotation.set(0, rotation, 0);
      } else if (scene.background instanceof THREE.Texture) {
        scene.background = null;
      }
      scene.add(dome);
    },
    dispose() {
      if (dome instanceof GroundedSkybox) {
        dome.geometry.dispose();
        dome.material.dispose();
      }
      envTarget.dispose();
      equirect.dispose();
    },
  };
}

const KEY_OFF_DEGREES = 10;
const KEY_OFF_RATIO = 1.3;

export function keyOffSun(
  sun: Pick<HdriSun, "azimuth" | "elevation" | "intensity" | "color" | "hard">,
  key: { enabled: boolean; azimuth: number; elevation: number; intensity: number },
  keyId: string,
  sunGoes: "key" | "sky" = "key",
) {
  if (sunGoes === "sky")
    return sun.hard && key.enabled
      ? `loadSky kept the HDRI's hard sun in the sky (sun: "sky"), yet the lights.json key is also on, so both cast sunlight and double shadows: pass { sun: "key" } to loadSky so the key carries the sun, or turn the key off with ${keyEdit(keyId, { enabled: false })}`
      : undefined;
  if (!sun.hard)
    return key.enabled
      ? `this HDRI has no hard sun for the lights.json key to carry, yet the key is on and casts hard shadows the soft sky does not have: give loadSky sun: "sky" and run ${keyEdit(keyId, { enabled: false })} (keep the key only as a lamp of your own)`
      : undefined;
  const turned = Math.abs(
    THREE.MathUtils.euclideanModulo(key.azimuth - sun.azimuth + 180, 360) - 180,
  );
  const aimed =
    turned <= KEY_OFF_DEGREES && Math.abs(key.elevation - sun.elevation) <= KEY_OFF_DEGREES;
  const ratio = Math.max(key.intensity, 1e-6) / Math.max(sun.intensity, 1e-6);
  if (key.enabled && aimed && ratio <= KEY_OFF_RATIO && ratio >= 1 / KEY_OFF_RATIO)
    return undefined;
  const harm = !key.enabled
    ? "the set has lost its sunlight"
    : !aimed
      ? "the shadows fall the wrong way"
      : `the sunlight is too ${ratio < 1 ? "weak" : "strong"} against the sky light`;
  const fix = keyEdit(keyId, {
    enabled: true,
    azimuth: Math.round(sun.azimuth),
    elevation: Math.round(sun.elevation),
    intensity: +sun.intensity.toFixed(2),
    color: sun.color,
  });
  return `lights.json key (${key.enabled ? `azimuth ${key.azimuth.toFixed(0)}, elevation ${key.elevation.toFixed(0)}, intensity ${key.intensity.toFixed(2)}` : "off"}) is off the HDRI's sun (azimuth ${sun.azimuth.toFixed(0)}, elevation ${sun.elevation.toFixed(0)}, intensity ${sun.intensity.toFixed(2)}), so ${harm}: ${fix}`;
}

const BOX_FACE_SPANS = (w: number, h: number, d: number): [number, number][] => [
  [d, h],
  [d, h],
  [w, d],
  [w, d],
  [w, h],
  [w, h],
];

export function metreBox(width: number, height: number, depth: number) {
  const g = new THREE.BoxGeometry(width, height, depth);
  const uv = g.getAttribute("uv") as THREE.BufferAttribute;
  BOX_FACE_SPANS(width, height, depth).forEach(([su, sv], face) => {
    for (let v = 0; v < 4; v++) {
      const i = face * 4 + v;
      uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
    }
  });
  return g;
}

export function metreUv(g: THREE.BufferGeometry, axes: "xy" | "xz" | "zy" = "xy") {
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    uv[i * 2] = axes === "zy" ? p.getZ(i) : p.getX(i);
    uv[i * 2 + 1] = axes === "xz" ? p.getZ(i) : p.getY(i);
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return g;
}

export interface SurfaceOptions {
  repeat?: [number, number];
  color?: THREE.ColorRepresentation;
  normalScale?: number;
  displacementScale?: number;
  emissiveIntensity?: number;
  variant?: number;
  breakTiling?: boolean;
  side?: THREE.Side;
}

const HEX_TILING = `
bool hexReady = false;
vec3 hexW;
vec2 hexO1, hexO2, hexO3;
uvec2 hexPcg2d(uvec2 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return v;
}
vec2 hexHash(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)));
  return vec2(hexPcg2d(q) >> 8u) * (1.0 / 16777216.0);
}
vec3 hexInitOffsets(vec2 uv) {
  vec2 st = uv * 3.4641016;
  vec2 skewed = vec2(st.x - 0.57735027 * st.y, 1.15470054 * st.y);
  vec2 base = floor(skewed);
  vec3 f = vec3(fract(skewed), 0.0);
  f.z = 1.0 - f.x - f.y;
  float s = step(0.0, -f.z);
  float s2 = 2.0 * s - 1.0;
  vec3 w = max(vec3(-f.z * s2, s - f.y * s2, s - f.x * s2), 0.0);
  hexO1 = hexHash(base + vec2(s));
  hexO2 = hexHash(base + vec2(s, 1.0 - s));
  hexO3 = hexHash(base + vec2(1.0 - s, s));
  return w;
}
vec4 hexMap(sampler2D t, vec2 uv) {
  vec3 w = hexInitOffsets(uv);
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec4 c1 = textureGrad(t, uv + hexO1, dx, dy);
  vec4 c2 = textureGrad(t, uv + hexO2, dx, dy);
  vec4 c3 = textureGrad(t, uv + hexO3, dx, dy);
  vec3 luma = vec3(0.299, 0.587, 0.114);
  vec3 W = mix(vec3(1.0), vec3(dot(c1.rgb, luma), dot(c2.rgb, luma), dot(c3.rgb, luma)), 0.6) * pow(w, vec3(7.0));
  hexW = W / max(W.x + W.y + W.z, 1e-6);
  hexReady = true;
  return hexW.x * c1 + hexW.y * c2 + hexW.z * c3;
}
vec4 hexTex(sampler2D t, vec2 uv) {
  if (!hexReady) {
    vec3 w = pow(hexInitOffsets(uv), vec3(7.0));
    hexW = w / max(w.x + w.y + w.z, 1e-6);
    hexReady = true;
  }
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  return hexW.x * textureGrad(t, uv + hexO1, dx, dy) + hexW.y * textureGrad(t, uv + hexO2, dx, dy)
    + hexW.z * textureGrad(t, uv + hexO3, dx, dy);
}
`;
const HEX_CHUNKS = [
  "map_fragment",
  "alphamap_fragment",
  "roughnessmap_fragment",
  "metalnessmap_fragment",
  "normal_fragment_maps",
  "emissivemap_fragment",
  "aomap_fragment",
] as const;

const HEX_TILING_HOOKED = new WeakSet<THREE.Material>();

function hexTiling(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.fragmentShader = HEX_CHUNKS.reduce(
    (source, chunk) =>
      source.replace(
        `#include <${chunk}>`,
        `${THREE.ShaderChunk[chunk].replace(
          /texture2D\( (\w+), (v\w+Uv) \)/g,
          (_, sampler, uv) => `${sampler === "map" ? "hexMap" : "hexTex"}( ${sampler}, ${uv} )`,
        )}\n/*fs-after:${chunk}*/`,
      ),
    shader.fragmentShader.replace("#include <common>", `#include <common>\n${HEX_TILING}`),
  );
}

export function applyHexTiling<T extends THREE.Material>(material: T): T {
  if (HEX_TILING_HOOKED.has(material)) return material;
  if (material.customProgramCacheKey().includes(":stochastic-tiling")) return material;
  HEX_TILING_HOOKED.add(material);
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey;
  material.customProgramCacheKey = () => `${prevKey.call(material)}:hex-tiling`;
  material.onBeforeCompile = (shader, renderer) => {
    prevCompile.call(material, shader, renderer);
    hexTiling(shader);
  };
  material.needsUpdate = true;
  return material;
}

const textureLoader = new THREE.TextureLoader();
const images = new Map<string, Promise<THREE.Texture>>();
async function texture(
  url: string,
  srgb: boolean,
  repeat: [number, number],
  wrap: THREE.Wrapping = THREE.RepeatWrapping,
) {
  if (!images.has(url)) {
    const pending = retryLoad(() => textureLoader.loadAsync(url), { retryDomError: true }).catch(
      (e) => {
        if (images.get(url) === pending) images.delete(url);
        throw e;
      },
    );
    images.set(url, pending);
  }
  const t = (await images.get(url)!).clone();
  t.wrapS = t.wrapT = wrap;
  t.anisotropy = ANISOTROPY;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.repeat.set(...repeat);
  t.needsUpdate = true;
  return t;
}

const DATA_MAPS = ["normalMap", "aoMap", "roughnessMap", "metalnessMap", "alphaMap"] as const;

export async function loadSurface(folder: string, options: SurfaceOptions = {}) {
  if (options.breakTiling && options.displacementScale)
    throw new Error(
      `loadSurface("${folder}"): breakTiling cannot be combined with displacementScale (${options.displacementScale}) because displacement is not hex-tiled and vertices would misalign with hex-tiled maps`,
    );
  const base = folder.endsWith("/") ? folder : `${folder}/`;
  const surfaceUrl = `${base}surface.json`;
  const r = await retryLoad(async () => {
    const res = await fetch(surfaceUrl);
    if (res.status >= 500 && res.status <= 599) {
      throw Object.assign(
        new Error(
          `fetch for "${res.url || surfaceUrl}" responded with ${res.status}: ${res.statusText}`,
        ),
        { response: res },
      );
    }
    return res;
  });
  if (!r.ok)
    throw new Error(
      `${base}surface.json is missing: bun run real-asset get <texture id> writes it with the maps and tile size`,
    );
  const s = await r.json();
  const repeat: [number, number] =
    options.repeat ?? (!s.decal && s.tile ? [1 / s.tile[0], 1 / s.tile[1]] : [1, 1]);
  const wrap =
    s.decal && repeat[0] === 1 && repeat[1] === 1
      ? THREE.ClampToEdgeWrapping
      : THREE.RepeatWrapping;
  const colorFile = options.variant !== undefined ? s.colors?.[options.variant - 1] : s.map;
  if (!colorFile)
    throw new Error(
      `${base} has ${s.colors ? `colour variants 1 to ${s.colors.length} (${s.colors.join(", ")})` : "no colour variants"}`,
    );
  const [map, emissiveMap, ...data] = await Promise.all([
    texture(base + colorFile, true, repeat, wrap),
    s.emissiveMap ? texture(base + s.emissiveMap, true, repeat, wrap) : undefined,
    ...DATA_MAPS.map((k) => (s[k] ? texture(base + s[k], false, repeat, wrap) : undefined)),
  ]);
  const maps = Object.fromEntries(DATA_MAPS.flatMap((k, i) => (data[i] ? [[k, data[i]]] : [])));
  const displace = options.displacementScale && s.displacementMap;
  const material = new THREE.MeshStandardMaterial({
    name: base.split("/").filter(Boolean).pop(),
    map,
    ...maps,
    ...(emissiveMap
      ? {
          emissiveMap,
          emissive: new THREE.Color(0xffffff),
          emissiveIntensity: options.emissiveIntensity ?? 1,
        }
      : {}),
    ...(displace
      ? {
          displacementMap: await texture(base + s.displacementMap, false, repeat, wrap),
          displacementScale: options.displacementScale,
        }
      : {}),
    normalScale: new THREE.Vector2(options.normalScale ?? 1, options.normalScale ?? 1),
    roughness: 1,
    metalness: s.metalnessMap ? 1 : 0,
    color: options.color ?? 0xffffff,
    alphaTest: s.alphaMap && !s.decal ? 0.5 : 0,
    ...(options.side !== undefined ? { side: options.side } : {}),
    ...(s.decal
      ? { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }
      : {}),
  });
  if (options.breakTiling) applyHexTiling(material);
  return material;
}
