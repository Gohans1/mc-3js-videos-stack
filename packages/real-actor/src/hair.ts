import * as THREE from "three";

import {
  type ClonedMaterialBinding,
  collectPersonTextures,
  disposeDroppedPersonTextures,
  disposeGeometryPreservingShared,
  disposeSupersededGeometries,
  disposeSupersededMaterials,
  getLazyMorphRecord,
  isSharedGeometry,
  isSharedMaterial,
  isolateMeshSharedMaterials,
  isolateSharedMaterials,
  leanFace,
  makeShallowGeometry,
  markIsolatedMaterialsInPlace,
  markSharedGeometry,
  peekLazyMorphGeometry,
  registerDerivedGeometry,
  registerLazyMorphOverlay,
  releaseIsolatedMaterials,
  resolveLazyMorphGeometry,
  stripSharedUserData,
} from "./person";
import {
  attachMaterialShaderHook,
  cloneTextureWithCanvas,
  type CreateCanvasFn,
  createDefaultCanvas,
  getCanvasDrawableImage,
} from "./skin";

export type HairTransparencyMode = "alphaToCoverage" | "alphaHash" | "alphaTest";

export interface HairTransparencyOptions {
  mode?: HairTransparencyMode;
  samples?: number;
  alphaTest?: number;
  doubleSided?: boolean;
}

export interface GroomHairOptions {
  roughness?: number;
  envMapIntensity?: number;
  specularIntensity?: number;
  alphaTest?: number;
  center?: THREE.Vector3;
  pattern?: RegExp;
  levelNormals?: boolean;
}

export function configureHairTransparency(
  material: THREE.Material,
  opts: HairTransparencyOptions = {},
): HairTransparencyMode {
  const mode: HairTransparencyMode =
    opts.mode ?? (opts.samples !== undefined && opts.samples >= 4 ? "alphaHash" : "alphaToCoverage");

  material.transparent = false;
  material.depthWrite = true;
  if (opts.doubleSided) material.side = THREE.DoubleSide;

  if (mode === "alphaHash") {
    material.alphaToCoverage = false;
    material.alphaTest = 0;
    material.alphaHash = true;
  } else if (mode === "alphaTest") {
    material.alphaHash = false;
    material.alphaToCoverage = false;
    material.alphaTest = opts.alphaTest ?? 0.55;
  } else {
    material.alphaHash = false;
    material.alphaToCoverage = true;
    material.alphaTest = opts.alphaTest ?? 0.35;
  }

  material.needsUpdate = true;
  return mode;
}

function isGroomHairMat(
  mat: THREE.Material,
  kind: unknown,
  pattern?: RegExp,
): mat is THREE.MeshStandardMaterial {
  if (!(mat instanceof THREE.MeshStandardMaterial)) return false;
  return pattern
    ? pattern.test(mat.name)
    : kind === "Hair" || (kind === undefined && /_opacity$|hair/i.test(mat.name));
}

function buildGroomedHairMat(
  srcMat: THREE.MeshStandardMaterial,
  opts: GroomHairOptions,
): THREE.MeshStandardMaterial {
  const hair = srcMat.clone();
  stripSharedUserData(hair);
  hair.normalMap = null;
  hair.bumpMap = null;
  hair.roughness = opts.roughness ?? 0.95;
  hair.metalness = 0;
  hair.envMapIntensity = opts.envMapIntensity ?? 0.12;
  if (hair instanceof THREE.MeshPhysicalMaterial) {
    hair.specularIntensity = opts.specularIntensity ?? 0.25;
    hair.clearcoatNormalMap = null;
    hair.anisotropy = 0;
  }
  configureHairTransparency(hair, {
    mode: "alphaTest",
    alphaTest: opts.alphaTest ?? 0.35,
    doubleSided: true,
  });
  attachMaterialShaderHook(hair, "real-actor-groom-hair", "ra-groom-hair-v1", (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <normal_fragment_begin>",
      "#ifndef FLAT_SHADED\nfloat faceDirection = gl_FrontFacing ? 1.0 : - 1.0;\nvec3 normal = normalize(vNormal);\n#else\nvec3 normal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));\n#endif\nvec3 nonPerturbedNormal = normal;",
    );
  });
  return hair;
}

const groomedGeometryCache = new WeakMap<
  THREE.BufferGeometry,
  Map<string, THREE.BufferGeometry>
>();

function buildRadialNormalGeometry(
  srcGeo: THREE.BufferGeometry,
  center?: THREE.Vector3,
  levelNormals?: boolean,
): THREE.BufferGeometry {
  const geo = makeShallowGeometry(srcGeo, true);
  geo.computeBoundingBox();
  const centre = center
    ? center.clone()
    : geo.boundingBox!.getCenter(new THREE.Vector3());
  const p = geo.getAttribute("position");
  const normals = new Float32Array(p.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).sub(centre);
    if (levelNormals) v.y = Math.max(v.y, 0);
    if (v.lengthSq() > 1e-12) v.normalize();
    else v.set(0, 1, 0);
    v.toArray(normals, i * 3);
  }
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  return geo;
}

