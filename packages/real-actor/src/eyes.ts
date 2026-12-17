import * as THREE from "three";

import { isolateSharedMaterials, releaseIsolatedMaterials } from "./person";
import {
  attachMaterialShaderHook,
  closeUnsharedBitmap,
  createDefaultCanvas,
  isPersistentTexture,
  markPersistentTexture,
  stripMaterialShaderHook,
} from "./skin";

export const EYE_HANDLE_USERDATA_KEY = "realActorEyes";
export const DEFAULT_EYE_SOCKET_DEPTH = 0.022;

export interface EyeLidBevelOptions {
  color?: THREE.ColorRepresentation;
  thickness?: number;
  depth?: number;
  waterlineGloss?: number;
  radius?: number;
}

export interface EyeUpperLashCardsOptions {
  color?: THREE.ColorRepresentation;
  count?: number;
  length?: number;
  curl?: number;
  radius?: number;
}

export interface EyeShapedCutoutOptions {
  socketDepth?: number;
  halfWidth?: number;
  upperHeight?: number;
  lowerDepth?: number;
  cornerHeight?: number;
  cornerExponent?: number;
  uv?: readonly [number, number];
  headPattern?: RegExp;
  socketCenter?: readonly [number, number, number];
}

export interface EyeUpperLidShadowOptions {
  strength?: number;
  bandHeight?: number;
  sharpness?: number;
}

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
  upperLidShadowBand?: boolean | number | EyeUpperLidShadowOptions;
  lidBevel?: boolean | EyeLidBevelOptions;
  upperLashCards?: boolean | EyeUpperLashCardsOptions;
  shapedCutout?: boolean | EyeShapedCutoutOptions;
  bonePrefix?: string;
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
  uEyeUpperShadowStrength: { value: number };
  uEyeUpperShadowHeight: { value: number };
  uEyeUpperShadowSharpness: { value: number };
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
uniform float uEyeUpperShadowStrength;
uniform float uEyeUpperShadowHeight;
uniform float uEyeUpperShadowSharpness;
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
if ( uEyeUpperShadowStrength > 1e-4 ) {
  float raUpperNormY = raEyeRawDelta.y / max( uEyeIrisRadius, 1e-4 );
  float raUpperEdge = mix( 0.62 - uEyeUpperShadowHeight, -0.35, raBlinkWeight );
  float raUpperBand = smoothstep( raUpperEdge - uEyeUpperShadowSharpness, raUpperEdge + uEyeUpperShadowSharpness * 0.6, raUpperNormY );
  raEyeBlinkAo = min( raEyeBlinkAo, 1.0 - raUpperBand * saturate( uEyeUpperShadowStrength ) );
}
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

interface EyeMaterialRecord {
  uniforms: EyeUniformBlock;
  irisCenter: [number, number];
  irisRadius: number;
  side: number;
}

interface EyeSocketUpgradeSpec {
  opts: Pick<RealisticEyesOptions, "lidBevel" | "upperLashCards" | "shapedCutout" | "bonePrefix">;
  initBlinkLeft: number;
  initBlinkRight: number;
}

const REALISTIC_EYES_HANDLES = new WeakMap<THREE.Object3D, RealisticEyesHandle>();
const EYE_MATERIAL_ENTRIES = new WeakMap<THREE.MeshStandardMaterial, EyeMaterialRecord>();
const EYE_SOCKET_UPGRADE_SPECS = new WeakMap<THREE.Object3D, EyeSocketUpgradeSpec>();

function mountSocketUpgrades(
  person: THREE.Object3D,
  spec: EyeSocketUpgradeSpec,
): { disposers: (() => void)[]; onBlink: (leftBlink: number, rightBlink: number) => void } {
  const disposers: (() => void)[] = [];
  const sideBlinkTargets: { left: ((b: number) => void)[]; right: ((b: number) => void)[] } = {
    left: [],
    right: [],
  };
  const { opts, initBlinkLeft, initBlinkRight } = spec;

  const staleAnchors: THREE.Object3D[] = [];
  person.traverse((obj) => {
    if (obj.name === "LeftEyeSocketUpgrades" || obj.name === "RightEyeSocketUpgrades") {
      staleAnchors.push(obj);
    }
  });
  for (const stale of staleAnchors) stale.removeFromParent();

  person.updateMatrixWorld(true);
  if (opts.shapedCutout) {
    const cutoutOpts = typeof opts.shapedCutout === "object" ? opts.shapedCutout : {};
    const headPat = cutoutOpts.headPattern ?? /_head$|head|basemesh/i;
    const headMesh = findHeadMesh(person, headPat);
    if (headMesh) {
      disposers.push(attachShapedEyeCutout(headMesh, cutoutOpts));
    }
  }

  if (opts.lidBevel || opts.upperLashCards) {
    const prefix = opts.bonePrefix ?? "mixamorig";
    const leftEyeBone = findEyeBone(person, "Left", prefix);
    const rightEyeBone = findEyeBone(person, "Right", prefix);
    const headBone = findHeadBone(person, prefix);
    const eyeMeshList = collectEyeMeshes(person);
    const eyeCenters =
      !leftEyeBone || !rightEyeBone
        ? computeEyeMeshSideCenters(person, eyeMeshList)
        : {};

    const personFwd = new THREE.Vector3(0, 0, 1).transformDirection(person.matrixWorld).normalize();
    const personUpRaw = new THREE.Vector3(0, 1, 0).transformDirection(person.matrixWorld).normalize();
    const personRight = new THREE.Vector3().crossVectors(personUpRaw, personFwd).normalize();
    const personUp = new THREE.Vector3().crossVectors(personFwd, personRight).normalize();
    const worldBasis = new THREE.Matrix4().makeBasis(personRight, personUp, personFwd);
    const worldQuat = new THREE.Quaternion().setFromRotationMatrix(worldBasis);
    const unitScale = new THREE.Vector3(1, 1, 1);

    const attachToSide = (side: "Left" | "Right") => {
      const bone = side === "Left" ? leftEyeBone : rightEyeBone;
      const host = bone ?? headBone ?? person;
      const anchor = new THREE.Group();
      anchor.name = `${side}EyeSocketUpgrades`;

      const worldPos = new THREE.Vector3();
      if (bone) {
        bone.getWorldPosition(worldPos);
      } else if (eyeCenters[side]) {
        worldPos.copy(eyeCenters[side]!);
      } else if (headBone) {
        headBone.getWorldPosition(worldPos);
        const sign = side === "Left" ? 1 : -1;
        worldPos
          .addScaledVector(personRight, sign * 0.032)
          .addScaledVector(personUp, 0.05)
          .addScaledVector(personFwd, 0.08);
      } else {
        person.getWorldPosition(worldPos);
        const sign = side === "Left" ? 1 : -1;
        worldPos
          .addScaledVector(personRight, sign * 0.032)
          .addScaledVector(personUp, 1.62)
          .addScaledVector(personFwd, 0.08);
      }

      host.updateWorldMatrix(true, false);
      const desiredWorld = new THREE.Matrix4().compose(worldPos, worldQuat, unitScale);
      const invHost = new THREE.Matrix4().copy(host.matrixWorld).invert();
      invHost.multiply(desiredWorld).decompose(anchor.position, anchor.quaternion, anchor.scale);

      host.add(anchor);
      disposers.push(() => anchor.removeFromParent());

      if (opts.lidBevel) {
        const bevelOpts = typeof opts.lidBevel === "object" ? opts.lidBevel : {};
        const bevel = buildEyeLidBevelRibbon(bevelOpts);
        anchor.add(bevel.group);
        disposers.push(() => bevel.dispose());
        (side === "Left" ? sideBlinkTargets.left : sideBlinkTargets.right).push(bevel.setBlink);
        bevel.setBlink(side === "Left" ? initBlinkLeft : initBlinkRight);
      }

      if (opts.upperLashCards) {
        const lashOpts = typeof opts.upperLashCards === "object" ? opts.upperLashCards : {};
        const lashes = buildUpperLashCards(lashOpts);
        anchor.add(lashes.group);
        disposers.push(() => lashes.dispose());
        (side === "Left" ? sideBlinkTargets.left : sideBlinkTargets.right).push(lashes.setBlink);
        lashes.setBlink(side === "Left" ? initBlinkLeft : initBlinkRight);
      }
    };

    if (leftEyeBone || eyeCenters.Left) attachToSide("Left");
    if (rightEyeBone || eyeCenters.Right) attachToSide("Right");
    if (!leftEyeBone && !rightEyeBone && !eyeCenters.Left && !eyeCenters.Right) {
      attachToSide("Left");
      attachToSide("Right");
    }
  }

  return {
    disposers,
    onBlink: (leftBlink, rightBlink) => {
      for (const fn of sideBlinkTargets.left) fn(leftBlink);
      for (const fn of sideBlinkTargets.right) fn(rightBlink);
    },
  };
}

