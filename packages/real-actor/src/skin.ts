import * as THREE from "three";

export const SKIN_MASK_LAYER = 12;

export interface SkinGaussianTerm {
  readonly variance: number;
  readonly weight: readonly [number, number, number];
}

export const SKIN_DIFFUSION_PROFILE: readonly SkinGaussianTerm[] = [
  { variance: 0.0064, weight: [0.233, 0.455, 0.649] },
  { variance: 0.0484, weight: [0.1, 0.336, 0.344] },
  { variance: 0.187, weight: [0.118, 0.198, 0.0] },
  { variance: 0.567, weight: [0.113, 0.007, 0.007] },
  { variance: 1.99, weight: [0.358, 0.004, 0.0] },
  { variance: 7.41, weight: [0.078, 0.0, 0.0] },
] as const;

export type MaterialShaderCompileHook = (
  shader: THREE.WebGLProgramParametersWithUniforms,
  renderer: THREE.WebGLRenderer,
) => void;

interface HookEntry {
  cacheKey: string;
  compile: MaterialShaderCompileHook;
}

interface MaterialHookChain {
  origCompile: THREE.Material["onBeforeCompile"];
  origCacheKey: THREE.Material["customProgramCacheKey"];
  installedCompile: THREE.Material["onBeforeCompile"];
  installedCacheKey: THREE.Material["customProgramCacheKey"];
  hasCustomCacheKey: boolean;
  hasCustomCompile: boolean;
  hooks: Map<string, HookEntry>;
}

const HOOK_CHAIN_KEY = "__realActorHookChain";

export function attachMaterialShaderHook(
  material: THREE.Material,
  id: string,
  cacheKey: string,
  compile: MaterialShaderCompileHook,
): () => void {
  const userData = material.userData as Record<string, unknown>;
  let chain = userData[HOOK_CHAIN_KEY] as MaterialHookChain | undefined;
  if (!chain) {
    const hasCustomCacheKey =
      material.customProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;
    const hasCustomCompile =
      material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile;
    const activeChain: MaterialHookChain = {
      origCompile: material.onBeforeCompile,
      origCacheKey: material.customProgramCacheKey,
      installedCompile: material.onBeforeCompile,
      installedCacheKey: material.customProgramCacheKey,
      hasCustomCacheKey,
      hasCustomCompile,
      hooks: new Map(),
    };
    const installedCacheKey: THREE.Material["customProgramCacheKey"] = function customProgramCacheKey(
      this: THREE.Material,
    ) {
      const base = activeChain.hasCustomCacheKey
        ? activeChain.origCacheKey.call(this)
        : activeChain.hasCustomCompile
          ? activeChain.origCompile.toString()
          : "";
      const keys = [...activeChain.hooks.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, entry]) => entry.cacheKey);
      return base ? `${base}|${keys.join("|")}` : keys.join("|");
    };
    const installedCompile: THREE.Material["onBeforeCompile"] = function onBeforeCompile(
      this: THREE.Material,
      shader,
      renderer,
    ) {
      if (activeChain.origCompile) activeChain.origCompile.call(this, shader, renderer);
      for (const entry of activeChain.hooks.values()) {
        entry.compile(shader, renderer);
      }
    };
    activeChain.installedCacheKey = installedCacheKey;
    activeChain.installedCompile = installedCompile;
    chain = activeChain;
    userData[HOOK_CHAIN_KEY] = chain;
    material.customProgramCacheKey = installedCacheKey;
    material.onBeforeCompile = installedCompile;
  }
  chain.hooks.set(id, { cacheKey, compile });
  material.needsUpdate = true;

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const current = (material.userData as Record<string, unknown>)[HOOK_CHAIN_KEY] as
      | MaterialHookChain
      | undefined;
    if (!current) return;
    current.hooks.delete(id);
    if (
      current.hooks.size === 0 &&
      material.onBeforeCompile === current.installedCompile &&
      material.customProgramCacheKey === current.installedCacheKey
    ) {
      material.onBeforeCompile = current.origCompile;
      material.customProgramCacheKey = current.origCacheKey;
      delete (material.userData as Record<string, unknown>)[HOOK_CHAIN_KEY];
    }
    material.needsUpdate = true;
  };
}