export function groomHair(
  target: THREE.Object3D,
  opts: GroomHairOptions = {},
): THREE.Mesh[] {
  const directMesh = target instanceof THREE.Mesh && target.children.length === 0;
  const meshes: THREE.Mesh[] = [];
  if (directMesh) {
    meshes.push(target);
  } else {
    target.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const kind = obj.userData?.MhObjectType;
      if (mats.some((m) => isGroomHairMat(m, kind, opts.pattern))) meshes.push(obj);
    });
  }

  const splitBases = new Set<string>();
  for (const mesh of meshes) {
    if (mesh.name.endsWith("__morph")) {
      splitBases.add(mesh.name.slice(0, -7));
    }
  }
  const groupCenterByBase = new Map<string, THREE.Vector3>();
  if (!opts.center && splitBases.size > 0) {
    for (const base of splitBases) {
      const box = new THREE.Box3();
      for (const mesh of meshes) {
        const key = mesh.name.endsWith("__morph") ? mesh.name.slice(0, -7) : mesh.name;
        if (key !== base) continue;
        mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) box.union(mesh.geometry.boundingBox);
      }
      if (!box.isEmpty()) groupCenterByBase.set(base, box.getCenter(new THREE.Vector3()));
    }
  }

  const groomedMats = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  const getGroomedMat = (m: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    let next = groomedMats.get(m);
    if (!next) {
      next = buildGroomedHairMat(m, opts);
      groomedMats.set(m, next);
    }
    return next;
  };

  const groomed: THREE.Mesh[] = [];
  const supersededGeos = new Set<THREE.BufferGeometry>();
  for (const mesh of meshes) {
    const srcPos = mesh.geometry.getAttribute("position");
    if (!srcPos || srcPos.count === 0) continue;
    const kind = mesh.userData?.MhObjectType;
    const matchMat = (m: THREE.Material): m is THREE.MeshStandardMaterial =>
      directMesh && !opts.pattern
        ? m instanceof THREE.MeshStandardMaterial
        : isGroomHairMat(m, kind, opts.pattern);

    if (Array.isArray(mesh.material)) {
      let anyMatched = false;
      const nextMats = mesh.material.map((m) => {
        if (!matchMat(m)) return m;
        anyMatched = true;
        return getGroomedMat(m);
      });
      if (!anyMatched) continue;
      mesh.material = nextMats;
    } else if (matchMat(mesh.material)) {
      mesh.material = getGroomedMat(mesh.material);
    } else {
      continue;
    }

    const baseName = mesh.name.endsWith("__morph") ? mesh.name.slice(0, -7) : mesh.name;
    const effectiveCenter = opts.center ?? groupCenterByBase.get(baseName);
    const centreAt = effectiveCenter
      ? `${effectiveCenter.x.toFixed(5)},${effectiveCenter.y.toFixed(5)},${effectiveCenter.z.toFixed(5)}`
      : "auto";
    const centerKey = opts.levelNormals ? `${centreAt},level` : centreAt;

    const origGeo = mesh.geometry;
    const shared = isSharedGeometry(origGeo);
    let byCenter = shared ? groomedGeometryCache.get(origGeo) : undefined;
    let cachedGeo = byCenter?.get(centerKey);
    if (!cachedGeo) {
      const lazy = getLazyMorphRecord(origGeo);
      if (!lazy) {
        leanFace(mesh, supersededGeos);
      }
      const baseGeo = mesh.geometry;
      cachedGeo = buildRadialNormalGeometry(baseGeo, effectiveCenter, opts.levelNormals);
      if (shared) {
        markSharedGeometry(cachedGeo);
        registerDerivedGeometry(origGeo, cachedGeo);
        if (baseGeo !== origGeo) {
          registerDerivedGeometry(origGeo, baseGeo);
          registerDerivedGeometry(baseGeo, cachedGeo);
        }
      }
      if (lazy) {
        registerLazyMorphOverlay(
          cachedGeo,
          origGeo,
          lazy.dictionary,
          shared ? { shared: true } : undefined,
        );
      }
      if (shared) {
        if (!byCenter) {
          byCenter = new Map();
          groomedGeometryCache.set(origGeo, byCenter);
        }
        byCenter.set(centerKey, cachedGeo);
        if (baseGeo !== origGeo && isSharedGeometry(baseGeo)) {
          let baseByCenter = groomedGeometryCache.get(baseGeo);
          if (!baseByCenter) {
            baseByCenter = new Map();
            groomedGeometryCache.set(baseGeo, baseByCenter);
          }
          baseByCenter.set(centerKey, cachedGeo);
        }
      }
      if (origGeo !== cachedGeo) supersededGeos.add(origGeo);
      if (baseGeo !== cachedGeo && baseGeo !== origGeo) supersededGeos.add(baseGeo);
    } else {
      if (!getLazyMorphRecord(origGeo)) {
        leanFace(mesh, supersededGeos);
      }
      if (!cachedGeo.morphAttributes.position && !getLazyMorphRecord(cachedGeo)) {
        mesh.morphTargetDictionary = undefined;
        mesh.morphTargetInfluences = undefined;
      }
      if (origGeo !== cachedGeo) supersededGeos.add(origGeo);
      if (mesh.geometry !== cachedGeo && mesh.geometry !== origGeo) supersededGeos.add(mesh.geometry);
    }
    mesh.geometry = cachedGeo;
    groomed.push(mesh);
  }
  disposeSupersededGeometries(target, supersededGeos);
  disposeSupersededMaterials(target, groomedMats.keys());
  const droppedTextures = new Set<THREE.Texture>();
  for (const srcMat of groomedMats.keys()) {
    if (srcMat.normalMap instanceof THREE.Texture) droppedTextures.add(srcMat.normalMap);
    if (srcMat.bumpMap instanceof THREE.Texture) droppedTextures.add(srcMat.bumpMap);
    if (
      srcMat instanceof THREE.MeshPhysicalMaterial &&
      srcMat.clearcoatNormalMap instanceof THREE.Texture
    ) {
      droppedTextures.add(srcMat.clearcoatNormalMap);
    }
  }
  if (droppedTextures.size > 0) {
    const stillUsed = new Set<THREE.Texture>();
    const scanMat = (m: THREE.Material | null | undefined) => {
      if (!m) return;
      for (const val of Object.values(m as unknown as Record<string, unknown>)) {
        if (val instanceof THREE.Texture) stillUsed.add(val);
      }
    };
    const scanMesh = (obj: THREE.Object3D) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of list) scanMat(m);
      scanMat(obj.customDepthMaterial);
      scanMat(obj.customDistanceMaterial);
    };
    if (directMesh) scanMesh(target);
    else target.traverse(scanMesh);
    for (const srcMat of groomedMats.keys()) {
      if (isSharedMaterial(srcMat)) scanMat(srcMat);
    }
    disposeDroppedPersonTextures(droppedTextures, stillUsed, target);
  }
  return groomed;
}