function attachEyeHook(
  mat: THREE.MeshStandardMaterial,
  uniforms: EyeUniformBlock,
): () => void {
  return attachMaterialShaderHook(mat, "real-actor-eyes", "ra-eyes-v1", (shader) => {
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
}

function cloneEyeUniformBlock(src: EyeUniformBlock): EyeUniformBlock {
  return {
    uEyeIrisCenter: { value: src.uEyeIrisCenter.value.clone() },
    uEyeIrisRadius: { value: src.uEyeIrisRadius.value },
    uEyeCorneaIor: { value: src.uEyeCorneaIor.value },
    uEyeChamberDepth: { value: src.uEyeChamberDepth.value },
    uEyePupilDilation: { value: src.uEyePupilDilation.value },
    uEyeLimbalStrength: { value: src.uEyeLimbalStrength.value },
    uEyeVeinStrength: { value: src.uEyeVeinStrength.value },
    uEyeCausticStrength: { value: src.uEyeCausticStrength.value },
    uEyeTearlineStrength: { value: src.uEyeTearlineStrength.value },
    uEyeBlinkLeft: { value: src.uEyeBlinkLeft.value },
    uEyeBlinkRight: { value: src.uEyeBlinkRight.value },
    uEyeBlinkAoStrength: { value: src.uEyeBlinkAoStrength.value },
    uEyeUpperShadowStrength: { value: src.uEyeUpperShadowStrength.value },
    uEyeUpperShadowHeight: { value: src.uEyeUpperShadowHeight.value },
    uEyeUpperShadowSharpness: { value: src.uEyeUpperShadowSharpness.value },
    uEyeSaccadeOffset: { value: src.uEyeSaccadeOffset.value.clone() },
    uEyeSide: { value: src.uEyeSide.value },
  };
}

function resolveUpperShadowBand(
  opt: RealisticEyesOptions["upperLidShadowBand"],
): { strength: number; bandHeight: number; sharpness: number } {
  if (!opt) return { strength: 0, bandHeight: 0.38, sharpness: 0.42 };
  if (opt === true) return { strength: 0.62, bandHeight: 0.38, sharpness: 0.42 };
  if (typeof opt === "number") {
    return { strength: clamp(opt, 0, 1.5), bandHeight: 0.38, sharpness: 0.42 };
  }
  return {
    strength: clamp(opt.strength ?? 0.62, 0, 1.5),
    bandHeight: clamp(opt.bandHeight ?? 0.38, 0.05, 1.2),
    sharpness: clamp(opt.sharpness ?? 0.42, 0.05, 1.2),
  };
}

export function evaluateAlmondEyeAperture(
  nxRaw: number,
  opts: EyeShapedCutoutOptions = {},
): { upper: number; lower: number } {
  const nx = clamp(Math.abs(nxRaw), 0, 1);
  const exp = clamp(opts.cornerExponent ?? 0.72, 0.25, 2);
  const upperHeight = clamp(opts.upperHeight ?? 0.024, 0.002, 0.2);
  const lowerDepth = clamp(opts.lowerDepth ?? 0.018, 0.002, 0.2);
  const cornerHeight = clamp(opts.cornerHeight ?? 0.001, -0.05, 0.05);
  const t = Math.pow(nx, exp);
  return {
    upper: upperHeight + (cornerHeight - upperHeight) * t,
    lower: -lowerDepth + (cornerHeight + lowerDepth) * t,
  };
}

export function isInsideAlmondEyeCutout(
  dx: number,
  dy: number,
  opts: EyeShapedCutoutOptions = {},
): boolean {
  const halfWidth = clamp(opts.halfWidth ?? 0.048, 0.005, 0.25);
  if (Math.abs(dx) > halfWidth) return false;
  const { upper, lower } = evaluateAlmondEyeAperture(Math.abs(dx) / halfWidth, opts);
  return dy <= upper && dy >= lower;
}

export interface EyeLidBevelRibbonHandle {
  readonly group: THREE.Group;
  setBlink(blink: number): void;
  dispose(): void;
}

export function buildEyeLidBevelRibbon(
  opts: EyeLidBevelOptions = {},
): EyeLidBevelRibbonHandle {
  const radius = clamp(opts.radius ?? 0.0125, 0.004, 0.06);
  const thickness = clamp(opts.thickness ?? 0.0022, 0.0005, 0.012);
  const depth = clamp(opts.depth ?? DEFAULT_EYE_SOCKET_DEPTH, 0.004, 0.05);
  const waterlineGloss = clamp(opts.waterlineGloss ?? 0.82, 0, 1);
  const skinCol = new THREE.Color(opts.color ?? "#8c644c");
  const contactCol = new THREE.Color("#160b08");
  const waterlineCol = skinCol.clone().lerp(new THREE.Color("#b46a64"), 0.42);

  const buildRibbonGeo = (isUpper: boolean) => {
    const segU = 20;
    const segV = 4;
    const positions = new Float32Array((segU + 1) * (segV + 1) * 3);
    const colors = new Float32Array((segU + 1) * (segV + 1) * 3);
    const indices: number[] = [];
    const tmpCol = new THREE.Color();
    const halfSpan = radius * 1.08;
    const globeR = radius * 1.03;
    const sign = isUpper ? 1 : -1;

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const nx = Math.abs(u * 2 - 1);
      const x = (u * 2 - 1) * halfSpan;
      const arch = (1 - Math.pow(nx, 0.72)) * radius * (isUpper ? 0.56 : 0.44);
      const zFront = Math.sqrt(Math.max(0, globeR * globeR - x * x)) + thickness * 0.45;
      const zBack = zFront - Math.min(depth * 0.45, radius * 0.85);

      for (let iv = 0; iv <= segV; iv++) {
        const v = iv / segV;
        const idx = iu * (segV + 1) + iv;
        const y = sign * (arch + thickness * (1 - v) * 0.85);
        const z = THREE.MathUtils.lerp(zFront, zBack, v);
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = z;

        const base = isUpper ? skinCol : waterlineCol;
        tmpCol.lerpColors(contactCol, base, THREE.MathUtils.smoothstep(v, 0, 0.45));
        colors[idx * 3] = tmpCol.r;
        colors[idx * 3 + 1] = tmpCol.g;
        colors[idx * 3 + 2] = tmpCol.b;
      }
    }

    for (let iu = 0; iu < segU; iu++) {
      for (let iv = 0; iv < segV; iv++) {
        const a = iu * (segV + 1) + iv;
        const b = a + (segV + 1);
        const c = a + 1;
        const d = b + 1;
        indices.push(a, b, c, c, b, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  };

  const upperGeo = buildRibbonGeo(true);
  const lowerGeo = buildRibbonGeo(false);
  const upperMat = new THREE.MeshStandardMaterial({
    name: "EyelidBevelUpper",
    vertexColors: true,
    roughness: 0.68,
    side: THREE.DoubleSide,
  });
  const lowerMat = new THREE.MeshStandardMaterial({
    name: "EyelidBevelLowerWaterline",
    vertexColors: true,
    roughness: clamp(1 - waterlineGloss * 0.85, 0.08, 0.55),
    side: THREE.DoubleSide,
  });

  const upperMesh = new THREE.Mesh(upperGeo, upperMat);
  upperMesh.name = "UpperLidBevelRibbon";
  const lowerMesh = new THREE.Mesh(lowerGeo, lowerMat);
  lowerMesh.name = "LowerLidBevelRibbon";

  const group = new THREE.Group();
  group.name = "EyeLidBevelGroup";
  group.add(upperMesh, lowerMesh);

  const setBlink = (blink: number) => {
    const b = clamp(blink, 0, 1);
    upperMesh.rotation.x = THREE.MathUtils.lerp(-0.18, 0.46, b);
    lowerMesh.rotation.x = THREE.MathUtils.lerp(0.06, -0.14, b);
  };
  setBlink(0);

  return {
    group,
    setBlink,
    dispose() {
      group.removeFromParent();
      upperGeo.dispose();
      lowerGeo.dispose();
      upperMat.dispose();
      lowerMat.dispose();
    },
  };
}

export interface UpperLashCardsHandle {
  readonly group: THREE.Group;
  readonly mesh: THREE.Mesh;
  setBlink(blink: number): void;
  dispose(): void;
}

export function buildUpperLashCards(
  opts: EyeUpperLashCardsOptions = {},
): UpperLashCardsHandle {
  const count = Math.max(4, Math.min(48, Math.round(opts.count ?? 16)));
  const radius = clamp(opts.radius ?? 0.0128, 0.004, 0.06);
  const lashLen = clamp(opts.length ?? 0.0065, 0.001, 0.025);
  const curl = clamp(opts.curl ?? 0.55, 0, 1.5);
  const halfSpan = radius * 1.02;

  const positions = new Float32Array(count * 4 * 3);
  const uvs = new Float32Array(count * 4 * 2);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const u = count > 1 ? i / (count - 1) : 0.5;
    const nx = Math.abs(u * 2 - 1);
    const x = (u * 2 - 1) * halfSpan;
    const archY = (1 - Math.pow(nx, 0.72)) * radius * 0.54;
    const zBase = Math.sqrt(Math.max(0, radius * radius - x * x)) + 0.0012;
    const halfW = (halfSpan / count) * 0.82;
    const len = lashLen * (0.65 + 0.35 * (1 - nx * nx));
    const splayX = (u * 2 - 1) * len * 0.32;
    const tipY = archY + len * (0.68 + curl * 0.25);
    const tipZ = zBase + len * (0.62 - curl * 0.22);

    const vBase = i * 4;
    positions.set([
      x - halfW, archY, zBase,
      x + halfW, archY, zBase,
      x + splayX - halfW * 0.25, tipY, tipZ,
      x + splayX + halfW * 0.25, tipY, tipZ,
    ], vBase * 3);
    uvs.set([0, 0, 1, 0, 0.2, 1, 0.8, 1], vBase * 2);
    indices.push(vBase, vBase + 1, vBase + 2, vBase + 2, vBase + 1, vBase + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    name: "UpperLashCards",
    color: new THREE.Color(opts.color ?? "#17110e"),
    roughness: 0.72,
    metalness: 0,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "UpperLashes";
  const group = new THREE.Group();
  group.name = "UpperLashCardsGroup";
  group.add(mesh);

  const setBlink = (blink: number) => {
    const b = clamp(blink, 0, 1);
    mesh.rotation.x = THREE.MathUtils.lerp(-0.14, 0.52, b);
  };
  setBlink(0);

  return {
    group,
    mesh,
    setBlink,
    dispose() {
      group.removeFromParent();
      geo.dispose();
      mat.dispose();
    },
  };
}

export function attachShapedEyeCutout(
  headMesh: THREE.Mesh,
  opts: EyeShapedCutoutOptions = {},
): () => void {
  if (!headMesh.geometry.getAttribute("uv")) return () => {};
  const headPattern = opts.headPattern ?? /_head$|head|basemesh/i;
  const headMats = Array.isArray(headMesh.material) ? headMesh.material : [headMesh.material];
  const hasHeadMatMatch = headMats.some((m) => headPattern.test(m.name));
  const { materials, bindings, clonedMap, owner } = isolateSharedMaterials(
    headMesh,
    (mesh, mat): mat is THREE.Material =>
      hasHeadMatMatch ? headPattern.test(mat.name) : mesh === headMesh,
  );

  const uvCoord = opts.uv ?? ROCKETBOX_PUPIL_UV;
  const halfWidth = clamp(opts.halfWidth ?? 0.048, 0.005, 0.25);
  const upperHeight = clamp(opts.upperHeight ?? 0.024, 0.002, 0.2);
  const lowerDepth = clamp(opts.lowerDepth ?? 0.018, 0.002, 0.2);
  const cornerHeight = clamp(opts.cornerHeight ?? 0.001, -0.05, 0.05);
  const cornerExponent = clamp(opts.cornerExponent ?? 0.72, 0.25, 2);
  const socketDepth = clamp(opts.socketDepth ?? DEFAULT_EYE_SOCKET_DEPTH, 0.002, 0.08);
  headMesh.updateWorldMatrix(true, false);
  if (headMesh instanceof THREE.SkinnedMesh) {
    headMesh.updateMatrixWorld(true);
  }
  let geomToMeters = 1;
  if (headMesh instanceof THREE.SkinnedMesh && headMesh.skeleton?.bones.length) {
    const bones = headMesh.skeleton.bones;
    let refIdx = bones.findIndex((b) => /head/i.test(b.name));
    if (refIdx < 0) refIdx = 0;
    const bone = bones[refIdx];
    const inv = headMesh.skeleton.boneInverses[refIdx];
    if (bone && inv) {
      bone.updateWorldMatrix(true, false);
      const mSkin = new THREE.Matrix4()
        .multiplyMatrices(headMesh.matrixWorld, headMesh.bindMatrixInverse)
        .multiply(bone.matrixWorld)
        .multiply(inv)
        .multiply(headMesh.bindMatrix);
      const s = Math.cbrt(Math.abs(mSkin.determinant()));
      if (Number.isFinite(s) && s > 1e-5) geomToMeters = s;
    }
  } else {
    const s = Math.cbrt(Math.abs(headMesh.matrixWorld.determinant()));
    if (Number.isFinite(s) && s > 1e-5) geomToMeters = s;
  }
  const socketDepthLocal = socketDepth / geomToMeters;
  let socketCenterVec = opts.socketCenter
    ? new THREE.Vector3(opts.socketCenter[0], opts.socketCenter[1], opts.socketCenter[2])
    : undefined;
  if (!socketCenterVec) {
    const posAttr = headMesh.geometry.getAttribute("position");
    const uvAttr = headMesh.geometry.getAttribute("uv");
    if (posAttr && uvAttr && posAttr.count > 0 && uvAttr.count > 0) {
      const count = Math.min(posAttr.count, uvAttr.count);
      let bestDistSq = Infinity;
      let bestIdx = -1;
      for (let i = 0; i < count; i++) {
        const du = uvAttr.getX(i) - uvCoord[0];
        const dv = uvAttr.getY(i) - uvCoord[1];
        const d2 = du * du + dv * dv;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
      if (bestIdx >= 0) {
        socketCenterVec = new THREE.Vector3().fromBufferAttribute(posAttr, bestIdx);
      }
    }
  }
  const hasCenter = socketCenterVec !== undefined;
  const socketCenter = socketCenterVec ?? new THREE.Vector3();

  const cacheKey = "ra-eye-shaped-cutout-v2";

  const detachers: (() => void)[] = [];
  for (const mat of materials) {
    detachers.push(
      attachMaterialShaderHook(mat, "ra-eye-shaped-cutout", cacheKey, (shader) => {
        shader.uniforms.uEyeCutoutCenterUv = { value: new THREE.Vector2(uvCoord[0], uvCoord[1]) };
        shader.uniforms.uEyeCutoutHalfWidth = { value: halfWidth };
        shader.uniforms.uEyeCutoutUpperHeight = { value: upperHeight };
        shader.uniforms.uEyeCutoutLowerDepth = { value: lowerDepth };
        shader.uniforms.uEyeCutoutCornerHeight = { value: cornerHeight };
        shader.uniforms.uEyeCutoutCornerExp = { value: cornerExponent };
        shader.uniforms.uEyeCutoutSocketDepth = { value: socketDepthLocal };
        shader.uniforms.uEyeCutoutSocketCenter = { value: socketCenter };
        shader.uniforms.uEyeCutoutUseDepth = { value: hasCenter ? 1 : 0 };

        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec2 vRaEyeCutoutUv;\nvarying vec3 vRaEyeCutoutPos;")
          .replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\nvRaEyeCutoutUv = uv;\nvRaEyeCutoutPos = position;",
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            `#include <common>
uniform vec2 uEyeCutoutCenterUv;
uniform float uEyeCutoutHalfWidth;
uniform float uEyeCutoutUpperHeight;
uniform float uEyeCutoutLowerDepth;
uniform float uEyeCutoutCornerHeight;
uniform float uEyeCutoutCornerExp;
uniform float uEyeCutoutSocketDepth;
uniform vec3 uEyeCutoutSocketCenter;
uniform float uEyeCutoutUseDepth;
varying vec2 vRaEyeCutoutUv;
varying vec3 vRaEyeCutoutPos;`,
          )
          .replace(
            "#include <clipping_planes_fragment>",
            `#include <clipping_planes_fragment>
{
  vec2 raCutD = vRaEyeCutoutUv - uEyeCutoutCenterUv;
  float raCutAx = abs( raCutD.x );
  if ( raCutAx <= uEyeCutoutHalfWidth ) {
    float raCutNx = clamp( raCutAx / max( uEyeCutoutHalfWidth, 1e-5 ), 0.0, 1.0 );
    float raCutT = pow( max( raCutNx, 1e-6 ), uEyeCutoutCornerExp );
    float raCutUpper = mix( uEyeCutoutUpperHeight, uEyeCutoutCornerHeight, raCutT );
    float raCutLower = mix( -uEyeCutoutLowerDepth, uEyeCutoutCornerHeight, raCutT );
    bool raCutDepthOk = uEyeCutoutUseDepth < 0.5 || abs( vRaEyeCutoutPos.z - uEyeCutoutSocketCenter.z ) <= uEyeCutoutSocketDepth;
    if ( raCutD.y <= raCutUpper && raCutD.y >= raCutLower && raCutDepthOk ) discard;
  }
}`,
          );
      }),
    );
  }

  return () => {
    releaseIsolatedMaterials(
      bindings,
      clonedMap,
      () => {
        for (const detach of detachers) detach();
        detachers.length = 0;
      },
      owner,
    );
  };
}

function createEyesHandle(
  materials: THREE.MeshStandardMaterial[],
  uniformBlocks: EyeUniformBlock[],
  irisCenter: [number, number],
  irisRadius: number,
  onDispose: () => void,
  onBlink?: (leftBlink: number, rightBlink: number) => void,
): RealisticEyesHandle {
  return {
    materials,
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
      onBlink?.(l, r);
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
    dispose: onDispose,
  };
}

export function getRealisticEyesHandle(
  target: THREE.Object3D,
): RealisticEyesHandle | undefined {
  const direct = REALISTIC_EYES_HANDLES.get(target);
  if (direct) return direct;
  const materials: THREE.MeshStandardMaterial[] = [];
  const uniformBlocks: EyeUniformBlock[] = [];
  const seen = new Set<THREE.MeshStandardMaterial>();
  let irisCenter: [number, number] = [0.5, 0.5];
  let irisRadius = 0.19;
  let foundFirst = false;

  const visitMat = (m: THREE.Material) => {
    if (!(m instanceof THREE.MeshStandardMaterial) || seen.has(m)) return;
    const rec = EYE_MATERIAL_ENTRIES.get(m);
    if (!rec) return;
    seen.add(m);
    materials.push(m);
    uniformBlocks.push(rec.uniforms);
    if (!foundFirst) {
      irisCenter = [rec.irisCenter[0], rec.irisCenter[1]];
      irisRadius = rec.irisRadius;
      foundFirst = true;
    }
  };

  if (target instanceof THREE.Mesh && target.children.length === 0) {
    const mats = Array.isArray(target.material) ? target.material : [target.material];
    for (const m of mats) visitMat(m);
  } else {
    target.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) visitMat(m);
    });
  }

  if (materials.length === 0) return undefined;
  const handle = createEyesHandle(materials, uniformBlocks, irisCenter, irisRadius, () => {
    if (REALISTIC_EYES_HANDLES.get(target) === handle) {
      REALISTIC_EYES_HANDLES.delete(target);
    }
  });
  REALISTIC_EYES_HANDLES.set(target, handle);
  return handle;
}

export interface ClonedEyeMaterialEntry {
  material: THREE.MeshStandardMaterial;
  uniforms: EyeUniformBlock;
  detach: () => void;
  rec: EyeMaterialRecord;
}

export function hasEyeMaterialRecord(
  material: THREE.Material,
): material is THREE.MeshStandardMaterial {
  return material instanceof THREE.MeshStandardMaterial && EYE_MATERIAL_ENTRIES.has(material);
}

export function cloneEyeMaterial(
  srcMat: THREE.MeshStandardMaterial,
): ClonedEyeMaterialEntry | null {
  const srcRec = EYE_MATERIAL_ENTRIES.get(srcMat);
  if (!srcRec) return null;
  const clonedMat = srcMat.clone();
  stripMaterialShaderHook(clonedMat, "real-actor-eyes");
  const uniforms = cloneEyeUniformBlock(srcRec.uniforms);
  const detach = attachEyeHook(clonedMat, uniforms);
  const rec: EyeMaterialRecord = {
    uniforms,
    irisCenter: [srcRec.irisCenter[0], srcRec.irisCenter[1]],
    irisRadius: srcRec.irisRadius,
    side: srcRec.side,
  };
  EYE_MATERIAL_ENTRIES.set(clonedMat, rec);
  return { material: clonedMat, uniforms, detach, rec };
}

export function rebindSwappedEyesHandle(
  target: THREE.Object3D,
  activeMats: ReadonlySet<THREE.Material>,
  addedEntries: readonly ClonedEyeMaterialEntry[],
): RealisticEyesHandle | undefined {
  const existing = REALISTIC_EYES_HANDLES.get(target);
  const keptExistingMats = existing
    ? existing.materials.filter((m) => activeMats.has(m))
    : [];

  if (existing && keptExistingMats.length === 0) {
    existing.dispose();
  } else if (existing && addedEntries.length === 0 && keptExistingMats.length === existing.materials.length) {
    return existing;
  }

  const materials: THREE.MeshStandardMaterial[] = [];
  const uniformBlocks: EyeUniformBlock[] = [];
  let irisCenter: [number, number] = [0.5, 0.5];
  let irisRadius = 0.19;
  let hasIris = false;

  for (const m of keptExistingMats) {
    const rec = EYE_MATERIAL_ENTRIES.get(m);
    if (!rec) continue;
    materials.push(m);
    uniformBlocks.push(rec.uniforms);
    if (!hasIris) {
      irisCenter = [rec.irisCenter[0], rec.irisCenter[1]];
      irisRadius = rec.irisRadius;
      hasIris = true;
    }
  }
  for (const entry of addedEntries) {
    materials.push(entry.material);
    uniformBlocks.push(entry.uniforms);
    if (!hasIris) {
      irisCenter = [entry.rec.irisCenter[0], entry.rec.irisCenter[1]];
      irisRadius = entry.rec.irisRadius;
      hasIris = true;
    }
  }

  if (materials.length === 0) {
    if (REALISTIC_EYES_HANDLES.get(target)) REALISTIC_EYES_HANDLES.delete(target);
    return undefined;
  }

  const ownedEntries = addedEntries.slice();
  const prevHandle = keptExistingMats.length > 0 ? existing : undefined;
  const handle = createEyesHandle(materials, uniformBlocks, irisCenter, irisRadius, () => {
    for (const entry of ownedEntries) {
      entry.detach();
      if (EYE_MATERIAL_ENTRIES.get(entry.material) === entry.rec) {
        EYE_MATERIAL_ENTRIES.delete(entry.material);
      }
    }
    ownedEntries.length = 0;
    if (REALISTIC_EYES_HANDLES.get(target) === handle) {
      REALISTIC_EYES_HANDLES.delete(target);
    }
    prevHandle?.dispose();
  });
  REALISTIC_EYES_HANDLES.set(target, handle);
  return handle;
}

export function cloneRealisticEyes(
  source: THREE.Object3D,
  target: THREE.Object3D,
  opts: { cloneMaterials?: boolean } = {},
): RealisticEyesHandle | undefined {
  const srcHandle = REALISTIC_EYES_HANDLES.get(source);
  if (!srcHandle || srcHandle.materials.length === 0) return undefined;
  if (!opts.cloneMaterials) {
    return getRealisticEyesHandle(target);
  }
  const srcMatSet = new Set(srcHandle.materials);
  const clonedByOrig = new Map<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();
  const clonedEntries: ClonedEyeMaterialEntry[] = [];

  const mapMat = (m: THREE.Material): THREE.Material => {
    if (!(m instanceof THREE.MeshStandardMaterial) || !srcMatSet.has(m)) return m;
    const existing = clonedByOrig.get(m);
    if (existing) return existing;
    const entry = cloneEyeMaterial(m);
    if (!entry) return m;
    clonedByOrig.set(m, entry.material);
    clonedEntries.push(entry);
    return entry.material;
  };

  target.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.material = Array.isArray(obj.material) ? obj.material.map(mapMat) : mapMat(obj.material);
  });

  if (clonedEntries.length === 0) return undefined;
  const srcSpec = EYE_SOCKET_UPGRADE_SPECS.get(source);
  const cloneSpec: EyeSocketUpgradeSpec | undefined = srcSpec
    ? {
        opts: srcSpec.opts,
        initBlinkLeft: clonedEntries[0]!.uniforms.uEyeBlinkLeft.value,
        initBlinkRight: clonedEntries[0]!.uniforms.uEyeBlinkRight.value,
      }
    : undefined;
  const mountedUpgrades = cloneSpec ? mountSocketUpgrades(target, cloneSpec) : undefined;
  if (cloneSpec) EYE_SOCKET_UPGRADE_SPECS.set(target, cloneSpec);
  const handle = createEyesHandle(
    clonedEntries.map((e) => e.material),
    clonedEntries.map((e) => e.uniforms),
    [srcHandle.irisCenter[0], srcHandle.irisCenter[1]],
    srcHandle.irisRadius,
    () => {
      if (mountedUpgrades) {
        for (const fn of mountedUpgrades.disposers) fn();
        mountedUpgrades.disposers.length = 0;
      }
      for (const entry of clonedEntries) {
        entry.detach();
        if (EYE_MATERIAL_ENTRIES.get(entry.material) === entry.rec) {
          EYE_MATERIAL_ENTRIES.delete(entry.material);
        }
      }
      clonedEntries.length = 0;
      if (REALISTIC_EYES_HANDLES.get(target) === handle) {
        REALISTIC_EYES_HANDLES.delete(target);
      }
      EYE_SOCKET_UPGRADE_SPECS.delete(target);
    },
    mountedUpgrades?.onBlink,
  );
  REALISTIC_EYES_HANDLES.set(target, handle);
  return handle;
}