const lutCache = new Map<string, THREE.DataTexture>();

function evaluateSkinDiffusion(distanceMm: number, out: [number, number, number]): void {
  const d2 = distanceMm * distanceMm;
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < SKIN_DIFFUSION_PROFILE.length; i++) {
    const term = SKIN_DIFFUSION_PROFILE[i]!;
    const invStd = 1 / Math.sqrt(2 * Math.PI * term.variance);
    const gauss = Math.exp(-d2 / (2 * term.variance)) * invStd;
    r += term.weight[0] * gauss;
    g += term.weight[1] * gauss;
    b += term.weight[2] * gauss;
  }
  out[0] = r;
  out[1] = g;
  out[2] = b;
}

export function bakePreIntegratedSkinLUT(width = 256, height = 64): THREE.DataTexture {
  const w = Math.max(8, Math.round(width));
  const h = Math.max(4, Math.round(height));
  const cacheKey = `${w}x${h}`;
  const existing = lutCache.get(cacheKey);
  if (existing) return existing;

  const data = new Uint8Array(w * h * 4);
  const steps = 96;
  const stepAngle = (2 * Math.PI) / steps;
  const sampleRgb: [number, number, number] = [0, 0, 0];

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    const invRadius = Math.max(v, 1e-4);
    const radiusMm = 1 / invRadius;

    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const ndl = u * 2 - 1;
      const theta = Math.acos(Math.min(1, Math.max(-1, ndl)));

      let numR = 0;
      let numG = 0;
      let numB = 0;
      let denR = 0;
      let denG = 0;
      let denB = 0;

      for (let s = 0; s < steps; s++) {
        const delta = -Math.PI + (s + 0.5) * stepAngle;
        const dist = 2 * radiusMm * Math.sin(Math.abs(delta) * 0.5);
        evaluateSkinDiffusion(dist, sampleRgb);
        const diffuse = Math.max(0, Math.cos(theta + delta));
        numR += diffuse * sampleRgb[0];
        numG += diffuse * sampleRgb[1];
        numB += diffuse * sampleRgb[2];
        denR += sampleRgb[0];
        denG += sampleRgb[1];
        denB += sampleRgb[2];
      }

      const fallback = Math.max(0, ndl);
      const r = denR > 1e-9 ? numR / denR : fallback;
      const g = denG > 1e-9 ? numG / denG : fallback;
      const b = denB > 1e-9 ? numB / denB : fallback;

      const idx = (y * w + x) * 4;
      data[idx] = Math.round(Math.min(1, Math.max(0, r)) * 255);
      data[idx + 1] = Math.round(Math.min(1, Math.max(0, g)) * 255);
      data[idx + 2] = Math.round(Math.min(1, Math.max(0, b)) * 255);
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  lutCache.set(cacheKey, texture);
  return texture;
}

export const skinTranslucencyPatch = `
vec3 raSkinBackTranslucency(
  const in vec3 lightDir,
  const in vec3 lightColor,
  const in vec3 viewDir,
  const in vec3 normalDir,
  const in vec3 diffuseAlbedo,
  const in float curvature,
  const in float strength
) {
  vec3 backVec = normalize( lightDir + normalDir * 0.35 );
  float scatter = pow( max( dot( viewDir, -backVec ), 0.0 ), 3.0 );
  float thinness = smoothstep( 0.12, 0.85, curvature );
  vec3 bloodTint = vec3( 0.94, 0.22, 0.11 );
  return lightColor * bloodTint * scatter * thinness * strength * diffuseAlbedo * RECIPROCAL_PI;
}
`;

export interface RealisticSkinOptions {
  curvatureScale?: number;
  sssStrength?: number;
  poreStrength?: number;
  poreScale?: number;
  wetness?: number;
  flush?: number;
  melanin?: number;
  translucency?: number;
  sebumStrength?: number;
  enableMaskLayer?: boolean;
  lutWidth?: number;
  lutHeight?: number;
}