export interface RealisticHairOptions {
  primaryShift?: number;
  secondaryShift?: number;
  primarySpecular?: number;
  secondarySpecular?: number;
  primaryPower?: number;
  secondaryPower?: number;
  pigmentKnee?: number;
  strandNoiseScale?: number;
  strandNoiseStrength?: number;
  rootAoStrength?: number;
  backlitStrength?: number;
  backlitPower?: number;
  transparencyMode?: HairTransparencyMode;
  samples?: number;
  alphaTest?: number;
  configureTransparency?: boolean;
}

export interface RealisticHairHandle {
  readonly materials: THREE.MeshStandardMaterial[];
  setTransparencyMode(mode: HairTransparencyMode, opts?: { alphaTest?: number }): void;
  setBacklitStrength(value: number): void;
  setRootAoStrength(value: number): void;
  dispose(): void;
}

interface HairUniformBlock {
  uHairPrimaryShift: { value: number };
  uHairSecondaryShift: { value: number };
  uHairPrimarySpec: { value: number };
  uHairSecondarySpec: { value: number };
  uHairPrimaryPower: { value: number };
  uHairSecondaryPower: { value: number };
  uHairPigmentKnee: { value: number };
  uHairStrandScale: { value: number };
  uHairStrandStrength: { value: number };
  uHairRootAo: { value: number };
  uHairBacklitStrength: { value: number };
  uHairBacklitPower: { value: number };
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function isHairMesh(mesh: THREE.Mesh, material: THREE.Material): boolean {
  const kind = mesh.userData?.MhObjectType;
  if (kind === "Hair" || kind === "Eyebrows" || kind === "Eyelashes") return true;
  if (kind === "Eyes" || kind === "Basemesh" || kind === "Clothes" || kind === "Teeth") return false;
  return /hair|brow|lash|opacity/i.test(material.name);
}

const HAIR_VERTEX_PARS = `
#include <common>
varying vec2 vHairUv;
varying vec3 vHairWorldPos;
`;

const HAIR_VERTEX_PROJECT = `
#include <project_vertex>
vec4 raHairWp = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  raHairWp = batchingMatrix * raHairWp;
#endif
#ifdef USE_INSTANCING
  raHairWp = instanceMatrix * raHairWp;
#endif
raHairWp = modelMatrix * raHairWp;
vHairWorldPos = raHairWp.xyz;
vHairUv = uv;
`;

const HAIR_FRAGMENT_PARS = `
#include <common>
uniform float uHairPrimaryShift;
uniform float uHairSecondaryShift;
uniform float uHairPrimarySpec;
uniform float uHairSecondarySpec;
uniform float uHairPrimaryPower;
uniform float uHairSecondaryPower;
uniform float uHairPigmentKnee;
uniform float uHairStrandScale;
uniform float uHairStrandStrength;
uniform float uHairRootAo;
uniform float uHairBacklitStrength;
uniform float uHairBacklitPower;
varying vec2 vHairUv;
varying vec3 vHairWorldPos;

vec3 raHairStrandTangent = vec3( 0.0, 1.0, 0.0 );
float raHairStrandJitter = 0.0;
float raHairRootOcc = 1.0;

uint raHairPcg( uint v ) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ( ( state >> ( ( state >> 28u ) + 4u ) ) ^ state ) * 277803737u;
  return ( word >> 22u ) ^ word;
}

float raHairHash31( ivec3 p ) {
  uint h = raHairPcg( uint( p.x ) ^ raHairPcg( uint( p.y ) ^ raHairPcg( uint( p.z ) ) ) );
  return float( h ) * ( 1.0 / 4294967296.0 );
}

float raHairNoise3( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  vec3 u = f * f * ( 3.0 - 2.0 * f );
  ivec3 ip = ivec3( i );
  float n000 = raHairHash31( ip );
  float n100 = raHairHash31( ip + ivec3( 1, 0, 0 ) );
  float n010 = raHairHash31( ip + ivec3( 0, 1, 0 ) );
  float n110 = raHairHash31( ip + ivec3( 1, 1, 0 ) );
  float n001 = raHairHash31( ip + ivec3( 0, 0, 1 ) );
  float n101 = raHairHash31( ip + ivec3( 1, 0, 1 ) );
  float n011 = raHairHash31( ip + ivec3( 0, 1, 1 ) );
  float n111 = raHairHash31( ip + ivec3( 1, 1, 1 ) );
  float nx00 = mix( n000, n100, u.x );
  float nx10 = mix( n010, n110, u.x );
  float nx01 = mix( n001, n101, u.x );
  float nx11 = mix( n011, n111, u.x );
  return mix( mix( nx00, nx10, u.y ), mix( nx01, nx11, u.y ), u.z );
}

vec3 raHairShiftTangent( vec3 T, vec3 N, float shift ) {
  return normalize( T + N * shift );
}

float raHairKajiyaKay( vec3 T, vec3 V, vec3 L, float exponent ) {
  vec3 hSum = L + V;
  float hLen = length( hSum );
  if ( hLen <= 1e-5 ) return 0.0;
  vec3 H = hSum / hLen;
  float dotTH = dot( T, H );
  float sinTH = sqrt( max( 0.0, 1.0 - dotTH * dotTH ) );
  float dirAtten = smoothstep( -1.0, 0.0, dotTH );
  return dirAtten * pow( max( sinTH, 0.0 ), exponent );
}

vec3 raHairComputeStrandTangent( vec3 surfPos, vec3 surfNorm, vec2 uvCoord ) {
  vec3 dp1 = dFdx( surfPos );
  vec3 dp2 = dFdy( surfPos );
  vec2 duv1 = dFdx( uvCoord );
  vec2 duv2 = dFdy( uvCoord );
  float det = duv1.x * duv2.y - duv1.y * duv2.x;
  vec3 B = ( -duv2.x * dp1 + duv1.x * dp2 ) / ( abs( det ) > 1e-6 ? det : 1.0 );
  vec3 ortho = B - surfNorm * dot( B, surfNorm );
  float lenSq = dot( ortho, ortho );
  if ( lenSq > 1e-8 ) return ortho * inversesqrt( lenSq );
  vec3 refAxis = abs( surfNorm.y ) < 0.99 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 );
  return normalize( cross( surfNorm, refAxis ) );
}
`;

const HAIR_COLOR_PATCH = `
#include <color_fragment>
{
  float raStrand3 = raHairNoise3( vHairWorldPos * uHairStrandScale + vec3( vHairUv.x * 48.0, vHairUv.y * 6.0, 0.0 ) );
  float raFineStrip = raHairNoise3( vec3( vHairUv.x * 180.0, vHairUv.y * 12.0, vHairWorldPos.y * 15.0 ) );
  raHairStrandJitter = ( raStrand3 * 0.65 + raFineStrip * 0.35 - 0.5 ) * uHairStrandStrength;
  diffuseColor.rgb *= 1.0 + raHairStrandJitter * 0.55;
  float raRootMask = smoothstep( 0.0, 0.35, vHairUv.y );
  raHairRootOcc = mix( 1.0 - uHairRootAo * 0.55, 1.0, raRootMask );
  diffuseColor.rgb *= raHairRootOcc;
}
`;

const HAIR_NORMAL_PATCH = `
#include <normal_fragment_maps>
#if defined( USE_TANGENT ) && !defined( FLAT_SHADED )
  raHairStrandTangent = normalize( vBitangent );
#else
  raHairStrandTangent = raHairComputeStrandTangent( -vViewPosition, normal, vHairUv );
#endif
`;

const HAIR_LIGHTS_PARS_PATCH = `
#include <lights_physical_pars_fragment>
#undef RE_Direct
void RE_Direct_Hair(
  const in IncidentLight directLight,
  const in vec3 geometryPosition,
  const in vec3 geometryNormal,
  const in vec3 geometryViewDir,
  const in vec3 geometryClearcoatNormal,
  const in PhysicalMaterial material,
  inout ReflectedLight reflectedLight
) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  vec3 T1 = raHairShiftTangent( raHairStrandTangent, geometryNormal, uHairPrimaryShift + raHairStrandJitter );
  vec3 T2 = raHairShiftTangent( raHairStrandTangent, geometryNormal, uHairSecondaryShift + raHairStrandJitter * 1.4 );
  float spec1 = raHairKajiyaKay( T1, geometryViewDir, directLight.direction, uHairPrimaryPower );
  float spec2 = raHairKajiyaKay( T2, geometryViewDir, directLight.direction, uHairSecondaryPower );
  float wrapVis = saturate( dot( geometryNormal, directLight.direction ) * 0.65 + 0.35 );
  vec3 pigmentTint = pow( max( material.diffuseColor, vec3( 0.02 ) ), vec3( uHairPigmentKnee ) );
  vec3 primaryTint = mix( vec3( 1.0 ), pigmentTint, 0.14 );
  vec3 secondaryTint = mix( pigmentTint, pigmentTint * vec3( 1.12, 0.96, 0.84 ), 0.5 );
  reflectedLight.directSpecular += directLight.color * wrapVis * raHairRootOcc * (
    primaryTint * spec1 * uHairPrimarySpec +
    secondaryTint * spec2 * uHairSecondarySpec
  );
  float backAlign = saturate( dot( geometryViewDir, -directLight.direction ) );
  float rimGrazing = 1.0 - abs( dot( geometryNormal, geometryViewDir ) );
  float ttTerm = pow( max( backAlign, 0.0 ), uHairBacklitPower ) * ( 0.35 + 0.65 * pow( max( rimGrazing, 0.0 ), 1.5 ) );
  vec3 ttTint = pow( max( material.diffuseColor, vec3( 0.04 ) ), vec3( 0.72 ) ) * vec3( 1.18, 0.96, 0.8 );
  reflectedLight.directDiffuse += directLight.color * ttTint * ttTerm * uHairBacklitStrength * raHairRootOcc * RECIPROCAL_PI;
}
#define RE_Direct RE_Direct_Hair
`;

const HAIR_AOMAP_PATCH = `
#include <aomap_fragment>
reflectedLight.indirectDiffuse *= raHairRootOcc;
reflectedLight.indirectSpecular *= raHairRootOcc;
`;

export function applyRealisticHair(
  personOrMesh: THREE.Object3D | THREE.Material,
  opts: RealisticHairOptions = {},
): RealisticHairHandle {
  const directTarget =
    personOrMesh instanceof THREE.Material ||
    (personOrMesh instanceof THREE.Mesh && personOrMesh.children.length === 0);
  const shouldConfigAlpha =
    opts.configureTransparency ?? (opts.transparencyMode !== undefined || opts.samples !== undefined);
  const { materials, bindings, clonedMap, owner } = isolateSharedMaterials(
    personOrMesh,
    (mesh, mat): mat is THREE.MeshStandardMaterial =>
      mat instanceof THREE.MeshStandardMaterial && (directTarget || (mesh !== null && isHairMesh(mesh, mat))),
    { inPlace: shouldConfigAlpha },
  );
  const uniforms: HairUniformBlock = {
    uHairPrimaryShift: { value: clamp(opts.primaryShift ?? -0.08, -0.5, 0.5) },
    uHairSecondaryShift: { value: clamp(opts.secondaryShift ?? 0.12, -0.5, 0.5) },
    uHairPrimarySpec: { value: clamp(opts.primarySpecular ?? 0.38, 0, 2) },
    uHairSecondarySpec: { value: clamp(opts.secondarySpecular ?? 0.48, 0, 2) },
    uHairPrimaryPower: { value: clamp(opts.primaryPower ?? 96, 4, 512) },
    uHairSecondaryPower: { value: clamp(opts.secondaryPower ?? 32, 4, 256) },
    uHairPigmentKnee: { value: clamp(opts.pigmentKnee ?? 0.5, 0.1, 2) },
    uHairStrandScale: { value: clamp(opts.strandNoiseScale ?? 120, 4, 512) },
    uHairStrandStrength: { value: clamp(opts.strandNoiseStrength ?? 0.18, 0, 1) },
    uHairRootAo: { value: clamp(opts.rootAoStrength ?? 0.45, 0, 1) },
    uHairBacklitStrength: { value: clamp(opts.backlitStrength ?? 0.55, 0, 2) },
    uHairBacklitPower: { value: clamp(opts.backlitPower ?? 4, 1, 16) },
  };

  const detachers: (() => void)[] = [];
  for (const mat of materials) {
    if (shouldConfigAlpha) {
      configureHairTransparency(mat, {
        mode: opts.transparencyMode,
        samples: opts.samples,
        alphaTest: opts.alphaTest,
      });
    }
    const detach = attachMaterialShaderHook(mat, "real-actor-hair", "ra-hair-v1", (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", HAIR_VERTEX_PARS)
        .replace("#include <project_vertex>", HAIR_VERTEX_PROJECT);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", HAIR_FRAGMENT_PARS)
        .replace("#include <lights_physical_pars_fragment>", HAIR_LIGHTS_PARS_PATCH)
        .replace("#include <color_fragment>", HAIR_COLOR_PATCH)
        .replace("#include <normal_fragment_maps>", HAIR_NORMAL_PATCH)
        .replace("#include <aomap_fragment>", HAIR_AOMAP_PATCH);
    });
    detachers.push(detach);
  }

  return {
    materials,
    setTransparencyMode(mode: HairTransparencyMode, modeOpts?: { alphaTest?: number }) {
      markIsolatedMaterialsInPlace(materials);
      for (const mat of materials) {
        configureHairTransparency(mat, { mode, alphaTest: modeOpts?.alphaTest });
      }
    },
    setBacklitStrength(value: number) {
      uniforms.uHairBacklitStrength.value = clamp(value, 0, 2);
    },
    setRootAoStrength(value: number) {
      uniforms.uHairRootAo.value = clamp(value, 0, 1);
    },
    dispose() {
      releaseIsolatedMaterials(
        bindings,
        clonedMap,
        () => {
          for (const detach of detachers) detach();
          detachers.length = 0;
        },
        owner,
      );
    },
  };
}

export interface HairMatteHandle {
  readonly materials: THREE.Material[];
  dispose(): void;
}

export interface MattePaintedHairOptions {
  materialMatch?: RegExp;
  uvCutoff?: number;
  lumaMin?: number;
  lumaMax?: number;
  specularAttenuation?: number;
}

export function mattePaintedHair(
  target: THREE.Object3D | THREE.Material,
  opts: MattePaintedHairOptions = {},
): HairMatteHandle {
  const pattern = opts.materialMatch ?? /_head$/;
  const { materials, bindings, clonedMap, owner } = isolateSharedMaterials(
    target,
    (_mesh, mat): mat is THREE.Material => target instanceof THREE.Material || pattern.test(mat.name),
  );
  const uvCutoff = clamp(opts.uvCutoff ?? 0.6, 0, 1);
  const lumaMin = clamp(opts.lumaMin ?? 0.1, 0, 1);
  const lumaMax = Math.max(lumaMin + 1e-4, clamp(opts.lumaMax ?? 0.22, 0, 1));
  const specAtten = clamp(opts.specularAttenuation ?? 0.9, 0, 1);

  const uniforms = {
    uPaintedHairUvCutoff: { value: uvCutoff },
    uPaintedHairLumaMin: { value: lumaMin },
    uPaintedHairLumaMax: { value: lumaMax },
    uPaintedHairSpecAtten: { value: specAtten },
  };
  const detachers: (() => void)[] = [];
  for (const mat of materials) {
    const detach = attachMaterialShaderHook(
      mat,
      "real-actor-painted-hair",
      "ra-painted-hair-v1",
      (shader) => {
        Object.assign(shader.uniforms, uniforms);
        const oily = shader.fragmentShader.includes("raSkinCavity")
          ? "raSkinCavity *= 1.0 - raPaintedHair;"
          : "";
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
uniform float uPaintedHairUvCutoff;
uniform float uPaintedHairLumaMin;
uniform float uPaintedHairLumaMax;
uniform float uPaintedHairSpecAtten;`,
          )
          .replace(
            "#include <lights_physical_fragment>",
            `#include <lights_physical_fragment>
#ifdef USE_MAP
{
  float raPaintedHair = step( vMapUv.y, uPaintedHairUvCutoff ) * ( 1.0 - smoothstep( uPaintedHairLumaMin, uPaintedHairLumaMax, dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) ) ) );
  material.specularColor *= 1.0 - uPaintedHairSpecAtten * raPaintedHair;
  material.specularColorBlended *= 1.0 - uPaintedHairSpecAtten * raPaintedHair;
  material.specularF90 *= 1.0 - uPaintedHairSpecAtten * raPaintedHair;
  ${oily}
}
#endif`,
          );
      },
    );
    detachers.push(detach);
  }

  return {
    materials,
    dispose() {
      releaseIsolatedMaterials(
        bindings,
        clonedMap,
        () => {
          for (const detach of detachers) detach();
          detachers.length = 0;
        },
        owner,
      );
    },
  };
}