export function disposeRealisticEyesHandle(target: THREE.Object3D): void {
  REALISTIC_EYES_HANDLES.get(target)?.dispose();
}

export function applyRealisticEyes(
  personOrMesh: THREE.Object3D | THREE.Material,
  opts: RealisticEyesOptions = {},
): RealisticEyesHandle {
  if (personOrMesh instanceof THREE.Object3D) {
    REALISTIC_EYES_HANDLES.get(personOrMesh)?.dispose();
  }
  const directTarget =
    personOrMesh instanceof THREE.Material ||
    (personOrMesh instanceof THREE.Mesh && personOrMesh.children.length === 0);
  const { materials, meshes, bindings, clonedMap, owner } = isolateSharedMaterials(
    personOrMesh,
    (mesh, mat): mat is THREE.MeshStandardMaterial =>
      mat instanceof THREE.MeshStandardMaterial &&
      (directTarget || (mesh !== null && isEyeMesh(mesh, mat))),
  );
  const entries: { material: THREE.MeshStandardMaterial; side: number; mesh?: THREE.Mesh }[] = [];
  const seen = new Set<THREE.MeshStandardMaterial>();
  let detected: IrisDetectionResult = { center: [0.5, 0.5], radius: 0.19, detected: false };

  if (personOrMesh instanceof THREE.Material) {
    for (const mat of materials) {
      entries.push({ material: mat, side: 0 });
    }
  } else {
    for (const mesh of meshes) {
      if (!detected.detected) detected = detectIrisCenter(mesh);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const side = detectEyeSide(mesh);
      for (const mat of mats) {
        if (
          mat instanceof THREE.MeshStandardMaterial &&
          (directTarget || isEyeMesh(mesh, mat)) &&
          !seen.has(mat)
        ) {
          seen.add(mat);
          entries.push({ material: mat, side, mesh });
        }
      }
    }
  }

  const irisCenter: [number, number] = opts.irisCenter ?? detected.center;
  const irisRadius = clamp(opts.irisRadius ?? detected.radius, 0.04, 0.49);
  const initBlink = opts.blinkOcclusion;
  const initBlinkLeft = Array.isArray(initBlink) ? initBlink[0] : (initBlink ?? 0);
  const initBlinkRight = Array.isArray(initBlink) ? initBlink[1] : (initBlink ?? 0);
  const shadowBand = resolveUpperShadowBand(opts.upperLidShadowBand);

  const uniformBlocks: EyeUniformBlock[] = [];
  const detachers: (() => void)[] = [];
  const records: { mat: THREE.MeshStandardMaterial; rec: EyeMaterialRecord }[] = [];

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
      uEyeUpperShadowStrength: { value: shadowBand.strength },
      uEyeUpperShadowHeight: { value: shadowBand.bandHeight },
      uEyeUpperShadowSharpness: { value: shadowBand.sharpness },
      uEyeSaccadeOffset: { value: new THREE.Vector2(0, 0) },
      uEyeSide: { value: entry.side },
    };
    uniformBlocks.push(uniforms);
    const rec: EyeMaterialRecord = {
      uniforms,
      irisCenter: [irisCenter[0], irisCenter[1]],
      irisRadius,
      side: entry.side,
    };
    EYE_MATERIAL_ENTRIES.set(mat, rec);
    records.push({ mat, rec });
    detachers.push(attachEyeHook(mat, uniforms));
  }

  let upgradeDisposers: (() => void)[] = [];
  let onSocketBlink: ((leftBlink: number, rightBlink: number) => void) | undefined;

  if (personOrMesh instanceof THREE.Object3D) {
    const spec: EyeSocketUpgradeSpec = {
      opts: {
        lidBevel: opts.lidBevel,
        upperLashCards: opts.upperLashCards,
        shapedCutout: opts.shapedCutout,
        bonePrefix: opts.bonePrefix,
      },
      initBlinkLeft,
      initBlinkRight,
    };
    EYE_SOCKET_UPGRADE_SPECS.set(personOrMesh, spec);
    const mounted = mountSocketUpgrades(personOrMesh, spec);
    upgradeDisposers = mounted.disposers;
    onSocketBlink = mounted.onBlink;
  }

  const handle = createEyesHandle(
    entries.map((e) => e.material),
    uniformBlocks,
    irisCenter,
    irisRadius,
    () => {
      for (const fn of upgradeDisposers) fn();
      upgradeDisposers.length = 0;
      releaseIsolatedMaterials(
        bindings,
        clonedMap,
        () => {
          for (const detach of detachers) detach();
          detachers.length = 0;
        },
        owner,
      );
      for (const { mat, rec } of records) {
        if (EYE_MATERIAL_ENTRIES.get(mat) === rec) EYE_MATERIAL_ENTRIES.delete(mat);
      }
      if (personOrMesh instanceof THREE.Object3D) {
        if (REALISTIC_EYES_HANDLES.get(personOrMesh) === handle) {
          REALISTIC_EYES_HANDLES.delete(personOrMesh);
        }
        EYE_SOCKET_UPGRADE_SPECS.delete(personOrMesh);
      }
    },
    onSocketBlink,
  );

  if (personOrMesh instanceof THREE.Object3D) {
    REALISTIC_EYES_HANDLES.set(personOrMesh, handle);
  }

  return handle;
}