export interface RealisticSkinHandle {
  readonly materials: THREE.MeshStandardMaterial[];
  readonly lut: THREE.DataTexture;
  wetness: number;
  flush: number;
  melanin: number;
  poreStrength: number;
  sssStrength: number;
  translucency: number;
  setWetness(value: number): void;
  setFlush(value: number): void;
  setMelanin(value: number): void;
  setPoreStrength(value: number): void;
  setSssStrength(value: number): void;
  setTranslucency(value: number): void;
  dispose(): void;
}

interface SkinUniformBlock {
  uSkinLut: { value: THREE.DataTexture };
  uSkinCurvatureScale: { value: number };
  uSkinSssStrength: { value: number };
  uSkinPoreStrength: { value: number };
  uSkinPoreScale: { value: number };
  uSkinWetness: { value: number };
  uSkinFlush: { value: number };
  uSkinMelanin: { value: number };
  uSkinTranslucency: { value: number };
  uSkinSebumStrength: { value: number };
}

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.min(hi, Math.max(lo, v));
}

function isSkinMesh(mesh: THREE.Mesh, material: THREE.Material): boolean {
  const kind = mesh.userData?.MhObjectType;
  if (kind === "Basemesh") return true;
  if (
    kind === "Hair" ||
    kind === "Eyebrows" ||
    kind === "Eyelashes" ||
    kind === "Eyes" ||
    kind === "Teeth" ||
    kind === "Tongue" ||
    kind === "Clothes"
  ) {
    return false;
  }
  if (/hair|brow|lash|eye|cornea|iris|teeth|tooth|tongue/i.test(material.name)) return false;
  return /body|skin|head|face/i.test(material.name);
}

function collectSkinTargets(
  target: THREE.Material | THREE.Object3D,
  enableMaskLayer: boolean,
): THREE.MeshStandardMaterial[] {
  const materials = new Set<THREE.MeshStandardMaterial>();
  if (target instanceof THREE.Material) {
    if (target instanceof THREE.MeshStandardMaterial) materials.add(target);
    return [...materials];
  }
  if (target instanceof THREE.Mesh && target.children.length === 0) {
    const list = Array.isArray(target.material) ? target.material : [target.material];
    for (const mat of list) {
      if (mat instanceof THREE.MeshStandardMaterial) {
        materials.add(mat);
        if (enableMaskLayer) target.layers.enable(SKIN_MASK_LAYER);
      }
    }
    return [...materials];
  }
  target.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const list = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of list) {
      if (mat instanceof THREE.MeshStandardMaterial && isSkinMesh(obj, mat)) {
        materials.add(mat);
        if (enableMaskLayer) obj.layers.enable(SKIN_MASK_LAYER);
      }
    }
  });
  return [...materials];
}

const SKIN_VERTEX_PARS = `
#include <common>
varying vec3 vSkinWorldPos;
varying vec2 vSkinUv;
`;

const SKIN_VERTEX_PROJECT = `
#include <project_vertex>
vec4 raSkinWp = vec4( transformed, 1.0 );
#ifdef USE_BATCHING
  raSkinWp = batchingMatrix * raSkinWp;
#endif
#ifdef USE_INSTANCING
  raSkinWp = instanceMatrix * raSkinWp;
#endif
raSkinWp = modelMatrix * raSkinWp;
vSkinWorldPos = raSkinWp.xyz;
vSkinUv = uv;
`;