export interface CombHairOptions {
  materialMatch?: RegExp;
  lumaMin?: number;
  lumaMax?: number;
  indirectSpecularFloor?: number;
}

export function combHair(
  target: THREE.Object3D | THREE.Material,
  opts: CombHairOptions = {},
): HairMatteHandle {
  const pattern = opts.materialMatch ?? /_(head|opacity)$/;
  const { materials, bindings, clonedMap, owner } = isolateSharedMaterials(
    target,
    (_mesh, mat): mat is THREE.Material => target instanceof THREE.Material || pattern.test(mat.name),
  );
  const lumaMin = clamp(opts.lumaMin ?? 0.03, 0, 1);
  const lumaMax = Math.max(lumaMin + 1e-4, clamp(opts.lumaMax ?? 0.1, 0, 1));
  const indirectFloor = clamp(opts.indirectSpecularFloor ?? 0.35, 0, 1);

  const uniforms = {
    uCombHairLumaMin: { value: lumaMin },
    uCombHairLumaMax: { value: lumaMax },
    uCombHairIndirectFloor: { value: indirectFloor },
  };
  const detachers: (() => void)[] = [];
  for (const mat of materials) {
    const detach = attachMaterialShaderHook(
      mat,
      "real-actor-comb-hair",
      "ra-comb-hair-v1",
      (shader) => {
        if (!shader.fragmentShader.includes("#include <lights_fragment_end>")) return;
        Object.assign(shader.uniforms, uniforms);
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
uniform float uCombHairLumaMin;
uniform float uCombHairLumaMax;
uniform float uCombHairIndirectFloor;`,
          )
          .replace(
            "#include <lights_fragment_end>",
            `#include <lights_fragment_end>
{
  float raCombL = dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) );
  float raCombHair = 1.0 - smoothstep( uCombHairLumaMin, uCombHairLumaMax, raCombL );
  reflectedLight.directSpecular *= mix( 1.0, clamp( raCombL * 9.0, 0.02, 0.3 ), raCombHair );
  reflectedLight.indirectSpecular *= mix( 1.0, uCombHairIndirectFloor, raCombHair );
}`,
          );
      },
    );
    detachers.push(detach);
  }

  return {
    materials,
    dispose() {
      releaseIsolatedMaterials(
        bindings,
        clonedMap,
        () => {
          for (const detach of detachers) detach();
          detachers.length = 0;
        },
        owner,
      );
    },
  };
}

export interface DullScalpOptions {
  materialMatch?: RegExp;
  roughness?: number;
  specularScale?: number;
}

export interface DullScalpHandle extends HairMatteHandle {
  readonly meshes: THREE.Mesh[];
}

export function dullScalp(
  target: THREE.Object3D,
  opts: DullScalpOptions = {},
): DullScalpHandle {
  const materialMatch = opts.materialMatch ?? /_head$/;
  const roughness = clamp(opts.roughness ?? 0.95, 0, 1);
  const specularScale = clamp(opts.specularScale ?? 0.1, 0, 1);

  target.updateMatrixWorld(true);
  const toTarget = target.matrixWorld.clone().invert();
  const meshes: THREE.Mesh[] = [];
  const materials = new Set<THREE.Material>();
  const matClonedMap = new Map<THREE.Material, THREE.Material>();
  const matBindings: ClonedMaterialBinding[] = [];
  const matOwner = Symbol("dull-scalp-owner");
  const wrappedGeos: {
    mesh: THREE.Mesh;
    origGeo: THREE.BufferGeometry;
    cloneGeo: THREE.BufferGeometry;
  }[] = [];
  const collected: { mesh: THREE.Mesh; spots: THREE.Vector3[] }[] = [];
  const skull = new THREE.Box3();
  const v = new THREE.Vector3();

  target.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    if (!mats.some((m) => materialMatch.test(m.name))) return;
    const pos = obj.geometry.getAttribute("position");
    if (!pos || pos.count === 0) return;

    const hasValidSkin =
      obj instanceof THREE.SkinnedMesh &&
      Boolean(obj.skeleton) &&
      Boolean(obj.geometry.getAttribute("skinIndex")) &&
      Boolean(obj.geometry.getAttribute("skinWeight"));
    if (hasValidSkin) (obj as THREE.SkinnedMesh).skeleton.update();

    const spots: THREE.Vector3[] = [];
    for (let i = 0; i < pos.count; i++) {
      const pt = hasValidSkin
        ? (obj as THREE.SkinnedMesh)
            .getVertexPosition(i, v)
            .applyMatrix4(obj.matrixWorld)
            .applyMatrix4(toTarget)
            .clone()
        : v.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld).applyMatrix4(toTarget).clone();
      spots.push(pt);
      skull.expandByPoint(pt);
    }

    collected.push({ mesh: obj, spots });
    meshes.push(obj);
    isolateMeshSharedMaterials(
      obj,
      (m): m is THREE.Material => materialMatch.test(m.name),
      materials,
      matClonedMap,
      matBindings,
      { owner: matOwner },
    );
  });

  if (!skull.isEmpty()) {
    const middle = (skull.min.z + skull.max.z) * 0.5;
    for (const { mesh, spots } of collected) {
      const scalp = new Float32Array(spots.length);
      for (let i = 0; i < spots.length; i++) {
        const at = spots[i]!;
        const behind = THREE.MathUtils.smoothstep(middle - at.z, -0.01, 0.03);
        const line = skull.max.y - THREE.MathUtils.lerp(0.052, 0.17, behind);
        scalp[i] = THREE.MathUtils.smoothstep(at.y, line - 0.008, line + 0.012);
      }
      const origGeo = mesh.geometry;
      if (isSharedGeometry(origGeo)) {
        const lazy = getLazyMorphRecord(origGeo);
        const cloneGeo = makeShallowGeometry(origGeo, !lazy);
        if (lazy) {
          registerLazyMorphOverlay(cloneGeo, origGeo, lazy.dictionary);
        }
        cloneGeo.setAttribute("scalp", new THREE.Float32BufferAttribute(scalp, 1));
        mesh.geometry = cloneGeo;
        wrappedGeos.push({ mesh, origGeo, cloneGeo });
      } else {
        origGeo.setAttribute("scalp", new THREE.Float32BufferAttribute(scalp, 1));
      }
    }
  }

  const uniforms = {
    uDullScalpRoughness: { value: roughness },
    uDullScalpSpecScale: { value: specularScale },
  };
  const detachers: (() => void)[] = [];
  for (const mat of materials) {
    const detach = attachMaterialShaderHook(
      mat,
      "real-actor-dull-scalp",
      "ra-dull-scalp-v1",
      (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nattribute float scalp;\nvarying float vScalp;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvScalp = scalp;");
        const cavityLine = shader.fragmentShader.includes("raSkinCavity")
          ? "\nraSkinCavity *= 1.0 - vScalp;"
          : "";
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
uniform float uDullScalpRoughness;
uniform float uDullScalpSpecScale;
varying float vScalp;`,
          )
          .replace(
            "#include <lights_physical_fragment>",
            `#include <lights_physical_fragment>
material.roughness = mix( material.roughness, uDullScalpRoughness, vScalp );
material.specularColor *= mix( 1.0, uDullScalpSpecScale, vScalp );
material.specularColorBlended *= mix( 1.0, uDullScalpSpecScale, vScalp );${cavityLine}
#ifdef USE_CLEARCOAT
material.clearcoat *= 1.0 - vScalp;
#endif`,
          );
      },
    );
    detachers.push(detach);
  }

  return {
    meshes,
    materials: [...materials],
    dispose() {
      releaseIsolatedMaterials(
        matBindings,
        matClonedMap,
        () => {
          for (const detach of detachers) detach();
          detachers.length = 0;
        },
        matOwner,
      );
      for (const { mesh, origGeo, cloneGeo } of wrappedGeos) {
        const hydrated = peekLazyMorphGeometry(cloneGeo);
        if (mesh.geometry === cloneGeo) {
          mesh.geometry = origGeo;
        } else if (hydrated && mesh.geometry === hydrated) {
          mesh.geometry = resolveLazyMorphGeometry(origGeo) ?? origGeo;
        }
        if (hydrated) disposeGeometryPreservingShared(hydrated);
        disposeGeometryPreservingShared(cloneGeo);
      }
      wrappedGeos.length = 0;
    },
  };
}