export const ROCKETBOX_PUPIL_UV = [0.263, 0.932] as const;

export interface PupilOfOptions {
  uv?: readonly [number, number];
  maxDistance?: number;
  bonePrefix?: string;
  headPattern?: RegExp;
}

function findEyeBone(
  person: THREE.Object3D,
  side: "Left" | "Right",
  bonePrefix = "mixamorig",
): THREE.Object3D | undefined {
  const prefixed = bonePrefix ? `${bonePrefix}${side}Eye` : `${side}Eye`;
  return person.getObjectByName(prefixed) ?? person.getObjectByName(`${side}Eye`);
}

function findHeadBone(
  person: THREE.Object3D,
  bonePrefix = "mixamorig",
): THREE.Object3D | undefined {
  const prefixed = bonePrefix ? `${bonePrefix}Head` : "Head";
  const direct = person.getObjectByName(prefixed) ?? person.getObjectByName("Head");
  if (direct) return direct;
  let fallback: THREE.Object3D | undefined;
  person.traverse((obj) => {
    if (!fallback && obj instanceof THREE.Bone && /head$/i.test(obj.name)) fallback = obj;
  });
  return fallback;
}

function vertexWorldAt(mesh: THREE.Mesh, idx: number, out: THREE.Vector3): THREE.Vector3 {
  if (mesh instanceof THREE.SkinnedMesh && mesh.skeleton) {
    mesh.getVertexPosition(idx, out);
  } else {
    const pos = mesh.geometry.getAttribute("position");
    out.fromBufferAttribute(pos, idx);
  }
  return mesh.localToWorld(out);
}