const SKIN_FRAGMENT_PARS = `
#include <common>
uniform sampler2D uSkinLut;
uniform float uSkinCurvatureScale;
uniform float uSkinSssStrength;
uniform float uSkinPoreStrength;
uniform float uSkinPoreScale;
uniform float uSkinWetness;
uniform float uSkinFlush;
uniform float uSkinMelanin;
uniform float uSkinTranslucency;
uniform float uSkinSebumStrength;
varying vec3 vSkinWorldPos;
varying vec2 vSkinUv;

float raSkinCurvature = 0.0;
float raSkinCavity = 1.0;

uint raSkinPcg( uint v ) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ( ( state >> ( ( state >> 28u ) + 4u ) ) ^ state ) * 277803737u;
  return ( word >> 22u ) ^ word;
}

float raSkinHash21( ivec2 p ) {
  uint h = raSkinPcg( uint( p.x ) ^ raSkinPcg( uint( p.y ) * 1664525u + 1013904223u ) );
  return float( h ) * ( 1.0 / 4294967296.0 );
}

float raSkinValueNoise( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  ivec2 ip = ivec2( i );
  float a = raSkinHash21( ip );
  float b = raSkinHash21( ip + ivec2( 1, 0 ) );
  float c = raSkinHash21( ip + ivec2( 0, 1 ) );
  float d = raSkinHash21( ip + ivec2( 1, 1 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

vec2 raSkinPoreField( vec2 uv, float scale ) {
  vec2 p = uv * scale;
  vec2 cell = floor( p );
  vec2 frac = fract( p );
  float minDist = 1.0;
  for ( int oy = -1; oy <= 1; oy++ ) {
    for ( int ox = -1; ox <= 1; ox++ ) {
      ivec2 g = ivec2( cell ) + ivec2( ox, oy );
      vec2 jitter = vec2( raSkinHash21( g ), raSkinHash21( g + ivec2( 37, 91 ) ) );
      vec2 diff = vec2( float( ox ), float( oy ) ) + jitter - frac;
      minDist = min( minDist, dot( diff, diff ) );
    }
  }
  float porePit = smoothstep( 0.04, 0.28, minDist );
  float microGrain = raSkinValueNoise( p * 2.3 );
  float height = mix( 0.55, 1.0, porePit ) * 0.7 + microGrain * 0.3;
  float cavity = mix( 0.62, 1.0, porePit );
  return vec2( height, cavity );
}

vec3 raSkinPerturbNormal( vec3 surfPos, vec3 surfNorm, float heightVal, float strength, float faceDir ) {
  vec3 dPosX = dFdx( surfPos );
  vec3 dPosY = dFdy( surfPos );
  float dHx = dFdx( heightVal );
  float dHy = dFdy( heightVal );
  vec3 r1 = cross( dPosY, surfNorm );
  vec3 r2 = cross( surfNorm, dPosX );
  float det = dot( dPosX, r1 ) * faceDir;
  float absDet = abs( det );
  if ( absDet < 1e-9 ) return surfNorm;
  vec3 surfGrad = sign( det ) * ( dHx * r1 + dHy * r2 ) * strength;
  float maxGrad = absDet * 0.45;
  float gradLen = length( surfGrad );
  if ( gradLen > maxGrad ) surfGrad *= maxGrad / gradLen;
  return normalize( absDet * surfNorm - surfGrad );
}
${skinTranslucencyPatch}
`;

const SKIN_LIGHTS_PARS_PATCH = `
#include <lights_physical_pars_fragment>
#undef RE_Direct
void RE_Direct_Skin(
  const in IncidentLight directLight,
  const in vec3 geometryPosition,
  const in vec3 geometryNormal,
  const in vec3 geometryViewDir,
  const in vec3 geometryClearcoatNormal,
  const in PhysicalMaterial material,
  inout ReflectedLight reflectedLight
) {
  vec3 prevDiffuse = reflectedLight.directDiffuse;
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float rawNdotL = dot( geometryNormal, directLight.direction );
  vec3 lutRgb = texture2D( uSkinLut, vec2( rawNdotL * 0.5 + 0.5, raSkinCurvature ) ).rgb;
  vec3 hSum = directLight.direction + geometryViewDir;
  float hLen = length( hSum );
  vec3 halfDir = hLen > 1e-5 ? hSum / hLen : geometryNormal;
  float dotVH = saturate( dot( geometryViewDir, halfDir ) );
  vec3 F = F_Schlick( material.specularColor, material.specularF90, dotVH );
  vec3 sssDiffuse = directLight.color * lutRgb * BRDF_Lambert( material.diffuseContribution ) * ( 1.0 - F );
  reflectedLight.directDiffuse = mix( reflectedLight.directDiffuse, prevDiffuse + sssDiffuse, uSkinSssStrength );
  float dotNL = saturate( rawNdotL );
  float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
  float dotNH = saturate( dot( geometryNormal, halfDir ) );
  float sebumRough = mix( 0.26, 0.09, uSkinWetness );
  float sebumAlpha = sebumRough * sebumRough;
  float sebumD = D_GGX( sebumAlpha, dotNH );
  float sebumV = V_GGX_SmithCorrelated( sebumAlpha, dotNL, dotNV );
  vec3 sebumF = F_Schlick( vec3( 0.028 ), 1.0, dotVH );
  float cavitySpec = mix( raSkinCavity * raSkinCavity, 1.0, uSkinWetness * 0.65 );
  reflectedLight.directSpecular += directLight.color * dotNL * sebumF * ( sebumV * sebumD ) * ( uSkinSebumStrength + uSkinWetness * 0.55 ) * cavitySpec;
  reflectedLight.directDiffuse += raSkinBackTranslucency(
    directLight.direction,
    directLight.color,
    geometryViewDir,
    geometryNormal,
    material.diffuseContribution,
    raSkinCurvature,
    uSkinTranslucency
  );
}
#define RE_Direct RE_Direct_Skin
`;