export type HairRootBand = readonly [rootU: number, inwardDir: number, vFrom: number, vTo: number];

export const DEFAULT_FRAY_ROOT_BANDS: readonly HairRootBand[] = [
  [0.44, 1, 0.31, 0.5],
  [0.987, -1, 0.125, 0.275],
];

export interface FrayRootsOptions {
  materialMatch?: RegExp;
  bands?: readonly HairRootBand[];
  createCanvas?: CreateCanvasFn;
}

export function frayRoots(
  target: THREE.Object3D,
  opts: FrayRootsOptions = {},
): number {
  const materialMatch = opts.materialMatch ?? /_opacity$/;
  const bands = opts.bands ?? DEFAULT_FRAY_ROOT_BANDS;
  const createCanvas = opts.createCanvas ?? createDefaultCanvas;
  const clonedMaterials = new Map<THREE.Material, THREE.Material>();
  const supersededMaps = new Set<THREE.Texture>();

  const processMaterial = (material: THREE.Material): THREE.Material => {
    const cached = clonedMaterials.get(material);
    if (cached) return cached;

    const std = material as THREE.MeshStandardMaterial;
    if (!materialMatch.test(std.name) || !std.map) return material;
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

    for (const [root, inward, from, to] of bands) {
      const yStart = Math.max(0, Math.floor(from * height));
      const yEnd = Math.min(height, Math.ceil(to * height));
      for (let y = yStart; y < yEnd; y++) {
        const lock = 0.5 + 0.28 * Math.sin(y * 0.19) + 0.22 * Math.sin(y * 0.071 + 2);
        const lenPx = (0.012 + 0.055 * lock) * width;
        const x0 = Math.max(0, Math.floor(root * width - (inward > 0 ? 4 : lenPx)));
        const x1 = Math.min(width, Math.ceil(x0 + lenPx + 4));
        for (let x = x0; x < x1; x++) {
          pixels[(y * width + x) * 4 + 3] = 0;
        }
      }
    }

    ctx.putImageData(imageData, 0, 0);
    const nextMaterial = std.clone();
    stripSharedUserData(nextMaterial);
    nextMaterial.map = cloneTextureWithCanvas(std.map, canvas, target);
    if (!isSharedMaterial(material) && std.map instanceof THREE.Texture) {
      supersededMaps.add(std.map);
    }
    clonedMaterials.set(material, nextMaterial);
    return nextMaterial;
  };

  target.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.material = Array.isArray(obj.material)
      ? obj.material.map(processMaterial)
      : processMaterial(obj.material);
  });

  if (supersededMaps.size > 0) {
    disposeDroppedPersonTextures(
      supersededMaps,
      collectPersonTextures(target, clonedMaterials.keys()),
      target,
    );
  }
  disposeSupersededMaterials(target, clonedMaterials.keys());

  return clonedMaterials.size;
}