function findHeadMesh(person: THREE.Object3D, headPattern: RegExp): THREE.Mesh | undefined {
  let head: THREE.Mesh | undefined;
  person.traverse((obj) => {
    if (head || !(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    if (mats.some((m) => headPattern.test(m.name))) head = obj;
  });
  return head;
}

function collectEyeMeshes(person: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  person.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    if (mats.some((m) => isEyeMesh(obj, m))) meshes.push(obj);
  });
  return meshes;
}

function findPaintedPupilOnHead(
  head: THREE.Mesh,
  centre: THREE.Vector3,
  uvTarget: readonly [number, number],
): { point: THREE.Vector3; distance: number } | undefined {
  const uv = head.geometry.getAttribute("uv");
  const index = head.geometry.getIndex();
  if (!uv || !index) return undefined;

  const painted = new THREE.Vector3(uvTarget[0], uvTarget[1], 0);
  const share = new THREE.Vector3();
  const flat = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
  const tmp = new THREE.Vector3();

  let best: THREE.Vector3 | undefined;
  let bestDist = Infinity;
  for (let i = 0; i < index.count; i += 3) {
    const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)] as const;
    for (let k = 0; k < 3; k++) {
      flat[k]!.set(uv.getX(ids[k]!), uv.getY(ids[k]!), 0);
    }
    if (
      !THREE.Triangle.getBarycoord(painted, flat[0], flat[1], flat[2], share) ||
      Math.min(share.x, share.y, share.z) < 0
    ) {
      continue;
    }
    const at = new THREE.Vector3();
    for (let k = 0; k < 3; k++) {
      at.addScaledVector(vertexWorldAt(head, ids[k]!, tmp), share.getComponent(k));
    }
    const d = at.distanceTo(centre);
    if (d < bestDist) {
      bestDist = d;
      best = at;
    }
  }
  return best ? { point: best, distance: bestDist } : undefined;
}

function computeEyeMeshSideCenters(
  person: THREE.Object3D,
  eyeMeshes: readonly THREE.Mesh[],
): Partial<Record<"Left" | "Right", THREE.Vector3>> {
  const bounds: Record<"Left" | "Right", { min: THREE.Vector3; max: THREE.Vector3; count: number }> = {
    Left: {
      min: new THREE.Vector3(Infinity, Infinity, Infinity),
      max: new THREE.Vector3(-Infinity, -Infinity, -Infinity),
      count: 0,
    },
    Right: {
      min: new THREE.Vector3(Infinity, Infinity, Infinity),
      max: new THREE.Vector3(-Infinity, -Infinity, -Infinity),
      count: 0,
    },
  };
  const worldPos = new THREE.Vector3();
  const localPos = new THREE.Vector3();
  for (const mesh of eyeMeshes) {
    const pos = mesh.geometry.getAttribute("position");
    if (!pos) continue;
    for (let i = 0; i < pos.count; i++) {
      vertexWorldAt(mesh, i, worldPos);
      localPos.copy(worldPos);
      person.worldToLocal(localPos);
      const bucket = localPos.x >= 0 ? bounds.Left : bounds.Right;
      bucket.min.min(worldPos);
      bucket.max.max(worldPos);
      bucket.count++;
    }
  }
  const out: Partial<Record<"Left" | "Right", THREE.Vector3>> = {};
  if (bounds.Left.count > 0) out.Left = bounds.Left.min.add(bounds.Left.max).multiplyScalar(0.5);
  if (bounds.Right.count > 0) out.Right = bounds.Right.min.add(bounds.Right.max).multiplyScalar(0.5);
  return out;
}

export function pupilOf(
  person: THREE.Object3D,
  side: "Left" | "Right",
  opts: PupilOfOptions = {},
): THREE.Object3D {
  const eye = findEyeBone(person, side, opts.bonePrefix);
  const headBone = findHeadBone(person, opts.bonePrefix);
  const host = eye ?? headBone;
  if (!host) {
    throw new Error(`${person.name || "person"} has no ${side}Eye or Head bone`);
  }
  person.updateMatrixWorld(true);

  const markerKey = `raSwappedPupilMarker${side}`;
  const swappedMarker =
    eye?.userData[markerKey] ?? eye?.userData.raSwappedPupilMarker ?? headBone?.userData[markerKey];
  if (swappedMarker instanceof THREE.Object3D && swappedMarker.parent) {
    const marker = new THREE.Object3D();
    marker.name = `${person.name ? `${person.name}'s ` : ""}pupil`;
    const worldPos = swappedMarker.getWorldPosition(new THREE.Vector3());
    host.add(marker);
    marker.position.copy(host.worldToLocal(worldPos));
    return marker;
  }

  const headPattern = opts.headPattern ?? /_head$/;
  const maxDist = opts.maxDistance ?? 0.03;
  const paintedUv = opts.uv ?? ROCKETBOX_PUPIL_UV;
  const fwd = new THREE.Vector3(0, 0, 1).transformDirection(person.matrixWorld).normalize();
  const tmp = new THREE.Vector3();
  const localTmp = new THREE.Vector3();

  let best: THREE.Vector3 | undefined;

  if (eye) {
    const centre = eye.getWorldPosition(new THREE.Vector3());
    const head = findHeadMesh(person, headPattern);
    if (head) {
      const hit = findPaintedPupilOnHead(head, centre, paintedUv);
      if (hit && hit.distance <= maxDist) best = hit.point;
    }
    if (!best) {
      const fallbackMaxDist = opts.maxDistance ?? 0.05;
      let bestForward = -Infinity;
      for (const obj of collectEyeMeshes(person)) {
        const pos = obj.geometry.getAttribute("position");
        if (!pos) continue;
        for (let i = 0; i < pos.count; i++) {
          vertexWorldAt(obj, i, tmp);
          if (tmp.distanceTo(centre) <= fallbackMaxDist) {
            const score = tmp.clone().sub(centre).dot(fwd);
            if (score > bestForward) {
              bestForward = score;
              best = tmp.clone();
            }
          }
        }
      }
    }
  } else {
    const isLeft = side === "Left";
    let bestForward = -Infinity;
    for (const obj of collectEyeMeshes(person)) {
      const pos = obj.geometry.getAttribute("position");
      if (!pos) continue;
      for (let i = 0; i < pos.count; i++) {
        vertexWorldAt(obj, i, tmp);
        localTmp.copy(tmp);
        person.worldToLocal(localTmp);
        if ((localTmp.x >= 0) !== isLeft) continue;
        const score = tmp.dot(fwd);
        if (score > bestForward) {
          bestForward = score;
          best = tmp.clone();
        }
      }
    }
  }

  if (!best) {
    throw new Error(`${person.name || "person"} has no pupil near its ${side} eye`);
  }

  const marker = new THREE.Object3D();
  marker.name = `${person.name ? `${person.name}'s ` : ""}pupil`;
  host.add(marker);
  marker.position.copy(host.worldToLocal(best));
  return marker;
}

export interface SwapRealisticEyesEyelidsOptions {
  color?: THREE.ColorRepresentation;
  upper?: number;
  lower?: number;
}

export interface SwapRealisticEyesOptions {
  radius?: number;
  iris?: THREE.ColorRepresentation;
  irisRatio?: number;
  pupil?: number;
  style?: "human" | "animal";
  gloss?: number;
  catchlight?: number;
  envMapIntensity?: number;
  eyelids?: boolean | SwapRealisticEyesEyelidsOptions;
  lidBevel?: boolean | EyeLidBevelOptions;
  upperLashCards?: boolean | EyeUpperLashCardsOptions;
  upperLidShadowBand?: boolean | number | EyeUpperLidShadowOptions;
  shapedCutout?: boolean | EyeShapedCutoutOptions;
  bonePrefix?: string;
  headPattern?: RegExp;
  uv?: readonly [number, number];
  maskBakedEyes?: boolean;
  maskRadius?: number;
  offset?: readonly [number, number, number];
  hideExisting?: boolean;
  segmentsW?: number;
  segmentsH?: number;
  createCanvas?: (
    width: number,
    height: number,
  ) => {
    width: number;
    height: number;
    getContext: (id: "2d", opts?: { willReadFrequently?: boolean }) => unknown;
  } | null;
}