const SKIN_COLOR_PATCH = `
#include <color_fragment>
if ( abs( uSkinMelanin ) > 1e-4 ) {
  vec3 melaninScale = mix( vec3( 1.0 ), vec3( 0.58, 0.44, 0.34 ), saturate( uSkinMelanin ) );
  vec3 fairScale = mix( vec3( 1.0 ), vec3( 1.18, 1.14, 1.12 ), saturate( -uSkinMelanin ) );
  diffuseColor.rgb *= uSkinMelanin >= 0.0 ? melaninScale : fairScale;
}
if ( uSkinFlush > 1e-4 ) {
  vec3 flushTint = vec3( 1.0, 0.68, 0.62 );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * flushTint, saturate( uSkinFlush ) * 0.65 );
}
`;

const SKIN_ROUGHNESS_PATCH = `
#include <roughnessmap_fragment>
roughnessFactor = mix( roughnessFactor, min( roughnessFactor, 0.16 ), saturate( uSkinWetness ) * 0.85 );
`;

const SKIN_NORMAL_PATCH = `
#include <normal_fragment_maps>
{
  #ifndef FLAT_SHADED
    vec3 raMacroN = normalize( vNormal );
  #else
    vec3 raMacroN = normal;
  #endif
  float raNDelta = length( fwidth( raMacroN ) );
  float raPDelta = max( length( fwidth( vSkinWorldPos ) ), 1e-4 );
  raSkinCurvature = clamp( ( raNDelta / raPDelta ) * uSkinCurvatureScale, 0.0, 1.0 );
  vec2 raPoreUv = vSkinUv * uSkinPoreScale;
  float raPoreAa = 1.0 - smoothstep( 0.25, 0.75, length( fwidth( raPoreUv ) ) );
  vec2 raPore = raSkinPoreField( vSkinUv, uSkinPoreScale );
  raSkinCavity = mix( 1.0, raPore.y, saturate( uSkinPoreStrength ) * raPoreAa );
  if ( uSkinPoreStrength > 1e-4 && raPoreAa > 1e-3 ) {
    float raPixelScale = max( length( fwidth( -vViewPosition ) ), 1e-4 );
    normal = raSkinPerturbNormal( -vViewPosition, normal, raPore.x, uSkinPoreStrength * raPixelScale * 0.35 * raPoreAa, faceDirection );
  }
}
`;

const SKIN_PHYSICAL_PATCH = `
#include <lights_physical_fragment>
{
  float raSpecOcc = mix( raSkinCavity * raSkinCavity, 1.0, saturate( uSkinWetness ) * 0.65 );
  material.specularColor *= raSpecOcc;
  material.specularColorBlended = mix( material.specularColor, diffuseColor.rgb, material.metalness );
  #ifdef USE_CLEARCOAT
    material.clearcoat = saturate( max( material.clearcoat, uSkinWetness * 0.72 + uSkinSebumStrength * 0.18 ) );
    material.clearcoatRoughness = min( material.clearcoatRoughness, mix( 0.32, 0.08, saturate( uSkinWetness ) ) );
  #endif
}
`;

