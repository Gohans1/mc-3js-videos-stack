import * as THREE from "three";

import { attachMaterialShaderHook } from "./skin";

export type HairTransparencyMode = "alphaToCoverage" | "alphaHash";

export interface HairTransparencyOptions {
  mode?: HairTransparencyMode;
  samples?: number;
  alphaTest?: number;
  doubleSided?: boolean;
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
  } else {
    material.alphaHash = false;
    material.alphaToCoverage = true;
    material.alphaTest = opts.alphaTest ?? 0.35;
  }

  material.needsUpdate = true;
  return mode;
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

function collectHairMaterials(target: THREE.Object3D | THREE.Material): THREE.MeshStandardMaterial[] {
  const set = new Set<THREE.MeshStandardMaterial>();
  if (target instanceof THREE.Material) {
    if (target instanceof THREE.MeshStandardMaterial) set.add(target);
    return [...set];
  }
  if (target instanceof THREE.Mesh && target.children.length === 0) {
    const mats = Array.isArray(target.material) ? target.material : [target.material];
    for (const mat of mats) {
      if (mat instanceof THREE.MeshStandardMaterial) set.add(mat);
    }
    return [...set];
  }
  target.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat instanceof THREE.MeshStandardMaterial && isHairMesh(obj, mat)) set.add(mat);
    }
  });
  return [...set];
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
  const materials = collectHairMaterials(personOrMesh);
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

  const shouldConfigAlpha =
    opts.configureTransparency ?? (opts.transparencyMode !== undefined || opts.samples !== undefined);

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
      for (const detach of detachers) detach();
      detachers.length = 0;
    },
  };
}