export interface SwappedEyeballSide {
  readonly bone: THREE.Object3D;
  readonly group: THREE.Group;
  readonly eye: THREE.Mesh;
  readonly catchlight: { value: number };
  readonly lids?: { group: THREE.Group; set(blink: number): void };
  readonly pupilMarker: THREE.Object3D;
}

export interface SwappedRealisticEyesHandle {
  readonly left?: SwappedEyeballSide;
  readonly right?: SwappedEyeballSide;
  setCatchlight(value: number): void;
  setBlink(leftBlink: number, rightBlink?: number): void;
  readonly pupilMarkers: { left?: THREE.Object3D; right?: THREE.Object3D };
  dispose(): void;
}

const swappedIrisCache = new Map<string, THREE.Texture>();

function buildSwappedIrisTexture(
  iris: THREE.ColorRepresentation,
  pupil: number,
  irisRatio: number,
  style: "human" | "animal",
  createCanvas: NonNullable<SwapRealisticEyesOptions["createCanvas"]>,
): THREE.Texture {
  const base = new THREE.Color(iris);
  const key = `${style}|${base.getHexString()}|${pupil.toFixed(4)}|${irisRatio.toFixed(4)}`;
  const useDefault = createCanvas === createDefaultCanvas;
  if (useDefault) {
    const cached = swappedIrisCache.get(`canvas:${key}`);
    if (cached) return cached;
  }

  const size = 512;
  const canvas = createCanvas(size, size);
  if (canvas) {
    canvas.width = size;
    canvas.height = size;
    const pen = canvas.getContext("2d", { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (pen && typeof pen.createRadialGradient === "function") {
      const mid = size / 2;
      const css = (k: number) => `#${base.clone().multiplyScalar(k).getHexString()}`;
      if (style === "animal") {
        pen.fillStyle = "#0c0705";
        pen.fillRect(0, 0, size, size);
        const outerR = mid * irisRatio;
        const ring = pen.createRadialGradient(mid, mid, 0, mid, mid, outerR);
        ring.addColorStop(0, css(1.5));
        ring.addColorStop(0.55, css(1.15));
        ring.addColorStop(0.85, css(0.55));
        ring.addColorStop(1, "#0a0605");
        pen.fillStyle = ring;
        pen.beginPath();
        pen.arc(mid, mid, outerR, 0, Math.PI * 2);
        pen.fill();
        for (let i = 0; i < 160; i++) {
          const a = (i / 160) * Math.PI * 2 + Math.sin(i * 12.9) * 0.02;
          pen.strokeStyle = i % 3 ? "rgba(0,0,0,0.13)" : "rgba(255,220,160,0.13)";
          pen.lineWidth = 1.4;
          pen.beginPath();
          pen.moveTo(mid + Math.cos(a) * mid * pupil, mid + Math.sin(a) * mid * pupil);
          pen.lineTo(mid + Math.cos(a) * mid * 0.76, mid + Math.sin(a) * mid * 0.76);
          pen.stroke();
        }
        const hole = pen.createRadialGradient(mid, mid, mid * pupil * 0.86, mid, mid, mid * pupil);
        hole.addColorStop(0, "#020101");
        hole.addColorStop(1, "rgba(2,1,1,0)");
        pen.fillStyle = hole;
        pen.beginPath();
        pen.arc(mid, mid, mid * pupil, 0, Math.PI * 2);
        pen.fill();
      } else {
        const irisR = mid * irisRatio;
        const pupilR = irisR * pupil;

        pen.fillStyle = "#ece6df";
        pen.fillRect(0, 0, size, size);
        const scleraShade = pen.createRadialGradient(mid, mid, irisR * 0.98, mid, mid, mid);
        scleraShade.addColorStop(0, "rgba(218, 206, 198, 0.28)");
        scleraShade.addColorStop(0.32, "rgba(236, 230, 223, 0)");
        scleraShade.addColorStop(0.76, "rgba(196, 174, 162, 0.25)");
        scleraShade.addColorStop(1, "rgba(176, 152, 140, 0.45)");
        pen.fillStyle = scleraShade;
        pen.fillRect(0, 0, size, size);

        for (let i = 0; i < 14; i++) {
          const baseA = (i / 14) * Math.PI * 2 + Math.sin(i * 7.3) * 0.22;
          const rStart = irisR * (1.28 + 0.18 * (i % 3));
          const rEnd = mid * (0.86 + 0.1 * ((i * 5) % 3) * 0.5);
          const midA = baseA + Math.sin(i * 19.1) * 0.14;
          const endA = baseA - Math.cos(i * 11.7) * 0.18;
          pen.strokeStyle = i % 2 ? "rgba(168, 92, 82, 0.08)" : "rgba(180, 108, 96, 0.06)";
          pen.lineWidth = 0.8;
          pen.beginPath();
          pen.moveTo(mid + Math.cos(baseA) * rStart, mid + Math.sin(baseA) * rStart);
          pen.quadraticCurveTo(
            mid + Math.cos(midA) * ((rStart + rEnd) * 0.5),
            mid + Math.sin(midA) * ((rStart + rEnd) * 0.5),
            mid + Math.cos(endA) * rEnd,
            mid + Math.sin(endA) * rEnd,
          );
          pen.stroke();
        }

        const limbusSoft = pen.createRadialGradient(
          mid,
          mid,
          irisR * 0.92,
          mid,
          mid,
          irisR * 1.08,
        );
        limbusSoft.addColorStop(0, "rgba(24, 16, 12, 0.55)");
        limbusSoft.addColorStop(1, "rgba(216, 206, 197, 0)");
        pen.fillStyle = limbusSoft;
        pen.beginPath();
        pen.arc(mid, mid, irisR * 1.08, 0, Math.PI * 2);
        pen.fill();

        const stroma = pen.createRadialGradient(mid, mid, pupilR * 0.85, mid, mid, irisR);
        stroma.addColorStop(0, css(0.75));
        stroma.addColorStop(0.28, css(1.42));
        stroma.addColorStop(0.58, css(1.08));
        stroma.addColorStop(0.86, css(0.54));
        stroma.addColorStop(1, "#18100c");
        pen.fillStyle = stroma;
        pen.beginPath();
        pen.arc(mid, mid, irisR, 0, Math.PI * 2);
        pen.fill();

        for (let i = 0; i < 240; i++) {
          const a = (i / 240) * Math.PI * 2 + Math.sin(i * 17.3) * 0.028;
          const wobble = Math.cos(i * 9.7) * 0.045;
          const r0 = pupilR * (1.02 + 0.14 * (0.5 + 0.5 * Math.sin(i * 23.1)));
          const r1 = irisR * (0.76 + 0.18 * (0.5 + 0.5 * Math.cos(i * 13.7)));
          const rMid = (r0 + r1) * 0.5;
          pen.strokeStyle =
            i % 3 === 0 ? "rgba(255, 224, 176, 0.06)" : "rgba(18, 10, 6, 0.09)";
          pen.lineWidth = i % 4 === 0 ? 1.8 : 1.3;
          pen.beginPath();
          pen.moveTo(mid + Math.cos(a) * r0, mid + Math.sin(a) * r0);
          pen.quadraticCurveTo(
            mid + Math.cos(a + wobble) * rMid,
            mid + Math.sin(a + wobble) * rMid,
            mid + Math.cos(a) * r1,
            mid + Math.sin(a) * r1,
          );
          pen.stroke();
        }

        const hole = pen.createRadialGradient(mid, mid, pupilR * 0.88, mid, mid, pupilR);
        hole.addColorStop(0, "#020101");
        hole.addColorStop(0.86, "#020101");
        hole.addColorStop(1, "rgba(2,1,1,0)");
        pen.fillStyle = hole;
        pen.beginPath();
        pen.arc(mid, mid, pupilR, 0, Math.PI * 2);
        pen.fill();
      }
      const map = new THREE.Texture();
      map.source = new THREE.TextureSource(canvas as unknown as HTMLCanvasElement);
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      map.needsUpdate = true;
      if (useDefault) {
        markPersistentTexture(map);
        swappedIrisCache.set(`canvas:${key}`, map);
      }
      return map;
    }
  }

  const cachedData = swappedIrisCache.get(`data:${key}`);
  if (cachedData) return cachedData;

  const dataSize = 64;
  const data = new Uint8Array(dataSize * dataSize * 4);
  const srgb = { r: 0, g: 0, b: 0 };
  base.getRGB(srgb, THREE.SRGBColorSpace);
  const pupilLimit = style === "animal" ? pupil : irisRatio * pupil;
  for (let y = 0; y < dataSize; y++) {
    for (let x = 0; x < dataSize; x++) {
      const dx = (x + 0.5) / (dataSize * 0.5) - 1;
      const dy = (y + 0.5) / (dataSize * 0.5) - 1;
      const r = Math.hypot(dx, dy);
      const idx = (y * dataSize + x) * 4;
      if (r < pupilLimit) {
        data[idx] = 2;
        data[idx + 1] = 1;
        data[idx + 2] = 1;
      } else if (r < irisRatio) {
        const span = Math.max(0.01, irisRatio - pupilLimit);
        const k = THREE.MathUtils.lerp(1.3, 0.5, (r - pupilLimit) / span);
        data[idx] = Math.min(255, Math.round(srgb.r * k * 255));
        data[idx + 1] = Math.min(255, Math.round(srgb.g * k * 255));
        data[idx + 2] = Math.min(255, Math.round(srgb.b * k * 255));
      } else if (style === "animal") {
        data[idx] = 12;
        data[idx + 1] = 7;
        data[idx + 2] = 5;
      } else {
        const shade = THREE.MathUtils.lerp(1, 0.87, THREE.MathUtils.clamp((r - irisRatio) / Math.max(0.01, 1 - irisRatio), 0, 1));
        data[idx] = Math.round(236 * shade);
        data[idx + 1] = Math.round(230 * shade);
        data[idx + 2] = Math.round(223 * shade);
      }
      data[idx + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(data, dataSize, dataSize, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.colorSpace = THREE.SRGBColorSpace;
  map.minFilter = THREE.LinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  markPersistentTexture(map);
  swappedIrisCache.set(`data:${key}`, map);
  return map;
}

function buildCatchlightEyeball(
  radius: number,
  irisMap: THREE.Texture,
  gloss: number,
  catchlightValue: number,
  envMapIntensity: number,
  specularIntensity: number,
  segmentsW: number,
  segmentsH: number,
  shadowBand?: { strength: number; bandHeight: number; sharpness: number },
) {
  const g = new THREE.SphereGeometry(radius, segmentsW, segmentsH);
  const at = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  for (let i = 0; i < at.count; i++) {
    uv.setXY(i, 0.5 + (at.getX(i) / radius) * 0.5, 0.5 + (at.getY(i) / radius) * 0.5);
  }
  const catchlight = { value: catchlightValue };
  const blinkUniform = { value: 0 };
  const shadowStrength = shadowBand?.strength ?? 0;
  const shadowHeight = shadowBand?.bandHeight ?? 0.38;
  const shadowSharpness = shadowBand?.sharpness ?? 0.42;
  const wet = new THREE.MeshPhysicalMaterial({
    name: "Eye",
    map: irisMap,
    roughness: 0.6,
    specularIntensity,
    clearcoat: 1,
    clearcoatRoughness: gloss,
    envMapIntensity,
  });
  const cacheKey = shadowStrength > 1e-4 ? "ra-catchlight-eye-shadow-v1" : "ra-catchlight-eye-v3";
  const detach = attachMaterialShaderHook(
    wet,
    "real-actor-catchlight-eye",
    cacheKey,
    (shader) => {
      shader.uniforms.uCatch = catchlight;
      shader.uniforms.uEyeUpperShadowStrength = { value: shadowStrength };
      shader.uniforms.uEyeUpperShadowHeight = { value: shadowHeight };
      shader.uniforms.uEyeUpperShadowSharpness = { value: shadowSharpness };
      shader.uniforms.uEyeShadowBlink = blinkUniform;
      if (shadowStrength > 1e-4) {
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec2 vRaSwappedEyeUv;")
          .replace("#include <project_vertex>", "#include <project_vertex>\nvRaSwappedEyeUv = uv;");
      }
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          shadowStrength > 1e-4
            ? `#include <common>
uniform float uCatch;
uniform float uEyeUpperShadowStrength;
uniform float uEyeUpperShadowHeight;
uniform float uEyeUpperShadowSharpness;
uniform float uEyeShadowBlink;
varying vec2 vRaSwappedEyeUv;`
            : "#include <common>\nuniform float uCatch;",
        )
        .replace(
          "#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.94, 0.86) * 1.4 * uCatch * smoothstep(0.992, 0.9985, dot(reflect(-normalize(vViewPosition), normal), normalize(vec3(0.20, 0.26, 0.944))));",
        );
      if (shadowStrength > 1e-4) {
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <aomap_fragment>",
          `#include <aomap_fragment>
{
  float raSwappedY = ( vRaSwappedEyeUv.y - 0.5 ) * 2.0;
  float raSwappedEdge = mix( 0.62 - uEyeUpperShadowHeight, -0.35, uEyeShadowBlink );
  float raSwappedBand = smoothstep( raSwappedEdge - uEyeUpperShadowSharpness, raSwappedEdge + uEyeUpperShadowSharpness * 0.6, raSwappedY );
  float raSwappedAo = 1.0 - raSwappedBand * saturate( uEyeUpperShadowStrength );
  reflectedLight.directDiffuse *= mix( 1.0, raSwappedAo, 0.75 );
  reflectedLight.indirectDiffuse *= raSwappedAo;
  reflectedLight.indirectSpecular *= mix( 1.0, raSwappedAo, 0.85 );
#ifdef USE_CLEARCOAT
  clearcoatSpecularDirect *= mix( 1.0, raSwappedAo, 0.7 );
  clearcoatSpecularIndirect *= raSwappedAo;
#endif
}`,
        );
      }
    },
  );
  const eye = new THREE.Mesh(g, wet);
  eye.name = "Eye";
  eye.receiveShadow = true;
  return { eye, catchlight, blinkUniform, detach };
}

function buildDarkRimmedEyelids(
  radius: number,
  color: THREE.ColorRepresentation,
  open: { upper: number; lower: number },
) {
  const lidRadius = radius * 1.07;
  const g = new THREE.SphereGeometry(lidRadius, 36, 18, 0, Math.PI * 2, 0, Math.PI / 2);
  const at = g.getAttribute("position");
  const shade = new Float32Array(at.count * 3);
  const rim = new THREE.Color("#120806");
  const lid = new THREE.Color(color);
  const c = new THREE.Color();
  for (let i = 0; i < at.count; i++) {
    c.lerpColors(rim, lid, THREE.MathUtils.smoothstep(at.getY(i) / lidRadius, 0.04, 0.22)).toArray(
      shade,
      i * 3,
    );
  }
  g.setAttribute("color", new THREE.BufferAttribute(shade, 3));
  const skin = new THREE.MeshStandardMaterial({
    name: "Eyelid",
    vertexColors: true,
    roughness: 0.85,
    side: THREE.DoubleSide,
  });
  const upper = new THREE.Mesh(g, skin);
  const lower = new THREE.Mesh(g, skin);
  lower.scale.setScalar(0.985);
  const group = new THREE.Group();
  group.add(upper, lower);
  const set = (blink: number) => {
    const b = clamp(blink, 0, 1);
    upper.rotation.x = THREE.MathUtils.lerp(-open.upper, 0.42, b);
    lower.rotation.x = Math.PI + THREE.MathUtils.lerp(open.lower, -0.4, b);
  };
  set(0);
  return { group, set, geometry: g, material: skin };
}

function attachBakedEyeSocketMask(
  headMesh: THREE.Mesh,
  headPattern: RegExp,
  uvCoord: readonly [number, number],
  maskRadius: number,
): () => void {
  if (!headMesh.geometry.getAttribute("uv")) return () => {};
  const { materials, bindings, clonedMap, owner } = isolateSharedMaterials(
    headMesh,
    (_mesh, mat): mat is THREE.Material => headPattern.test(mat.name),
  );
  const detachers: (() => void)[] = [];
  const uStr = uvCoord[0].toFixed(5);
  const vStr = uvCoord[1].toFixed(5);
  const rStr = maskRadius.toFixed(5);
  const cacheKey = `ra-eye-socket-mask-v2-${uStr}-${vStr}-${rStr}`;
  for (const mat of materials) {
    detachers.push(
      attachMaterialShaderHook(mat, "ra-eye-socket-mask", cacheKey, (shader) => {
        shader.vertexShader = shader.vertexShader
          .replace("#include <common>", "#include <common>\nvarying vec2 vRaEyeMaskUv;")
          .replace(
            "#include <begin_vertex>",
            "#include <begin_vertex>\nvRaEyeMaskUv = uv;",
          );
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying vec2 vRaEyeMaskUv;")
          .replace(
            "#include <clipping_planes_fragment>",
            `#include <clipping_planes_fragment>\nif (distance(vRaEyeMaskUv, vec2(${uStr}, ${vStr})) < ${rStr}) discard;`,
          );
      }),
    );
  }
  return () => {
    releaseIsolatedMaterials(
      bindings,
      clonedMap,
      () => {
        for (const detach of detachers) detach();
        detachers.length = 0;
      },
      owner,
    );
  };
}

export function swapRealisticEyes(
  person: THREE.Object3D,
  opts: SwapRealisticEyesOptions = {},
): SwappedRealisticEyesHandle {
  const leftBone = findEyeBone(person, "Left", opts.bonePrefix);
  const rightBone = findEyeBone(person, "Right", opts.bonePrefix);
  const headBone = findHeadBone(person, opts.bonePrefix);
  if (!leftBone && !rightBone && !headBone) {
    throw new Error(`${person.name || "person"} has no LeftEye, RightEye, or Head bone`);
  }

  person.updateMatrixWorld(true);
  const style = opts.style ?? "human";
  const iris = opts.iris ?? "#3a2a1c";
  const pupil = opts.pupil ?? (style === "animal" ? 0.42 : 0.34);
  const gloss = opts.gloss ?? 0.03;
  const initCatch = opts.catchlight ?? 0;
  const envMapIntensity = opts.envMapIntensity ?? (style === "animal" ? 0.7 : 0.18);
  const specularIntensity = style === "animal" ? 0.2 : 0;
  const segW = opts.segmentsW ?? 40;
  const segH = opts.segmentsH ?? 28;
  const createCanvas = opts.createCanvas ?? createDefaultCanvas;
  const offset = opts.offset ?? [0, 0, 0];
  const headPattern = opts.headPattern ?? /_head$/;
  const paintedUv = opts.uv ?? ROCKETBOX_PUPIL_UV;

  const eyeMeshes = collectEyeMeshes(person);
  const eyeBounds =
    !leftBone || !rightBone ? computeEyeMeshSideCenters(person, eyeMeshes) : {};
  if (!leftBone && !rightBone && !eyeBounds.Left && !eyeBounds.Right) {
    throw new Error(`${person.name || "person"} has no LeftEye/RightEye bone or eye mesh`);
  }

  const hiddenMeshes: { mesh: THREE.Mesh; prevVisible: boolean }[] = [];
  if (opts.hideExisting ?? true) {
    for (const obj of eyeMeshes) {
      hiddenMeshes.push({ mesh: obj, prevVisible: obj.visible });
      obj.visible = false;
    }
  }

  const personFwd = new THREE.Vector3(0, 0, 1).transformDirection(person.matrixWorld).normalize();
  const personUpRaw = new THREE.Vector3(0, 1, 0).transformDirection(person.matrixWorld).normalize();
  const personRight = new THREE.Vector3().crossVectors(personUpRaw, personFwd).normalize();
  const personUp = new THREE.Vector3().crossVectors(personFwd, personRight).normalize();
  const worldBasis = new THREE.Matrix4().makeBasis(personRight, personUp, personFwd);
  const worldQuat = new THREE.Quaternion().setFromRotationMatrix(worldBasis);
  const unitScale = new THREE.Vector3(1, 1, 1);

  const headMesh =
    hiddenMeshes.length === 0 ? findHeadMesh(person, headPattern) : undefined;
  const sideHits: Partial<Record<"Left" | "Right", { point: THREE.Vector3; distance: number }>> = {};
  let minHitDist = Infinity;
  if (headMesh) {
    const tmpPos = new THREE.Vector3();
    for (const [sideKey, bone] of [
      ["Left", leftBone],
      ["Right", rightBone],
    ] as const) {
      if (!bone) continue;
      bone.getWorldPosition(tmpPos);
      const hit = findPaintedPupilOnHead(headMesh, tmpPos, paintedUv);
      if (hit && hit.distance <= 0.045) {
        sideHits[sideKey] = hit;
        if (hit.distance < minHitDist) minHitDist = hit.distance;
      }
    }
  }
  const radius =
    opts.radius ??
    (headMesh
      ? Number.isFinite(minHitDist)
        ? clamp(minHitDist * 0.87, 0.012, 0.016)
        : 0.0155
      : 0.012);
  const irisRatio = opts.irisRatio ?? (style === "animal" ? 0.9 : radius > 0.014 ? 0.42 : 0.46);
  let needsHeadMask = false;

  const irisMap = buildSwappedIrisTexture(iris, pupil, irisRatio, style, createCanvas);
  const shadowBand = resolveUpperShadowBand(opts.upperLidShadowBand);
  const blinkCallbacks: { left: ((b: number) => void)[]; right: ((b: number) => void)[] } = {
    left: [],
    right: [],
  };
  const disposers: (() => void)[] = [];
  const mountSide = (
    sideBone: THREE.Object3D | undefined,
    side: "Left" | "Right",
  ): SwappedEyeballSide | undefined => {
    const hostBone = sideBone ?? headBone;
    if (!hostBone) return undefined;

    const anchorWorldPos = new THREE.Vector3();
    let eyeQuat = worldQuat;
    let eyeRight = personRight;
    let eyeUp = personUp;
    let eyeFwd = personFwd;
    if (sideBone) {
      sideBone.getWorldPosition(anchorWorldPos);
      const hit = sideHits[side];
      if (hit) {
        needsHeadMask = true;
        if (opts.radius !== undefined) {
          anchorWorldPos.copy(hit.point).addScaledVector(eyeFwd, -(radius + 0.0005));
        } else {
          const socketDir = hit.point.clone().sub(anchorWorldPos);
          if (socketDir.lengthSq() > 1e-8) {
            socketDir.normalize();
            const rVec = new THREE.Vector3().crossVectors(personUpRaw, socketDir);
            if (rVec.lengthSq() > 1e-8) {
              rVec.normalize();
              const uVec = new THREE.Vector3().crossVectors(socketDir, rVec).normalize();
              eyeFwd = socketDir;
              eyeRight = rVec;
              eyeUp = uVec;
              eyeQuat = new THREE.Quaternion().setFromRotationMatrix(
                new THREE.Matrix4().makeBasis(eyeRight, eyeUp, eyeFwd),
              );
            }
          }
        }
      }
    } else {
      const boundCenter = eyeBounds[side];
      if (!boundCenter) return undefined;
      anchorWorldPos.copy(boundCenter);
    }

    anchorWorldPos
      .addScaledVector(eyeRight, offset[0])
      .addScaledVector(eyeUp, offset[1])
      .addScaledVector(eyeFwd, offset[2]);

    hostBone.updateWorldMatrix(true, false);
    const targetWorldMat = new THREE.Matrix4().compose(anchorWorldPos, eyeQuat, unitScale);
    const localMat = hostBone.matrixWorld.clone().invert().multiply(targetWorldMat);

    const group = new THREE.Group();
    group.name = `${person.name ? `${person.name} ` : ""}${side} realistic eye`;
    localMat.decompose(group.position, group.quaternion, group.scale);

    const { eye, catchlight, blinkUniform, detach } = buildCatchlightEyeball(
      radius,
      irisMap,
      gloss,
      initCatch,
      envMapIntensity,
      specularIntensity,
      segW,
      segH,
      shadowBand,
    );
    group.add(eye);
    (side === "Left" ? blinkCallbacks.left : blinkCallbacks.right).push((b) => {
      blinkUniform.value = clamp(b, 0, 1);
    });

    let lids: { group: THREE.Group; set(blink: number): void } | undefined;
    let lidGeo: THREE.BufferGeometry | undefined;
    let lidMat: THREE.Material | undefined;
    if (opts.eyelids) {
      const lidSpec = typeof opts.eyelids === "object" ? opts.eyelids : {};
      const built = buildDarkRimmedEyelids(radius, lidSpec.color ?? "#8c644c", {
        upper: lidSpec.upper ?? 0.28,
        lower: lidSpec.lower ?? 0.2,
      });
      lids = { group: built.group, set: built.set };
      lidGeo = built.geometry;
      lidMat = built.material;
      group.add(built.group);
    }

    let bevelHandle: EyeLidBevelRibbonHandle | undefined;
    if (opts.lidBevel) {
      const bevelSpec = typeof opts.lidBevel === "object" ? opts.lidBevel : {};
      bevelHandle = buildEyeLidBevelRibbon({ radius, ...bevelSpec });
      group.add(bevelHandle.group);
      (side === "Left" ? blinkCallbacks.left : blinkCallbacks.right).push(bevelHandle.setBlink);
    }

    let lashesHandle: UpperLashCardsHandle | undefined;
    if (opts.upperLashCards) {
      const lashSpec = typeof opts.upperLashCards === "object" ? opts.upperLashCards : {};
      lashesHandle = buildUpperLashCards({ radius, ...lashSpec });
      group.add(lashesHandle.group);
      (side === "Left" ? blinkCallbacks.left : blinkCallbacks.right).push(lashesHandle.setBlink);
    }

    const pupilMarker = new THREE.Object3D();
    pupilMarker.name = `${person.name ? `${person.name}'s ` : ""}${side} pupil`;
    pupilMarker.position.set(0, 0, radius);
    group.add(pupilMarker);

    hostBone.add(group);
    const markerKey = `raSwappedPupilMarker${side}`;
    hostBone.userData[markerKey] = pupilMarker;
    if (sideBone) sideBone.userData.raSwappedPupilMarker = pupilMarker;

    disposers.push(() => {
      if (hostBone.userData[markerKey] === pupilMarker) {
        delete hostBone.userData[markerKey];
      }
      if (sideBone && sideBone.userData.raSwappedPupilMarker === pupilMarker) {
        delete sideBone.userData.raSwappedPupilMarker;
      }
      group.removeFromParent();
      detach();
      eye.geometry.dispose();
      (eye.material as THREE.Material).dispose();
      lidGeo?.dispose();
      lidMat?.dispose();
      bevelHandle?.dispose();
      lashesHandle?.dispose();
    });

    return { bone: hostBone, group, eye, catchlight, lids, pupilMarker };
  };

  const left = mountSide(leftBone, "Left");
  const right = mountSide(rightBone, "Right");
  if (opts.shapedCutout && (opts.maskBakedEyes ?? true)) {
    const cutoutSpec = typeof opts.shapedCutout === "object" ? opts.shapedCutout : {};
    let matchedPat = cutoutSpec.headPattern ?? headPattern;
    let cutoutHead = cutoutSpec.headPattern
      ? findHeadMesh(person, matchedPat)
      : (headMesh ?? findHeadMesh(person, matchedPat));
    if (!cutoutHead && !cutoutSpec.headPattern) {
      matchedPat = /_head$|head|basemesh/i;
      cutoutHead = findHeadMesh(person, matchedPat);
    }
    if (cutoutHead) {
      let derivedCenter = cutoutSpec.socketCenter;
      if (!derivedCenter && !(cutoutHead instanceof THREE.SkinnedMesh) && (left || right)) {
        const eyeWorld = (left ?? right)!.group.getWorldPosition(new THREE.Vector3());
        cutoutHead.updateWorldMatrix(true, false);
        cutoutHead.worldToLocal(eyeWorld);
        derivedCenter = [eyeWorld.x, eyeWorld.y, eyeWorld.z];
      }
      disposers.push(
        attachShapedEyeCutout(cutoutHead, {
          uv: paintedUv,
          headPattern: matchedPat,
          ...(derivedCenter ? { socketCenter: derivedCenter } : {}),
          ...cutoutSpec,
        }),
      );
    }
  } else if (needsHeadMask && headMesh && (opts.maskBakedEyes ?? true)) {
    disposers.push(
      attachBakedEyeSocketMask(headMesh, headPattern, paintedUv, opts.maskRadius ?? 0.062),
    );
  }

  let disposed = false;
  return {
    left,
    right,
    setCatchlight(value: number) {
      const v = clamp(value, 0, 10);
      if (left) left.catchlight.value = v;
      if (right) right.catchlight.value = v;
    },
    setBlink(leftBlink: number, rightBlink = leftBlink) {
      left?.lids?.set(leftBlink);
      right?.lids?.set(rightBlink);
      for (const fn of blinkCallbacks.left) fn(leftBlink);
      for (const fn of blinkCallbacks.right) fn(rightBlink);
    },
    pupilMarkers: {
      left: left?.pupilMarker,
      right: right?.pupilMarker,
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const fn of disposers) fn();
      disposers.length = 0;
      if (!isPersistentTexture(irisMap)) {
        closeUnsharedBitmap(irisMap.source);
        irisMap.dispose();
      }
      for (const entry of hiddenMeshes) {
        entry.mesh.visible = entry.prevVisible;
      }
      hiddenMeshes.length = 0;
    },
  };
}