export function applyRealisticSkin(
  materialOrRoot: THREE.Material | THREE.Object3D,
  opts: RealisticSkinOptions = {},
): RealisticSkinHandle {
  const lut = bakePreIntegratedSkinLUT(opts.lutWidth ?? 256, opts.lutHeight ?? 64);
  const materials = collectSkinTargets(materialOrRoot, opts.enableMaskLayer ?? true);

  const uniforms: SkinUniformBlock = {
    uSkinLut: { value: lut },
    uSkinCurvatureScale: { value: clamp(opts.curvatureScale ?? 0.025, 0.005, 2) },
    uSkinSssStrength: { value: clamp(opts.sssStrength ?? 0.85, 0, 1) },
    uSkinPoreStrength: { value: clamp(opts.poreStrength ?? 0.35, 0, 1) },
    uSkinPoreScale: { value: clamp(opts.poreScale ?? 95, 8, 512) },
    uSkinWetness: { value: clamp(opts.wetness ?? 0, 0, 1) },
    uSkinFlush: { value: clamp(opts.flush ?? 0, 0, 1) },
    uSkinMelanin: { value: clamp(opts.melanin ?? 0, -1, 1) },
    uSkinTranslucency: { value: clamp(opts.translucency ?? 0.35, 0, 2) },
    uSkinSebumStrength: { value: clamp(opts.sebumStrength ?? 0.32, 0, 1.5) },
  };

  const detachers: (() => void)[] = [];
  for (const mat of materials) {
    const detach = attachMaterialShaderHook(mat, "real-actor-skin", "ra-skin-v1", (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", SKIN_VERTEX_PARS)
        .replace("#include <project_vertex>", SKIN_VERTEX_PROJECT);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", SKIN_FRAGMENT_PARS)
        .replace("#include <lights_physical_pars_fragment>", SKIN_LIGHTS_PARS_PATCH)
        .replace("#include <color_fragment>", SKIN_COLOR_PATCH)
        .replace("#include <roughnessmap_fragment>", SKIN_ROUGHNESS_PATCH)
        .replace("#include <normal_fragment_maps>", SKIN_NORMAL_PATCH)
        .replace("#include <lights_physical_fragment>", SKIN_PHYSICAL_PATCH);
    });
    detachers.push(detach);
  }

  const handle: RealisticSkinHandle = {
    materials,
    lut,
    get wetness() {
      return uniforms.uSkinWetness.value;
    },
    set wetness(v: number) {
      uniforms.uSkinWetness.value = clamp(v, 0, 1);
    },
    get flush() {
      return uniforms.uSkinFlush.value;
    },
    set flush(v: number) {
      uniforms.uSkinFlush.value = clamp(v, 0, 1);
    },
    get melanin() {
      return uniforms.uSkinMelanin.value;
    },
    set melanin(v: number) {
      uniforms.uSkinMelanin.value = clamp(v, -1, 1);
    },
    get poreStrength() {
      return uniforms.uSkinPoreStrength.value;
    },
    set poreStrength(v: number) {
      uniforms.uSkinPoreStrength.value = clamp(v, 0, 1);
    },
    get sssStrength() {
      return uniforms.uSkinSssStrength.value;
    },
    set sssStrength(v: number) {
      uniforms.uSkinSssStrength.value = clamp(v, 0, 1);
    },
    get translucency() {
      return uniforms.uSkinTranslucency.value;
    },
    set translucency(v: number) {
      uniforms.uSkinTranslucency.value = clamp(v, 0, 2);
    },
    setWetness(v: number) {
      uniforms.uSkinWetness.value = clamp(v, 0, 1);
    },
    setFlush(v: number) {
      uniforms.uSkinFlush.value = clamp(v, 0, 1);
    },
    setMelanin(v: number) {
      uniforms.uSkinMelanin.value = clamp(v, -1, 1);
    },
    setPoreStrength(v: number) {
      uniforms.uSkinPoreStrength.value = clamp(v, 0, 1);
    },
    setSssStrength(v: number) {
      uniforms.uSkinSssStrength.value = clamp(v, 0, 1);
    },
    setTranslucency(v: number) {
      uniforms.uSkinTranslucency.value = clamp(v, 0, 2);
    },
    dispose() {
      for (const detach of detachers) detach();
      detachers.length = 0;
    },
  };

  return handle;
}
