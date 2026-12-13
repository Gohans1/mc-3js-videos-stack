import * as THREE from "three";

import { attachMaterialShaderHook } from "./skin";

export const EYE_HANDLE_USERDATA_KEY = "realActorEyes";

export interface IrisDetectionResult {
  center: [number, number];
  radius: number;
  detected: boolean;
}

export interface RealisticEyesOptions {
  irisCenter?: [number, number];
  irisRadius?: number;
  corneaIor?: number;
  chamberDepth?: number;
  pupilDilation?: number;
  limbalStrength?: number;
  veinStrength?: number;
  causticStrength?: number;
  tearlineStrength?: number;
  blinkOcclusion?: number | [number, number];
  blinkAoStrength?: number;
}

export interface EyeSaccadeOptions {
  rate?: number;
  amplitude?: number;
  seed?: number;
}

export interface RealisticEyesHandle {
  readonly materials: THREE.MeshStandardMaterial[];
  readonly irisCenter: [number, number];
  readonly irisRadius: number;
  setPupilDilation(dilation: number): void;
  setBlinkOcclusion(leftBlink: number, rightBlink?: number): void;
  setSaccade(t: number, opts?: EyeSaccadeOptions): void;
  dispose(): void;
}

interface EyeUniformBlock {
  uEyeIrisCenter: { value: THREE.Vector2 };
  uEyeIrisRadius: { value: number };
  uEyeCorneaIor: { value: number };
  uEyeChamberDepth: { value: number };
  uEyePupilDilation: { value: number };
  uEyeLimbalStrength: { value: number };
  uEyeVeinStrength: { value: number };
  uEyeCausticStrength: { value: number };
  uEyeTearlineStrength: { value: number };
  uEyeBlinkLeft: { value: number };
  uEyeBlinkRight: { value: number };
  uEyeBlinkAoStrength: { value: number };
  uEyeSaccadeOffset: { value: THREE.Vector2 };
  uEyeSide: { value: number };
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function pcgUint(n: number): number {
  let state = (Math.imul(n | 0, 747796405) + 2891336453) >>> 0;
  const shift = ((state >>> 28) + 4) >>> 0;
  let word = Math.imul((state >>> shift) ^ state, 277803737) >>> 0;
  word = ((word >>> 22) ^ word) >>> 0;
  return word;
}

export function detectIrisCenter(mesh: THREE.Mesh): IrisDetectionResult {
  const geom = mesh.geometry;
  const pos = geom?.getAttribute("position");
  const uv = geom?.getAttribute("uv");
  if (!pos || !uv || pos.count === 0) {
    return { center: [0.5, 0.5], radius: 0.19, detected: false };
  }

  let maxZ = -Infinity;
  let minZ = Infinity;
  for (let i = 0; i < pos.count; i++) {
    const z = pos.getZ(i);
    if (z > maxZ) maxZ = z;
    if (z < minZ) minZ = z;
  }
  const spanZ = maxZ - minZ;
  if (!(spanZ > 1e-6)) {
    return { center: [0.5, 0.5], radius: 0.19, detected: false };
  }

  const frontCut = maxZ - spanZ * 0.22;
  let sumU = 0;
  let sumV = 0;
  let count = 0;
  const frontUvs: [number, number][] = [];

  for (let i = 0; i < pos.count; i++) {
    if (pos.getZ(i) >= frontCut) {
      const u = uv.getX(i);
      const v = uv.getY(i);
      if (Number.isFinite(u) && Number.isFinite(v)) {
        sumU += u;
        sumV += v;
        count++;
        frontUvs.push([u, v]);
      }
    }
  }

  if (count === 0) {
    return { center: [0.5, 0.5], radius: 0.19, detected: false };
  }

  const cu = sumU / count;
  const cv = sumV / count;
  let maxDist = 0;
  for (let i = 0; i < frontUvs.length; i++) {
    const du = frontUvs[i]![0] - cu;
    const dv = frontUvs[i]![1] - cv;
    const d = Math.hypot(du, dv);
    if (d > maxDist) maxDist = d;
  }
  const radius = clamp(maxDist > 0.03 ? maxDist : 0.19, 0.06, 0.45);
  return { center: [cu, cv], radius, detected: true };
}

function isEyeMesh(mesh: THREE.Mesh, material: THREE.Material): boolean {
  const kind = mesh.userData?.MhObjectType;
  if (kind === "Eyes") return true;
  if (/hair|brow|lash/i.test(material.name)) return false;
  return /(?:^|[^a-z])eyes?(?:[^a-z]|$)|cornea|eyeball|iris/i.test(material.name);
}

function detectEyeSide(mesh: THREE.Mesh): number {
  const label = `${mesh.name} ${Array.isArray(mesh.material) ? "" : mesh.material.name}`;
  if (/\bleft\b|_l\b|\bl_/i.test(label)) return 1;
  if (/\bright\b|_r\b|\br_/i.test(label)) return -1;
  return 0;
}

const EYE_VERTEX_PARS = `
#include <common>
varying vec2 vEyeUv;
varying vec3 vEyeLocalPos;
`;

const EYE_VERTEX_PROJECT = `
#include <project_vertex>
vEyeUv = uv;
vEyeLocalPos = position;
`;

const EYE_FRAGMENT_PARS = `
#include <common>
uniform vec2 uEyeIrisCenter;
uniform float uEyeIrisRadius;
uniform float uEyeCorneaIor;
uniform float uEyeChamberDepth;
uniform float uEyePupilDilation;
uniform float uEyeLimbalStrength;
uniform float uEyeVeinStrength;
uniform float uEyeCausticStrength;
uniform float uEyeTearlineStrength;
uniform float uEyeBlinkLeft;
uniform float uEyeBlinkRight;
uniform float uEyeBlinkAoStrength;
uniform vec2 uEyeSaccadeOffset;
uniform float uEyeSide;
varying vec2 vEyeUv;
varying vec3 vEyeLocalPos;

float raEyeIrisMask = 0.0;
vec2 raEyeIrisDelta = vec2( 0.0 );
float raEyeTearMask = 0.0;
float raEyeBlinkAo = 1.0;
vec3 raEyeTangentU = vec3( 1.0, 0.0, 0.0 );
vec3 raEyeTangentV = vec3( 0.0, 1.0, 0.0 );

uint raEyePcg( uint v ) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ( ( state >> ( ( state >> 28u ) + 4u ) ) ^ state ) * 277803737u;
  return ( word >> 22u ) ^ word;
}

float raEyeHash21( ivec2 p ) {
  uint h = raEyePcg( uint( p.x ) ^ raEyePcg( uint( p.y ) * 1664525u + 1013904223u ) );
  return float( h ) * ( 1.0 / 4294967296.0 );
}

float raEyeNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  ivec2 ip = ivec2( i );
  float a = raEyeHash21( ip );
  float b = raEyeHash21( ip + ivec2( 1, 0 ) );
  float c = raEyeHash21( ip + ivec2( 0, 1 ) );
  float d = raEyeHash21( ip + ivec2( 1, 1 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

mat3 raEyeTangentFrame( vec3 eyePos, vec3 surfNorm, vec2 uvCoord ) {
  vec3 q0 = dFdx( eyePos );
  vec3 q1 = dFdy( eyePos );
  vec2 st0 = dFdx( uvCoord );
  vec2 st1 = dFdy( uvCoord );
  vec3 q1p = cross( q1, surfNorm );
  vec3 q0p = cross( surfNorm, q0 );
  vec3 T = q1p * st0.x + q0p * st1.x;
  vec3 B = q1p * st0.y + q0p * st1.y;
  float det = max( dot( T, T ), dot( B, B ) );
  float invScale = det > 1e-10 ? inversesqrt( det ) : 0.0;
  return mat3( T * invScale, B * invScale, surfNorm );
}
`;

const EYE_MAP_PATCH = `
vec2 raEyeCenter = uEyeIrisCenter + uEyeSaccadeOffset;
vec2 raEyeRawDelta = vEyeUv - raEyeCenter;
float raEyeDist = length( raEyeRawDelta );
float raEyeNormR = raEyeDist / max( uEyeIrisRadius, 1e-4 );
raEyeIrisMask = 1.0 - smoothstep( 0.92, 1.04, raEyeNormR );

vec3 raEyeViewDir = normalize( vViewPosition );
#ifndef FLAT_SHADED
  vec3 raEyeBaseN = normalize( vNormal );
#else
  vec3 raEyeBaseN = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
#endif
mat3 raEyeTbn = raEyeTangentFrame( -vViewPosition, raEyeBaseN, vEyeUv );
raEyeTangentU = raEyeTbn[ 0 ];
raEyeTangentV = raEyeTbn[ 1 ];
vec3 raEyeRefractV = refract( -raEyeViewDir, raEyeBaseN, 1.0 / max( uEyeCorneaIor, 1.01 ) );
vec2 raEyeTanRefract = vec2( dot( raEyeRefractV, raEyeTbn[ 0 ] ), dot( raEyeRefractV, raEyeTbn[ 1 ] ) );
float raEyeChamberHeight = sqrt( max( 0.0, 1.0 - min( 1.0, raEyeNormR * raEyeNormR ) ) );
vec2 raEyeParallaxOffset = raEyeTanRefract * ( uEyeChamberDepth * 14.0 ) * raEyeChamberHeight * raEyeIrisMask;

vec2 raEyeSampleUv = vEyeUv + raEyeParallaxOffset;
vec2 raEyeShiftedDelta = raEyeSampleUv - raEyeCenter;
float raEyeShiftedDist = length( raEyeShiftedDelta );
float raEyeShiftedNorm = raEyeShiftedDist / max( uEyeIrisRadius, 1e-4 );
float raPupilBase = 0.34;
float raPupilTarget = mix( 0.16, 0.58, saturate( uEyePupilDilation ) );
if ( raEyeShiftedNorm < 1.0 && raEyeShiftedDist > 1e-5 ) {
  float mappedNorm = raEyeShiftedNorm <= raPupilTarget
    ? ( raEyeShiftedNorm / max( raPupilTarget, 1e-4 ) ) * raPupilBase
    : raPupilBase + ( ( raEyeShiftedNorm - raPupilTarget ) / max( 1.0 - raPupilTarget, 1e-4 ) ) * ( 1.0 - raPupilBase );
  raEyeSampleUv = raEyeCenter + ( raEyeShiftedDelta / raEyeShiftedDist ) * ( mappedNorm * uEyeIrisRadius );
}
raEyeIrisDelta = raEyeShiftedDelta / max( uEyeIrisRadius, 1e-4 );

#ifdef USE_MAP
  vec2 raMapDelta = raEyeSampleUv - vEyeUv;
  vec4 sampledDiffuseColor = texture2D( map, vMapUv + raMapDelta );
  #ifdef DECODE_VIDEO_TEXTURE
    sampledDiffuseColor = sRGBTransferEOTF( sampledDiffuseColor );
  #endif
  diffuseColor *= sampledDiffuseColor;
#endif

float raPupilDark = 1.0 - smoothstep( raPupilTarget * 0.85, raPupilTarget * 1.12, raEyeShiftedNorm );
diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 0.05, raPupilDark * raEyeIrisMask );

float raLimbalBand = exp( -pow2( ( raEyeShiftedNorm - 0.94 ) / 0.11 ) );
diffuseColor.rgb *= 1.0 - raLimbalBand * uEyeLimbalStrength * 0.55;

float raScleraMask = smoothstep( 1.04, 1.32, raEyeNormR );
if ( uEyeVeinStrength > 1e-4 && raScleraMask > 1e-3 ) {
  float raAngle = atan( raEyeRawDelta.y, raEyeRawDelta.x );
  float raWave1 = raEyeNoise( vec2( raAngle * 6.5, raEyeNormR * 5.0 ) );
  float raWave2 = raEyeNoise( vec2( raAngle * 15.0 + raWave1 * 2.2, raEyeNormR * 11.0 ) );
  float raVein = smoothstep( 0.72, 0.9, raWave2 ) * smoothstep( 0.45, 0.9, raWave1 );
  float raOuterCorner = smoothstep( 1.05, 1.85, raEyeNormR );
  vec3 raVeinColor = vec3( 0.72, 0.24, 0.22 );
  diffuseColor.rgb = mix( diffuseColor.rgb, raVeinColor, raVein * raOuterCorner * raScleraMask * uEyeVeinStrength );
}

float raLowerEdge = smoothstep( -uEyeIrisRadius * 1.35, -uEyeIrisRadius * 0.85, raEyeRawDelta.y )
  * ( 1.0 - smoothstep( -uEyeIrisRadius * 0.85, -uEyeIrisRadius * 0.45, raEyeRawDelta.y ) );
raEyeTearMask = raLowerEdge * ( 1.0 - smoothstep( uEyeIrisRadius * 0.4, uEyeIrisRadius * 1.7, abs( raEyeRawDelta.x ) ) );

float raBlinkWeight = uEyeSide > 0.5
  ? uEyeBlinkLeft
  : ( uEyeSide < -0.5 ? uEyeBlinkRight : ( vEyeLocalPos.x >= 0.0 ? uEyeBlinkLeft : uEyeBlinkRight ) );
float raLidHeight = saturate( ( raEyeRawDelta.y / max( uEyeIrisRadius, 1e-4 ) ) * 0.55 + 0.35 );
float raLidCover = smoothstep( 0.52 - raBlinkWeight * 0.75, 1.05 - raBlinkWeight * 0.45, raLidHeight );
raEyeBlinkAo = 1.0 - raLidCover * uEyeBlinkAoStrength * ( 0.24 + 0.76 * raBlinkWeight );
`;

const EYE_LIGHTS_PARS_PATCH = `
#include <lights_physical_pars_fragment>
#undef RE_Direct
void RE_Direct_Eyes(
  const in IncidentLight directLight,
  const in vec3 geometryPosition,
  const in vec3 geometryNormal,
  const in vec3 geometryViewDir,
  const in vec3 geometryClearcoatNormal,
  const in PhysicalMaterial material,
  inout ReflectedLight reflectedLight
) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  if ( raEyeIrisMask > 0.01 && uEyeCausticStrength > 1e-4 ) {
    vec2 lightTan = vec2( dot( directLight.direction, raEyeTangentU ), dot( directLight.direction, raEyeTangentV ) );
    float lightLen = length( lightTan );
    vec2 lightDir2 = lightLen > 1e-4 ? lightTan / lightLen : vec2( 0.0 );
    float deltaLen = length( raEyeIrisDelta );
    vec2 irisDir2 = deltaLen > 1e-4 ? raEyeIrisDelta / deltaLen : vec2( 0.0, 1.0 );
    float oppositeFocus = saturate( dot( -lightDir2, irisDir2 ) );
    float ringFocus = smoothstep( 0.28, 0.82, deltaLen ) * ( 1.0 - smoothstep( 0.82, 1.0, deltaLen ) );
    float lightFront = saturate( dot( geometryNormal, directLight.direction ) * 0.75 + 0.25 );
    float caustic = pow( max( oppositeFocus, 0.0 ), 2.5 ) * ringFocus * lightFront * uEyeCausticStrength;
    reflectedLight.directDiffuse += directLight.color * material.diffuseContribution * caustic * 0.85 * raEyeIrisMask;
  }
  if ( raEyeTearMask > 0.01 && uEyeTearlineStrength > 1e-4 ) {
    vec3 tearN = normalize( geometryNormal + vec3( 0.0, 0.24, 0.0 ) );
    vec3 hSum = directLight.direction + geometryViewDir;
    float hLen = length( hSum );
    vec3 halfDir = hLen > 1e-5 ? hSum / hLen : tearN;
    float dotNH = saturate( dot( tearN, halfDir ) );
    float meniscus = pow( max( dotNH, 0.0 ), 180.0 ) * raEyeTearMask * uEyeTearlineStrength;
    reflectedLight.directSpecular += directLight.color * meniscus * 0.9;
  }
}
#define RE_Direct RE_Direct_Eyes
`;

const EYE_AOMAP_PATCH = `
#include <aomap_fragment>
reflectedLight.directDiffuse *= mix( 1.0, raEyeBlinkAo, 0.75 );
reflectedLight.indirectDiffuse *= raEyeBlinkAo;
reflectedLight.indirectSpecular *= mix( 1.0, raEyeBlinkAo, 0.85 );
#ifdef USE_CLEARCOAT
  clearcoatSpecularDirect *= mix( 1.0, raEyeBlinkAo, 0.7 );
  clearcoatSpecularIndirect *= raEyeBlinkAo;
#endif
`;

export function applyRealisticEyes(
  personOrMesh: THREE.Object3D | THREE.Material,
  opts: RealisticEyesOptions = {},
): RealisticEyesHandle {
  const entries: { material: THREE.MeshStandardMaterial; side: number; mesh?: THREE.Mesh }[] = [];
  const seen = new Set<THREE.MeshStandardMaterial>();
  let detected: IrisDetectionResult = { center: [0.5, 0.5], radius: 0.19, detected: false };

  if (personOrMesh instanceof THREE.Material) {
    if (personOrMesh instanceof THREE.MeshStandardMaterial) {
      entries.push({ material: personOrMesh, side: 0 });
    }
  } else if (personOrMesh instanceof THREE.Mesh && personOrMesh.children.length === 0) {
    detected = detectIrisCenter(personOrMesh);
    const mats = Array.isArray(personOrMesh.material)
      ? personOrMesh.material
      : [personOrMesh.material];
    const side = detectEyeSide(personOrMesh);
    for (const mat of mats) {
      if (mat instanceof THREE.MeshStandardMaterial && !seen.has(mat)) {
        seen.add(mat);
        entries.push({ material: mat, side, mesh: personOrMesh });
      }
    }
  } else {
    personOrMesh.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const side = detectEyeSide(obj);
      for (const mat of mats) {
        if (mat instanceof THREE.MeshStandardMaterial && isEyeMesh(obj, mat) && !seen.has(mat)) {
          seen.add(mat);
          if (!detected.detected) detected = detectIrisCenter(obj);
          entries.push({ material: mat, side, mesh: obj });
        }
      }
    });
  }

  const irisCenter: [number, number] = opts.irisCenter ?? detected.center;
  const irisRadius = clamp(opts.irisRadius ?? detected.radius, 0.04, 0.49);
  const initBlink = opts.blinkOcclusion;
  const initBlinkLeft = Array.isArray(initBlink) ? initBlink[0] : (initBlink ?? 0);
  const initBlinkRight = Array.isArray(initBlink) ? initBlink[1] : (initBlink ?? 0);

  const uniformBlocks: EyeUniformBlock[] = [];
  const detachers: (() => void)[] = [];

  for (const entry of entries) {
    const mat = entry.material;
    mat.alphaHash = false;
    mat.alphaToCoverage = false;
    mat.alphaTest = 0;

    const uniforms: EyeUniformBlock = {
      uEyeIrisCenter: { value: new THREE.Vector2(irisCenter[0], irisCenter[1]) },
      uEyeIrisRadius: { value: irisRadius },
      uEyeCorneaIor: { value: clamp(opts.corneaIor ?? 1.376, 1.05, 1.8) },
      uEyeChamberDepth: { value: clamp(opts.chamberDepth ?? 0.0025, 0, 0.015) },
      uEyePupilDilation: { value: clamp(opts.pupilDilation ?? 0.35, 0, 1) },
      uEyeLimbalStrength: { value: clamp(opts.limbalStrength ?? 0.65, 0, 1.5) },
      uEyeVeinStrength: { value: clamp(opts.veinStrength ?? 0.22, 0, 1) },
      uEyeCausticStrength: { value: clamp(opts.causticStrength ?? 0.55, 0, 2) },
      uEyeTearlineStrength: { value: clamp(opts.tearlineStrength ?? 0.6, 0, 2) },
      uEyeBlinkLeft: { value: clamp(initBlinkLeft, 0, 1) },
      uEyeBlinkRight: { value: clamp(initBlinkRight, 0, 1) },
      uEyeBlinkAoStrength: { value: clamp(opts.blinkAoStrength ?? 0.78, 0, 1) },
      uEyeSaccadeOffset: { value: new THREE.Vector2(0, 0) },
      uEyeSide: { value: entry.side },
    };
    uniformBlocks.push(uniforms);

    const detach = attachMaterialShaderHook(mat, "real-actor-eyes", "ra-eyes-v1", (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", EYE_VERTEX_PARS)
        .replace("#include <project_vertex>", EYE_VERTEX_PROJECT);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", EYE_FRAGMENT_PARS)
        .replace("#include <lights_physical_pars_fragment>", EYE_LIGHTS_PARS_PATCH)
        .replace("#include <map_fragment>", EYE_MAP_PATCH)
        .replace("#include <aomap_fragment>", EYE_AOMAP_PATCH);
    });
    detachers.push(detach);
  }

  const handle: RealisticEyesHandle = {
    materials: entries.map((e) => e.material),
    irisCenter,
    irisRadius,
    setPupilDilation(dilation: number) {
      const clamped = clamp(dilation, 0, 1);
      for (const u of uniformBlocks) u.uEyePupilDilation.value = clamped;
    },
    setBlinkOcclusion(leftBlink: number, rightBlink = leftBlink) {
      const l = clamp(leftBlink, 0, 1);
      const r = clamp(rightBlink, 0, 1);
      for (const u of uniformBlocks) {
        u.uEyeBlinkLeft.value = l;
        u.uEyeBlinkRight.value = r;
      }
    },
    setSaccade(t: number, saccadeOpts: EyeSaccadeOptions = {}) {
      if (!Number.isFinite(t)) return;
      const rate = clamp(saccadeOpts.rate ?? 1.4, 0.1, 10);
      const amp = clamp(saccadeOpts.amplitude ?? 0.008, 0, 0.05);
      const seed = Math.trunc(saccadeOpts.seed ?? 17);
      const phase = t * rate;
      const step = Math.floor(phase);
      const frac = phase - step;
      const blend = Math.min(1, frac / 0.12);
      const smooth = blend * blend * (3 - 2 * blend);
      const prevX = (pcgUint(step * 2 + seed) / 4294967296 - 0.5) * 2;
      const prevY = (pcgUint(step * 2 + 1 + seed) / 4294967296 - 0.5) * 2;
      const nextX = (pcgUint((step + 1) * 2 + seed) / 4294967296 - 0.5) * 2;
      const nextY = (pcgUint((step + 1) * 2 + 1 + seed) / 4294967296 - 0.5) * 2;
      const sx = (prevX + (nextX - prevX) * smooth) * amp;
      const sy = (prevY + (nextY - prevY) * smooth) * amp * 0.65;
      for (const u of uniformBlocks) {
        u.uEyeSaccadeOffset.value.set(sx, sy);
      }
    },
    dispose() {
      for (const detach of detachers) detach();
      detachers.length = 0;
      if (
        personOrMesh instanceof THREE.Object3D &&
        personOrMesh.userData[EYE_HANDLE_USERDATA_KEY] === handle
      ) {
        delete personOrMesh.userData[EYE_HANDLE_USERDATA_KEY];
      }
    },
  };

  if (personOrMesh instanceof THREE.Object3D) {
    personOrMesh.userData[EYE_HANDLE_USERDATA_KEY] = handle;
  }

  return handle;
}
