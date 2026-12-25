import {
  Fn,
  bool,
  cameraPosition,
  cameraViewMatrix,
  dFdx,
  dFdy,
  diffuseColor,
  diffuseContribution,
  faceDirection,
  fwidth,
  int,
  iridescenceIOR,
  iridescenceThickness,
  materialReference,
  metalness,
  mix,
  modelViewProjection,
  modelWorldMatrix,
  normalView,
  normalViewGeometry,
  normalWorldGeometry,
  positionGeometry,
  positionView,
  positionViewDirection,
  positionWorld,
  reference,
  screenCoordinate,
  smoothstep,
  specularColor,
  specularColorBlended,
  specularF90,
  step,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import {
  addMaterialHook,
  getMaterialHookUniforms,
  hasMaterialHook,
  type HookUniform,
  type MaterialStages,
  type NodeOf,
  unshadowedLightColor,
} from "./material-hooks";
import { atmosphere, common, hash, noise, shading, water } from "./shader-functions";
import { samplerOf, wgslLibrary } from "./wgsl-library";

const elementOf = <T extends string>(node: THREE.Node, i: number) =>
  (node as unknown as { element(i: number): NodeOf<T> }).element(i);

const viewDirectionOf = (world: THREE.Node) =>
  cameraViewMatrix.mul(vec4(world as NodeOf<"vec3">, 0)).xyz;

const WEATHERING_TIME_UNIFORMS = new WeakMap<THREE.Material, HookUniform<number>>();
const WIND_HANDLES = new WeakMap<THREE.Material, FoliageWindHandle>();
const CAUSTICS_TIME_UNIFORMS = new WeakMap<THREE.Material, HookUniform<number>>();
const REALISM_DEFAULTS_HOOKED = new WeakSet<THREE.Material>();

export interface WaterAbsorptionOptions {
  surfaceY?: number;
  absorptionRgb?: readonly [number, number, number];
  deepColor?: THREE.ColorRepresentation;
  fogDensity?: number;
}

const absorption = wgslLibrary(`
fn fsWaterAbsorb(light: vec3f, eye: vec3f, at: vec3f, surfaceY: f32, absorb: vec3f, deep: vec3f, fogDensity: f32) -> vec3f {
  let submerged = min(eye.y, surfaceY) - min(at.y, surfaceY);
  var part = 0.0;
  if (eye.y < surfaceY && at.y < surfaceY) {
    part = 1.0;
  } else if (at.y < surfaceY || eye.y < surfaceY) {
    part = saturate(abs(submerged) / max(abs(eye.y - at.y), 0.0001));
  }
  let path = distance(eye, at) * part;
  let fog = mix(deep, deep * 0.25, saturate((surfaceY - at.y) / 12.0));
  return mix(light * exp(-path * absorb), fog, 1.0 - exp(-path * fogDensity));
}
`);

export function applyWaterAbsorption<T extends THREE.Material>(
  material: T,
  opts: WaterAbsorptionOptions = {},
): T {
  if (hasMaterialHook(material, "water-absorption")) return material;

  const surfaceY = opts.surfaceY ?? 0;
  const rgb = opts.absorptionRgb ?? [0.06, 0.03, 0.019];
  const deepColor = new THREE.Color(opts.deepColor ?? "#0b3352");
  const fogDensity = opts.fogDensity ?? 0.092;

  addMaterialHook(material, {
    id: "water-absorption",
    key: "water-absorption",
    uniforms: {
      uWaterSurfaceY: { value: surfaceY },
      uWaterAbsorption: { value: new THREE.Vector3(rgb[0], rgb[1], rgb[2]) },
      uWaterDeepColor: { value: deepColor },
      uWaterFogDensity: { value: fogDensity },
    },
    nodes: (u) => ({
      output: (c) =>
        vec4(
          absorption.fsWaterAbsorb(
            c.rgb,
            cameraPosition,
            positionWorld,
            u.uWaterSurfaceY,
            u.uWaterAbsorption,
            u.uWaterDeepColor,
            u.uWaterFogDensity,
          ),
          c.a,
        ),
    }),
  });
  return material;
}

export interface UnderFurnitureOverhang {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  strength?: number;
}

const underFurniture = wgslLibrary(`
fn fsOpenSide(depth: f32, h: f32) -> f32 {
  return 0.5 * (1.0 - depth / sqrt(depth * depth + h * h));
}

fn fsUnderFurnitureSky(p: vec3f, bounds: vec4f, heightStrength: vec2f) -> f32 {
  let h = heightStrength.x - p.y;
  if (h <= 0.0) { return 1.0; }
  let x = max(fsOpenSide(p.x - bounds.x, h), fsOpenSide(bounds.y - p.x, h));
  let z = max(fsOpenSide(p.z - bounds.z, h), fsOpenSide(bounds.w - p.z, h));
  return mix(1.0, saturate(max(x, z)), saturate(heightStrength.y));
}
`);

export function applyUnderFurnitureAO<T extends THREE.Material>(
  material: T,
  overhang: UnderFurnitureOverhang,
): T {
  if (hasMaterialHook(material, "under-furniture-ao")) return material;

  const minX = Math.min(overhang.minX, overhang.maxX);
  const maxX = Math.max(overhang.minX, overhang.maxX);
  const minZ = Math.min(overhang.minZ, overhang.maxZ);
  const maxZ = Math.max(overhang.minZ, overhang.maxZ);
  const strength = overhang.strength ?? 1.0;

  addMaterialHook(material, {
    id: "under-furniture-ao",
    key: "under-furniture-ao",
    uniforms: {
      uUnderFurnBounds: { value: new THREE.Vector4(minX, maxX, minZ, maxZ) },
      uUnderFurnHeightStrength: { value: new THREE.Vector2(overhang.height, strength) },
    },
    nodes: (u) => ({
      lights: ({ indirectDiffuse }) => {
        indirectDiffuse.mulAssign(
          underFurniture.fsUnderFurnitureSky(
            positionWorld,
            u.uUnderFurnBounds,
            u.uUnderFurnHeightStrength,
          ),
        );
      },
    }),
  });
  return material;
}

export interface PatchyAntiTilingOptions {
  scale?: number;
  tintStrength?: number;
  roughnessSpread?: number;
  normalDampen?: number;
}

const patchy = wgslLibrary(
  `
fn fsPatchNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let t = fract(p);
  let f = t * t * (3.0 - 2.0 * t);
  return mix(
    mix(fsHash12(i), fsHash12(i + vec2f(1.0, 0.0)), f.x),
    mix(fsHash12(i + vec2f(0.0, 1.0)), fsHash12(i + vec2f(1.0, 1.0)), f.x),
    f.y
  );
}

fn fsPatchDry(xz: vec2f, scale: f32) -> f32 {
  return fsPatchNoise(xz * (scale * 1.7) + vec2f(17.0, 9.0));
}

fn fsPatchTint(xz: vec2f, scale: f32, tint: f32) -> vec3f {
  let broad = fsPatchNoise(xz * scale) * 0.65 + fsPatchNoise(xz * (scale * 3.1)) * 0.35;
  let dry = smoothstep(0.52, 0.86, fsPatchDry(xz, scale));
  let lush = mix(vec3f(1.0 - tint), vec3f(1.0 + tint * 0.4), broad);
  let warm = mix(vec3f(1.0), vec3f(1.0 + tint * 0.6, 1.0 + tint * 0.2, 1.0 - tint * 0.6), dry);
  return lush * warm;
}
`,
  hash,
);

export function applyPatchyAntiTiling<T extends THREE.Material>(
  material: T,
  opts: PatchyAntiTilingOptions = {},
): T {
  if (hasMaterialHook(material, "patchy-anti-tiling")) return material;

  const scale = opts.scale ?? 0.08;
  const tintStrength = opts.tintStrength ?? 0.25;
  const roughnessSpread = opts.roughnessSpread ?? 0.12;
  const normalDampen = opts.normalDampen ?? 0;

  addMaterialHook(material, {
    id: "patchy-anti-tiling",
    key: "patchy-anti-tiling",
    uniforms: {
      uPatchScale: { value: scale },
      uPatchTintStrength: { value: tintStrength },
      uPatchRoughnessSpread: { value: roughnessSpread },
      uPatchNormalDampen: { value: normalDampen },
    },
    nodes: (u) => ({
      color: (c) =>
        vec4(
          c.rgb.mul(patchy.fsPatchTint(positionWorld.xz, u.uPatchScale, u.uPatchTintStrength)),
          c.a,
        ),
      roughness: (r) =>
        r
          .add(
            patchy
              .fsPatchDry(positionWorld.xz, u.uPatchScale)
              .sub(0.5)
              .mul(u.uPatchRoughnessSpread as NodeOf<"float">),
          )
          .clamp(0.04, 1),
      normal: (n) =>
        mix(
          n,
          normalViewGeometry.mul(faceDirection),
          u.uPatchNormalDampen.clamp(0, 0.95),
        ).normalize(),
    }),
  });
  return material;
}

export interface StochasticTilingOptions {
  scale?: number;
  rotationStrength?: number;
  contrast?: number;
  preserveDetailUv?: boolean;
}

const stochastic = wgslLibrary(`
fn fsStochLattice(p: vec2f) -> mat3x3f {
  let row = p.y * 1.15470053838;
  let lattice = vec2f(p.x - 0.5 * row, row);
  let base = floor(lattice);
  let f = fract(lattice);
  var tip = vec2f(0.0);
  var w = vec3f(1.0 - f.x - f.y, f.x, f.y);
  if (f.x + f.y > 1.0) {
    tip = vec2f(1.0);
    w = vec3f(f.x + f.y - 1.0, 1.0 - f.y, 1.0 - f.x);
  }
  return mat3x3f(
    vec3f(base + tip, w.x),
    vec3f(base + vec2f(1.0, 0.0), w.y),
    vec3f(base + vec2f(0.0, 1.0), w.z)
  );
}

fn fsStochWeights(tri: mat3x3f, contrast: f32) -> vec3f {
  let w = pow(max(vec3f(tri[0].z, tri[1].z, tri[2].z), vec3f(0.0)), vec3f(max(contrast, 1.0)));
  return w / max(w.x + w.y + w.z, 1e-6);
}

fn fsStochTurn(seed: f32, amount: f32) -> mat2x2f {
  let a = 6.283185307179586 * seed * amount;
  let cs = normalize(vec2f(cos(a), sin(a)));
  return mat2x2f(cs.x, cs.y, -cs.y, cs.x);
}
`);

const STOCHASTIC_DETAIL_MAPS = new Set(["alphaMap", "emissiveMap", "aoMap"]);

export function applyStochasticTiling<T extends THREE.Material>(
  material: T,
  opts: StochasticTilingOptions = {},
): T {
  if (
    hasMaterialHook(material, "stochastic-tiling") ||
    material.customProgramCacheKey().includes(":hex-tiling")
  ) {
    return material;
  }

  const scale = opts.scale ?? 1.0;
  const rotationStrength = THREE.MathUtils.clamp(opts.rotationStrength ?? 1.0, 0, 1);
  const contrast = Math.max(opts.contrast ?? 2.0, 1.0);
  const preserveDetailUv = opts.preserveDetailUv ?? false;

  addMaterialHook(material, {
    id: "stochastic-tiling",
    key: preserveDetailUv ? "stochastic-tiling-detail" : "stochastic-tiling",
    uniforms: {
      uStochScale: { value: scale },
      uStochRotation: { value: rotationStrength },
      uStochContrast: { value: contrast },
    },
    nodes: (u) => ({
      sample(map, at, name, next) {
        if (preserveDetailUv && STOCHASTIC_DETAIL_MAPS.has(name)) return next(map, at);
        const lattice = stochastic.fsStochLattice(at.mul(u.uStochScale)).toVar();
        const weights = stochastic.fsStochWeights(lattice, u.uStochContrast).toVar();
        const [dx, dy] = [dFdx(at).toVar(), dFdy(at).toVar()];
        const total = vec4(0).toVar();
        for (let i = 0; i < 3; i++) {
          const seed = hash.fsHash32(elementOf<"vec3">(lattice, i).xy).toVar();
          const turn = stochastic.fsStochTurn(seed.x, u.uStochRotation).toVar();
          const texel = map
            .sample(turn.mul(at).add(seed.yz))
            .grad(turn.mul(dx) as never, turn.mul(dy) as never) as unknown as NodeOf<"vec4">;
          const value =
            name === "normalMap"
              ? vec4(texel.xy.mul(2).sub(1).mul(turn).mul(0.5).add(0.5), texel.zw)
              : texel;
          total.addAssign(value.mul(elementOf<"float">(weights, i)));
        }
        return total;
      },
    }),
  });
  return material;
}

export interface SurfaceWeatheringTopCoat {
  color?: THREE.ColorRepresentation;
  strength?: number;
  slopeMin?: number;
  slopeMax?: number;
  scale?: number;
  roughness?: number;
}

export interface SurfaceWeatheringWetBand {
  height?: number;
  fadeHeight?: number;
  darken?: number;
  roughness?: number;
  noiseHeight?: number;
  scale?: number;
  porosity?: number;
  capillaryDarken?: number;
  capillaryRoughness?: number;
  waterF0?: boolean;
  glaze?: number;
}

export interface SurfaceWeatheringGrime {
  strength?: number;
  scale?: number;
  color?: THREE.ColorRepresentation;
  roughnessSpread?: number;
}

export interface SurfaceWeatheringRainRipples {
  strength?: number;
  scale?: number;
  speed?: number;
  slopeMin?: number;
  wetness?: number;
  porosity?: number;
}

export interface SurfaceWeatheringSnow {
  strength?: number;
  color?: THREE.ColorRepresentation;
  windDir?: readonly [number, number, number] | THREE.Vector3;
  slopeMin?: number;
  slopeMax?: number;
  scale?: number;
  roughness?: number;
  glintStrength?: number;
  glintScale?: number;
}

export interface SurfaceWeatheringEdgeWear {
  strength?: number;
  color?: THREE.ColorRepresentation;
  scale?: number;
  roughness?: number;
  metalness?: number;
  threshold?: number;
}

export interface SurfaceWeatheringPeelingPaint {
  strength?: number;
  undercoatColor?: THREE.ColorRepresentation;
  undercoatRoughness?: number;
  scale?: number;
  curlStrength?: number;
}

export interface SurfaceWeatheringOptions {
  topCoat?: SurfaceWeatheringTopCoat;
  wetBand?: SurfaceWeatheringWetBand;
  grime?: SurfaceWeatheringGrime;
  porosity?: number;
  capillaryDarken?: number;
  capillaryRoughness?: number;
  waterF0?: boolean;
  glaze?: number;
  rainRipples?: SurfaceWeatheringRainRipples;
  snow?: SurfaceWeatheringSnow;
  edgeWear?: SurfaceWeatheringEdgeWear;
  peelingPaint?: SurfaceWeatheringPeelingPaint;
  timeUniform?: HookUniform<number>;
}

const weather = wgslLibrary(
  `
fn fsWeatherMasks(wp: vec3f, wn: vec3f, grime: vec3f, top: vec4f, wet: vec4f, wetEnabled: f32) -> vec4f {
  var grimeMask = 0.0;
  var grimeBroad = 0.5;
  if (grime.x > 0.0001 || abs(grime.z) > 0.0001) {
    grimeBroad = 0.5 + 0.5 * fsFbm3(wp * grime.y, 3);
    let uv = wp.xz * grime.y + vec2f(wp.y * grime.y * 0.5, -wp.y * grime.y * 0.35);
    let warped = 0.5 + 0.5 * fsWarpedFbm(uv, 0.7, 2);
    let cavity = 1.0 - smoothstep(0.0, 0.18, fsVoronoiBorder(uv * 2.2, 0.85).x);
    grimeMask = saturate((0.55 * warped + 0.45 * grimeBroad + 0.35 * cavity) * grime.x);
  }
  var topMask = 0.0;
  if (top.x > 0.0001) {
    let breakup = 0.5 + 0.5 * fsFbm3(wp * top.w, 3);
    topMask = saturate(smoothstep(top.y, top.z, wn.y) * smoothstep(0.22, 0.78, breakup) * top.x);
  }
  var wetMask = 0.0;
  if (wetEnabled > 0.5) {
    let edge = wet.x + fsFbm2(wp.xz * wet.w, 3) * wet.z;
    wetMask = 1.0 - smoothstep(edge, edge + max(wet.y, 1e-4), wp.y);
  }
  return vec4f(grimeMask, topMask, wetMask, grimeBroad);
}

fn fsWeatherSoak(paint: vec3f, wet: f32, band: bool, darken: f32, porosity: f32, capillary: f32, glaze: f32) -> vec3f {
  var c = paint;
  if (band && capillary <= 0.0001) {
    if (porosity > 0.0001 && wet > 0.0001) {
      c = pow(max(c, vec3f(0.0)), vec3f(mix(1.0, 2.2, porosity * wet)));
    } else {
      c *= mix(1.0, 1.0 - clamp(darken, 0.0, 0.9), wet);
    }
  }
  if (capillary > 0.0001 && wet > 0.0001) {
    c *= mix(1.0, mix(1.0, mix(0.35, 0.76, glaze), saturate(capillary)), wet);
  }
  return c;
}

fn fsWeatherSheen(dry: f32, wet: f32, band: bool, wetRough: f32, porosity: f32, capillary: f32) -> f32 {
  var r = dry;
  if (band && capillary < 0.0) {
    var goal = min(r, wetRough);
    if (porosity > 0.0001) { goal = mix(r, goal, saturate(0.4 + 0.6 * porosity)); }
    r = mix(r, goal, wet);
  }
  if (capillary >= 0.0) { r = mix(r, min(r, capillary), wet); }
  return r;
}

fn fsWeatherRainRipples(xz: vec2f, time: f32, strength: f32, scale: f32, speed: f32) -> vec2f {
  let p = xz * scale;
  let cell = floor(p);
  let f = fract(p);
  var grad = vec2f(0.0);
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let g = vec2f(f32(i), f32(j));
      let rnd = fsHash32(cell + g);
      let t = fract(time * speed + rnd.z);
      let delta = f - (g + 0.15 + 0.7 * rnd.xy);
      let d = length(delta);
      let band = d - t * 1.45;
      let env = exp(-band * band * 26.0) * (1.0 - t) * (1.0 - t) * smoothstep(0.0, 0.08, t);
      grad += (delta / max(d, 1e-4)) * (cos(band * 26.0) * env);
    }
  }
  return grad * strength;
}

fn fsWeatherSnowMask(wp: vec3f, wn: vec3f, dir: vec3f, strength: f32, slopeMin: f32, slopeMax: f32, scale: f32) -> f32 {
  let slope = smoothstep(slopeMin, slopeMax, dot(wn, dir));
  let breakup = 0.5 + 0.5 * fsFbm3(wp * scale, 3);
  return saturate(slope * smoothstep(0.25, 0.78, breakup) * strength);
}

fn fsWeatherSnowGlint(wp: vec3f, wn: vec3f, toEye: vec3f, dir: vec3f, scale: f32) -> f32 {
  let gp = wp * scale;
  let cell = floor(gp);
  let grain = normalize(wn + (fsHash33(cell) * 2.0 - 1.0) * 0.65);
  let spec = pow(max(dot(grain, normalize(toEye + dir)), 0.0), 48.0);
  let footprint = max(length(fwidth(gp)), 0.01);
  let sparse = step(0.84, fsHash13(cell + vec3f(19.0, 7.0, 31.0)));
  return spec * clamp(1.0 / (1.0 + footprint * 1.8), 0.08, 1.0) * sparse;
}

fn fsWeatherEdgeWear(wp: vec3f, wn: vec3f, strength: f32, scale: f32, threshold: f32) -> f32 {
  let curve = saturate(length(fwidth(wn)) / max(length(fwidth(wp)), 1e-4) * 0.25);
  let breakup = 0.5 + 0.5 * fsFbm3(wp * scale, 3);
  let raw = smoothstep(threshold, min(threshold + 0.35, 0.99), curve * 0.7 + breakup * 0.45);
  return saturate(raw * strength);
}

fn fsWeatherPeel(wp: vec3f, strength: f32, scale: f32) -> vec3f {
  let uv = wp.xz * scale + vec2f(wp.y * scale * 0.7, -wp.y * scale * 0.4);
  let vor = fsVoronoiBorder(uv, 0.85);
  let broad = 0.5 + 0.5 * fsFbm3(wp * (scale * 0.55), 3);
  let flake = smoothstep(0.42, 0.68, broad) * strength;
  let bare = smoothstep(0.06, 0.14, vor.x) * flake;
  let rim = (1.0 - smoothstep(0.0, 0.12, abs(vor.x - 0.1))) * flake;
  return vec3f(saturate(bare), saturate(rim), vor.y);
}
`,
  hash,
  noise,
);

export function updateSurfaceWeatheringTime(material: THREE.Material, t: number): void {
  const safeT = Number.isFinite(t) ? t : 0;
  const u = WEATHERING_TIME_UNIFORMS.get(material);
  if (u) u.value = safeT;
  const shared = getMaterialHookUniforms(material).uWeatherTime as HookUniform | undefined;
  if (shared) shared.value = safeT;
}

export function applySurfaceWeathering<T extends THREE.Material>(
  material: T,
  opts: SurfaceWeatheringOptions = {},
): T {
  if (hasMaterialHook(material, "surface-weathering")) return material;

  const hasRain = opts.rainRipples !== undefined;
  const hasSnow = opts.snow !== undefined;
  const hasEdge = opts.edgeWear !== undefined;
  const hasPeel = opts.peelingPaint !== undefined;
  const rawCapDarken = opts.capillaryDarken ?? opts.wetBand?.capillaryDarken;
  const rawCapRough = opts.capillaryRoughness ?? opts.wetBand?.capillaryRoughness;
  const hasWaterF0 = opts.waterF0 === true || opts.wetBand?.waterF0 === true;
  const hasCapillary = rawCapDarken !== undefined || rawCapRough !== undefined || hasWaterF0;
  const hasCapillaryOnly = opts.wetBand === undefined && !hasRain && hasCapillary;
  const hasAnyExplicit =
    opts.topCoat !== undefined ||
    opts.wetBand !== undefined ||
    opts.grime !== undefined ||
    hasRain ||
    hasSnow ||
    hasEdge ||
    hasPeel ||
    hasCapillary;
  const top = opts.topCoat;
  const wet = opts.wetBand;
  const grime = opts.grime ?? (hasAnyExplicit ? undefined : {});

  const topColor = new THREE.Color(top?.color ?? "#8a8578");
  const topStrength = top ? (top.strength ?? 0.45) : 0;
  const topSlopeMin = top?.slopeMin ?? 0.55;
  const topSlopeMax = top?.slopeMax ?? 0.88;
  const topScale = top?.scale ?? 1.4;
  const topRoughness = top?.roughness ?? 0.92;

  const wetEnabled = wet !== undefined ? 1 : 0;
  const wetHeight = wet?.height ?? 0.25;
  const wetFadeHeight = wet?.fadeHeight ?? 0.35;
  const wetDarken = wet?.darken ?? 0.42;
  const wetRoughness = wet?.roughness ?? 0.14;
  const wetNoiseHeight = wet?.noiseHeight ?? 0.08;
  const wetScale = wet?.scale ?? 1.6;
  const wetPorosity = THREE.MathUtils.clamp(
    wet?.porosity ?? opts.rainRipples?.porosity ?? opts.porosity ?? 0,
    0,
    1,
  );
  const capillaryDarken = THREE.MathUtils.clamp(rawCapDarken ?? 0, 0, 1);
  const capillaryRoughness =
    typeof rawCapRough === "number" && Number.isFinite(rawCapRough)
      ? THREE.MathUtils.clamp(rawCapRough, 0.04, 1)
      : -1;
  const capillaryGlaze = THREE.MathUtils.clamp(opts.glaze ?? wet?.glaze ?? 0, 0, 1);

  const grimeStrength = grime ? (grime.strength ?? 0.18) : 0;
  const grimeScale = grime?.scale ?? 0.65;
  const grimeColor = new THREE.Color(grime?.color ?? "#2a251f");
  const grimeRoughSpread = grime ? (grime.roughnessSpread ?? 0.12) : 0;

  const timeUniform: HookUniform<number> = opts.timeUniform ?? { value: 0 };
  WEATHERING_TIME_UNIFORMS.set(material, timeUniform);

  const keyFlags = [
    hasRain ? "rain" : "",
    hasSnow ? "snow" : "",
    hasEdge ? "edge" : "",
    hasPeel ? "peel" : "",
    hasWaterF0 ? "waterf0" : "",
  ]
    .filter(Boolean)
    .join("-");
  const cacheKey = keyFlags ? `surface-weathering-${keyFlags}` : "surface-weathering";

  const uniforms: Record<string, HookUniform> = {
    uWeatherTopColor: { value: topColor },
    uWeatherTopStrength: { value: topStrength },
    uWeatherTopSlopeMin: { value: topSlopeMin },
    uWeatherTopSlopeMax: { value: topSlopeMax },
    uWeatherTopScale: { value: topScale },
    uWeatherTopRoughness: { value: topRoughness },
    uWeatherWetEnabled: { value: wetEnabled },
    uWeatherWetHeight: { value: wetHeight },
    uWeatherWetFadeHeight: { value: wetFadeHeight },
    uWeatherWetDarken: { value: wetDarken },
    uWeatherWetRoughness: { value: wetRoughness },
    uWeatherWetNoiseHeight: { value: wetNoiseHeight },
    uWeatherWetScale: { value: wetScale },
    uWeatherWetPorosity: { value: wetPorosity },
    uWeatherCapillaryDarken: { value: capillaryDarken },
    uWeatherCapillaryRoughness: { value: capillaryRoughness },
    uWeatherCapillaryGlaze: { value: capillaryGlaze },
    uWeatherCapillaryOnly: { value: hasCapillaryOnly ? 1 : 0 },
    uWeatherWaterF0: { value: hasWaterF0 ? 1 : 0 },
    uWeatherGrimeStrength: { value: grimeStrength },
    uWeatherGrimeScale: { value: grimeScale },
    uWeatherGrimeColor: { value: grimeColor },
    uWeatherGrimeRoughSpread: { value: grimeRoughSpread },
  };

  if (hasRain) {
    const rain = opts.rainRipples!;
    uniforms.uWeatherTime = timeUniform;
    uniforms.uWeatherRippleStrength = { value: Math.max(rain.strength ?? 0.45, 0) };
    uniforms.uWeatherRippleScale = { value: Math.max(rain.scale ?? 2.2, 0.05) };
    uniforms.uWeatherRippleSpeed = { value: Math.max(rain.speed ?? 1.15, 0.01) };
    uniforms.uWeatherRippleSlopeMin = {
      value: THREE.MathUtils.clamp(rain.slopeMin ?? 0.65, 0, 0.99),
    };
    uniforms.uWeatherRippleWetness = { value: THREE.MathUtils.clamp(rain.wetness ?? 0.7, 0, 1) };
  }

  if (hasSnow) {
    const snow = opts.snow!;
    const rawWind =
      snow.windDir instanceof THREE.Vector3
        ? snow.windDir.clone()
        : new THREE.Vector3(...(snow.windDir ?? [0, 0, 0]));
    const snowDir = new THREE.Vector3(0, 1, 0).addScaledVector(rawWind, 0.55).normalize();
    uniforms.uWeatherSnowStrength = { value: THREE.MathUtils.clamp(snow.strength ?? 0.75, 0, 1) };
    uniforms.uWeatherSnowColor = { value: new THREE.Color(snow.color ?? "#e8eef5") };
    uniforms.uWeatherSnowDir = { value: snowDir };
    uniforms.uWeatherSnowSlopeMin = { value: snow.slopeMin ?? 0.45 };
    uniforms.uWeatherSnowSlopeMax = { value: snow.slopeMax ?? 0.85 };
    uniforms.uWeatherSnowScale = { value: Math.max(snow.scale ?? 1.3, 0.05) };
    uniforms.uWeatherSnowRoughness = {
      value: THREE.MathUtils.clamp(snow.roughness ?? 0.62, 0.05, 1),
    };
    uniforms.uWeatherSnowGlintStrength = { value: Math.max(snow.glintStrength ?? 0.65, 0) };
    uniforms.uWeatherSnowGlintScale = { value: Math.max(snow.glintScale ?? 42.0, 1.0) };
  }

  if (hasEdge) {
    const edge = opts.edgeWear!;
    uniforms.uWeatherEdgeStrength = { value: THREE.MathUtils.clamp(edge.strength ?? 0.55, 0, 1) };
    uniforms.uWeatherEdgeColor = { value: new THREE.Color(edge.color ?? "#c4bdb2") };
    uniforms.uWeatherEdgeScale = { value: Math.max(edge.scale ?? 3.0, 0.05) };
    uniforms.uWeatherEdgeRoughness = {
      value: THREE.MathUtils.clamp(edge.roughness ?? 0.32, 0.04, 1),
    };
    uniforms.uWeatherEdgeMetalness = { value: THREE.MathUtils.clamp(edge.metalness ?? 0.6, 0, 1) };
    uniforms.uWeatherEdgeThreshold = {
      value: THREE.MathUtils.clamp(edge.threshold ?? 0.42, 0.05, 0.95),
    };
  }

  if (hasPeel) {
    const peel = opts.peelingPaint!;
    uniforms.uWeatherPeelStrength = { value: THREE.MathUtils.clamp(peel.strength ?? 0.6, 0, 1) };
    uniforms.uWeatherPeelUndercoat = { value: new THREE.Color(peel.undercoatColor ?? "#5c4d42") };
    uniforms.uWeatherPeelUnderRough = {
      value: THREE.MathUtils.clamp(peel.undercoatRoughness ?? 0.88, 0.04, 1),
    };
    uniforms.uWeatherPeelScale = { value: Math.max(peel.scale ?? 2.4, 0.05) };
    uniforms.uWeatherPeelCurl = { value: THREE.MathUtils.clamp(peel.curlStrength ?? 0.35, 0, 1) };
  }

  addMaterialHook(material, {
    id: "surface-weathering",
    key: cacheKey,
    uniforms,
    nodes(u) {
      const [at, up] = [positionWorld, normalWorldGeometry];
      const masks = weather
        .fsWeatherMasks(
          at,
          up,
          vec3(u.uWeatherGrimeStrength, u.uWeatherGrimeScale, u.uWeatherGrimeRoughSpread),
          vec4(
            u.uWeatherTopStrength,
            u.uWeatherTopSlopeMin,
            u.uWeatherTopSlopeMax,
            u.uWeatherTopScale,
          ),
          vec4(
            u.uWeatherWetHeight,
            u.uWeatherWetFadeHeight,
            u.uWeatherWetNoiseHeight,
            u.uWeatherWetScale,
          ),
          u.uWeatherWetEnabled,
        )
        .toVar();
      const rain = hasRain
        ? smoothstep(u.uWeatherRippleSlopeMin, u.uWeatherRippleSlopeMin.add(0.2).min(1), up.y)
            .mul(u.uWeatherRippleWetness)
            .toVar()
        : null;
      const wetness = (
        rain
          ? masks.z.max(rain).saturate()
          : u.uWeatherCapillaryOnly.greaterThan(0.5).select(smoothstep(0.45, 0.8, up.y), masks.z)
      ).toVar();
      const band = hasRain ? bool(true) : u.uWeatherWetEnabled.greaterThan(0.5);
      const peel = hasPeel
        ? weather.fsWeatherPeel(at, u.uWeatherPeelStrength, u.uWeatherPeelScale).toVar()
        : null;
      const edge = hasEdge
        ? weather
            .fsWeatherEdgeWear(
              at,
              up,
              u.uWeatherEdgeStrength,
              u.uWeatherEdgeScale,
              u.uWeatherEdgeThreshold,
            )
            .toVar()
        : null;
      const snow = hasSnow
        ? weather
            .fsWeatherSnowMask(
              at,
              up,
              u.uWeatherSnowDir,
              u.uWeatherSnowStrength,
              u.uWeatherSnowSlopeMin,
              u.uWeatherSnowSlopeMax,
              u.uWeatherSnowScale,
            )
            .toVar()
        : null;

      const stages: MaterialStages = {
        color(c) {
          let paint = mix(mix(c.rgb, u.uWeatherGrimeColor, masks.x), u.uWeatherTopColor, masks.y);
          if (peel)
            paint = mix(paint, u.uWeatherPeelUndercoat, peel.x).mul(
              mix(1, 0.62, peel.y.mul(u.uWeatherPeelCurl)),
            );
          if (edge) paint = mix(paint, u.uWeatherEdgeColor, edge);
          if (snow) paint = mix(paint, u.uWeatherSnowColor, snow);
          return vec4(
            weather.fsWeatherSoak(
              paint,
              wetness,
              band,
              u.uWeatherWetDarken,
              u.uWeatherWetPorosity,
              u.uWeatherCapillaryDarken,
              u.uWeatherCapillaryGlaze,
            ),
            c.a,
          );
        },
        roughness(r) {
          let rough = mix(
            r
              .add(masks.w.sub(0.5).mul(u.uWeatherGrimeRoughSpread))
              .add(masks.x.mul(0.14))
              .clamp(0.04, 1),
            u.uWeatherTopRoughness,
            masks.y,
          );
          if (peel) rough = mix(rough, u.uWeatherPeelUnderRough, peel.x);
          if (edge) rough = mix(rough, u.uWeatherEdgeRoughness, edge);
          if (snow) rough = mix(rough, u.uWeatherSnowRoughness, snow);
          return weather.fsWeatherSheen(
            rough,
            wetness,
            band,
            u.uWeatherWetRoughness,
            u.uWeatherWetPorosity,
            u.uWeatherCapillaryRoughness,
          );
        },
      };
      if (edge) stages.metalness = (m) => mix(m, u.uWeatherEdgeMetalness, edge);
      if (hasWaterF0)
        stages.surface = () => {
          const film = wetness.mul(step(0.5, u.uWeatherWaterF0));
          specularColor.assign(mix(specularColor.rgb, vec3(0.02006), film));
          specularColorBlended.assign(mix(specularColor.rgb, diffuseColor.rgb, metalness));
        };
      if (rain || peel)
        stages.normal = (n) => {
          let bent = n;
          if (rain) {
            const slope = weather
              .fsWeatherRainRipples(
                at.xz,
                u.uWeatherTime,
                u.uWeatherRippleStrength,
                u.uWeatherRippleScale,
                u.uWeatherRippleSpeed,
              )
              .mul(rain)
              .toVar();
            bent = bent.sub(viewDirectionOf(vec3(slope.x, 0, slope.y))).normalize();
          }
          if (peel)
            bent = bent
              .add(
                viewDirectionOf(vec3(peel.z, 0.25, peel.z.negate())).mul(
                  peel.y.mul(u.uWeatherPeelCurl).mul(0.45),
                ),
              )
              .normalize();
          return bent;
        };
      if (snow)
        stages.lights = ({ directSpecular }) => {
          const glint = weather
            .fsWeatherSnowGlint(
              at,
              up,
              cameraPosition.sub(at).normalize(),
              u.uWeatherSnowDir,
              u.uWeatherSnowGlintScale,
            )
            .mul(u.uWeatherSnowGlintStrength)
            .mul(snow);
          directSpecular.addAssign(vec3(u.uWeatherSnowColor).mul(glint.mul(1.6)));
        };
      return stages;
    },
  });
  return material;
}

export interface HeightFogOptions {
  baseY?: number;
  density?: number;
  heightFalloff?: number;
  color?: THREE.ColorRepresentation;
  maxOpacity?: number;
  sunDir?: readonly [number, number, number] | THREE.Vector3;
  sunColor?: THREE.ColorRepresentation;
  sunScatter?: number;
  anisotropy?: number;
}

const heightFog = wgslLibrary(
  `
fn fsHeightFog(light: vec3f, eye: vec3f, at: vec3f, shape: vec3f, tint: vec3f, maxOpacity: f32, sunDir: vec3f, sunColor: vec3f, scatter: f32, anisotropy: f32) -> vec3f {
  let ray = at - eye;
  let far = length(ray);
  let dir = ray / max(far, 1e-5);
  let depth = fsHeightFogOpticalDepth(eye, dir, far, shape.x, shape.y, shape.z);
  var fog = tint;
  if (scatter > 0.0001) {
    fog += sunColor * (min(fsHgPhase(dot(dir, sunDir), anisotropy) * 4.0, 2.5) * scatter);
  }
  return mix(light, fog, clamp(1.0 - exp(-depth), 0.0, maxOpacity));
}
`,
  atmosphere,
);

export function applyHeightFog<T extends THREE.Material>(
  material: T,
  opts: HeightFogOptions = {},
): T {
  if (hasMaterialHook(material, "height-fog")) return material;

  const baseY = opts.baseY ?? 0;
  const density = Math.max(opts.density ?? 0.025, 0);
  const heightFalloff = Math.max(opts.heightFalloff ?? 0.18, 0);
  const color = new THREE.Color(opts.color ?? "#b8cbe0");
  const maxOpacity = THREE.MathUtils.clamp(opts.maxOpacity ?? 0.92, 0, 1);
  const rawSunDir =
    opts.sunDir instanceof THREE.Vector3
      ? opts.sunDir.clone()
      : new THREE.Vector3(...(opts.sunDir ?? [0.4, 0.35, -0.85]));
  if (rawSunDir.lengthSq() > 1e-8) rawSunDir.normalize();
  else rawSunDir.set(0, 1, 0);
  const sunColor = new THREE.Color(opts.sunColor ?? "#ffe2b0");
  const sunScatter = Math.max(
    opts.sunScatter ?? (opts.sunDir !== undefined || opts.sunColor !== undefined ? 0.35 : 0),
    0,
  );
  const anisotropy = THREE.MathUtils.clamp(opts.anisotropy ?? 0.72, -0.95, 0.95);

  addMaterialHook(material, {
    id: "height-fog",
    key: "height-fog",
    uniforms: {
      uHeightFogBaseY: { value: baseY },
      uHeightFogDensity: { value: density },
      uHeightFogFalloff: { value: heightFalloff },
      uHeightFogColor: { value: color },
      uHeightFogMaxOpacity: { value: maxOpacity },
      uHeightFogSunDir: { value: rawSunDir },
      uHeightFogSunColor: { value: sunColor },
      uHeightFogSunScatter: { value: sunScatter },
      uHeightFogAnisotropy: { value: anisotropy },
    },
    nodes: (u) => ({
      output: (c) =>
        vec4(
          heightFog.fsHeightFog(
            c.rgb,
            cameraPosition,
            positionWorld,
            vec3(u.uHeightFogBaseY, u.uHeightFogDensity, u.uHeightFogFalloff),
            u.uHeightFogColor,
            u.uHeightFogMaxOpacity,
            u.uHeightFogSunDir,
            u.uHeightFogSunColor,
            u.uHeightFogSunScatter,
            u.uHeightFogAnisotropy,
          ),
          c.a,
        ),
    }),
  });
  return material;
}

export type ProceduralReliefMode = "grain" | "plaster" | "brushed" | "stone" | "cracks";

export interface ProceduralReliefOptions {
  mode?: ProceduralReliefMode;
  scale?: number;
  strength?: number;
  roughnessJitter?: number;
}

const relief = wgslLibrary(
  `
fn fsReliefGrain(wp: vec3f) -> vec4f {
  let n0 = fsGradientNoiseD3(wp);
  let n1 = fsGradientNoiseD3(wp * 2.13 + vec3f(7.3, -4.1, 2.9));
  return vec4f(n0.x * 0.67 + n1.x * 0.33, n0.yzw * 0.67 + n1.yzw * (0.33 * 2.13));
}

fn fsReliefPlaster(wp: vec3f) -> vec4f {
  let n0 = fsGradientNoiseD3(wp * 0.45);
  let n1 = fsGradientNoiseD3(wp * 1.6 + vec3f(3.1, 5.7, -2.3));
  let n2 = fsGradientNoiseD3(wp * 4.5 + vec3f(-4.2, 2.8, 6.1));
  return vec4f(
    n0.x * 0.55 + n1.x * 0.30 + n2.x * 0.15,
    n0.yzw * (0.55 * 0.45) + n1.yzw * (0.30 * 1.6) + n2.yzw * (0.15 * 4.5)
  );
}

fn fsReliefBrushed(wp: vec3f) -> vec4f {
  let stretch = vec3f(0.18, 2.4, 2.4);
  let n0 = fsGradientNoiseD3(wp * stretch);
  let n1 = fsGradientNoiseD3(wp * (stretch * 2.3) + vec3f(5.3, -2.7, 1.9));
  return vec4f(n0.x * 0.7 + n1.x * 0.3, (n0.yzw * 0.7 + n1.yzw * (0.3 * 2.3)) * stretch);
}

fn fsReliefStone(wp: vec3f) -> vec4f {
  let n0 = fsGradientNoiseD3(wp * 0.7);
  let n1 = fsGradientNoiseD3(wp * 2.3 + vec3f(11.2, -6.4, 4.8));
  let g0 = -sign(n0.x) * n0.yzw * 0.7;
  let g1 = -sign(n1.x) * n1.yzw * 2.3;
  return vec4f((1.0 - abs(n0.x)) * 0.65 + (1.0 - abs(n1.x)) * 0.35 - 0.5, g0 * 0.65 + g1 * 0.35);
}

fn fsReliefCrack(uv: vec2f) -> f32 {
  return smoothstep(0.0, 0.085, fsVoronoiBorder(uv * 0.55, 0.88).x) - 1.0;
}

fn fsReliefCracks(wp: vec3f) -> vec4f {
  let uv = wp.xz + vec2f(wp.y * 0.63, -wp.y * 0.47);
  let eps = 0.012;
  let c0 = fsReliefCrack(uv);
  let du = (fsReliefCrack(uv + vec2f(eps, 0.0)) - c0) / eps;
  let dv = (fsReliefCrack(uv + vec2f(0.0, eps)) - c0) / eps;
  let fine = fsGradientNoiseD3(wp * 2.2);
  return vec4f(c0 + fine.x * 0.18, vec3f(du, 0.63 * du - 0.47 * dv, dv) + fine.yzw * (0.18 * 2.2));
}
`,
  noise,
);

const RELIEF_FIELDS: Readonly<Record<ProceduralReliefMode, (at: THREE.Node) => NodeOf<"vec4">>> = {
  grain: relief.fsReliefGrain,
  plaster: relief.fsReliefPlaster,
  brushed: relief.fsReliefBrushed,
  stone: relief.fsReliefStone,
  cracks: relief.fsReliefCracks,
};

export function applyProceduralRelief<T extends THREE.Material>(
  material: T,
  opts: ProceduralReliefOptions = {},
): T {
  if (hasMaterialHook(material, "procedural-relief")) return material;

  const mode: ProceduralReliefMode = opts.mode ?? "grain";
  if (!Object.hasOwn(RELIEF_FIELDS, mode)) {
    throw new Error(
      `Unknown procedural relief mode ${JSON.stringify(mode)}; expected ${Object.keys(RELIEF_FIELDS).join(" | ")}`,
    );
  }
  const scale = Math.max(opts.scale ?? 18.0, 1e-4);
  const strength = Math.max(opts.strength ?? 0.12, 0);
  const roughnessJitter = opts.roughnessJitter ?? 0.04;

  addMaterialHook(material, {
    id: "procedural-relief",
    key: `procedural-relief-${mode}`,
    uniforms: {
      uReliefScale: { value: scale },
      uReliefStrength: { value: strength },
      uReliefRoughJitter: { value: roughnessJitter },
    },
    nodes(u) {
      const field = RELIEF_FIELDS[mode](positionWorld.mul(u.uReliefScale)).toVar();
      return {
        roughness: (r) => r.add(field.x.mul(u.uReliefRoughJitter as NodeOf<"float">)).clamp(0.04, 1),
        normal(n) {
          const slope = viewDirectionOf(field.yzw).toVar();
          return n.sub(slope.sub(n.mul(slope.dot(n))).mul(u.uReliefStrength)).normalize();
        },
      };
    },
  });
  return material;
}

export type SssPresetId = "skin" | "foliage" | "wax" | "fabric";

export interface SssPreset {
  color: string;
  absorbRate: readonly [number, number, number];
  wrap: number;
  strength: number;
  distortion: number;
  power: number;
  thickness: number;
  ambient: number;
}

export const SSS_PRESET_IDS: readonly SssPresetId[] = ["skin", "foliage", "wax", "fabric"] as const;

export const SSS_PRESETS: Readonly<Record<SssPresetId, Readonly<SssPreset>>> = Object.freeze({
  skin: Object.freeze({
    color: "#d95b43",
    absorbRate: [0.35, 1.45, 2.25] as const,
    wrap: 0.42,
    strength: 0.55,
    distortion: 0.32,
    power: 3.2,
    thickness: 0.45,
    ambient: 0.12,
  }),
  foliage: Object.freeze({
    color: "#6ea832",
    absorbRate: [1.65, 0.42, 2.1] as const,
    wrap: 0.35,
    strength: 0.85,
    distortion: 0.42,
    power: 2.6,
    thickness: 0.22,
    ambient: 0.16,
  }),
  wax: Object.freeze({
    color: "#f2a65a",
    absorbRate: [0.25, 0.95, 1.85] as const,
    wrap: 0.55,
    strength: 0.75,
    distortion: 0.36,
    power: 2.4,
    thickness: 0.35,
    ambient: 0.18,
  }),
  fabric: Object.freeze({
    color: "#c8b29b",
    absorbRate: [0.75, 0.85, 0.95] as const,
    wrap: 0.48,
    strength: 0.42,
    distortion: 0.28,
    power: 2.0,
    thickness: 0.3,
    ambient: 0.1,
  }),
});

export interface SubsurfaceTranslucencyOptions {
  preset?: SssPresetId;
  color?: THREE.ColorRepresentation;
  absorbRate?: readonly [number, number, number];
  wrap?: number;
  strength?: number;
  distortion?: number;
  power?: number;
  thickness?: number;
  ambient?: number;
}

export function applySubsurfaceTranslucency<T extends THREE.Material>(
  material: T,
  opts: SubsurfaceTranslucencyOptions = {},
): T {
  if (hasMaterialHook(material, "subsurface-translucency")) return material;
  const presetId: SssPresetId = opts.preset ?? "skin";
  if (!Object.hasOwn(SSS_PRESETS, presetId)) {
    throw new Error(
      `Unknown SSS preset "${String(presetId)}". Available presets: ${SSS_PRESET_IDS.join(", ")}`,
    );
  }

  const base = SSS_PRESETS[presetId];
  const color = new THREE.Color(opts.color ?? base.color);
  const absorb = opts.absorbRate ?? base.absorbRate;
  const wrap = THREE.MathUtils.clamp(opts.wrap ?? base.wrap, 0, 1);
  const strength = Math.max(opts.strength ?? base.strength, 0);
  const distortion = THREE.MathUtils.clamp(opts.distortion ?? base.distortion, 0, 1);
  const power = Math.max(opts.power ?? base.power, 0.25);
  const thickness = THREE.MathUtils.clamp(opts.thickness ?? base.thickness, 0, 1);
  const ambient = Math.max(opts.ambient ?? base.ambient, 0);

  addMaterialHook(material, {
    id: "subsurface-translucency",
    key: "subsurface-translucency",
    uniforms: {
      uSssColor: { value: color },
      uSssAbsorbRate: { value: new THREE.Vector3(absorb[0], absorb[1], absorb[2]) },
      uSssWrap: { value: wrap },
      uSssStrength: { value: strength },
      uSssDistortion: { value: distortion },
      uSssPower: { value: power },
      uSssThickness: { value: thickness },
      uSssAmbient: { value: ambient },
    },
    nodes(u, context) {
      const tint = shading
        .fsLeafBeerTransmittance(u.uSssColor, u.uSssAbsorbRate, u.uSssThickness)
        .toVar();
      return {
        direct(light, next) {
          next();
          const toLight = light.lightDirection;
          const wrapped = shading
            .fsWrapDiffuse(normalView, toLight, u.uSssWrap)
            .sub(normalView.dot(toLight).max(0))
            .max(0);
          const through = shading.fsTranslucency(
            normalView,
            positionViewDirection,
            toLight,
            u.uSssDistortion,
            u.uSssPower,
            u.uSssThickness,
          );
          const front = tint.mul(wrapped).mul(diffuseContribution);
          const back = tint
            .mul(mix(vec3(1), diffuseContribution, 0.35))
            .mul(u.uSssStrength)
            .mul(through);
          light.reflectedLight.directDiffuse.addAssign(
            unshadowedLightColor(light, context)
              .mul(front.add(back))
              .mul(1 / Math.PI),
          );
        },
        lights({ indirectDiffuse }) {
          indirectDiffuse.mulAssign(tint.mul(u.uSssAmbient.mul(u.uSssThickness.oneMinus())).add(1));
        },
      };
    },
  });
  return material;
}

export type FoliageWindMode = "wind" | "underwater";

export interface FoliageWindOptions {
  mode?: FoliageWindMode;
  strength?: number;
  speed?: number;
  heightScale?: number;
  anchorY?: number;
  windDir?:
    | readonly [number, number]
    | readonly [number, number, number]
    | THREE.Vector2
    | THREE.Vector3;
  gustiness?: number;
  period?: number;
  domeNormalCenter?: readonly [number, number, number] | THREE.Vector3;
  domeNormalBlend?: number;
}

export interface ShaderTimeHandle {
  update(t: number): void;
}

export interface FoliageWindHandle extends ShaderTimeHandle {
  dispose(): void;
}

function resolveWindDir2(dir: FoliageWindOptions["windDir"]): THREE.Vector2 {
  if (!dir) return new THREE.Vector2(1, 0);
  const v =
    dir instanceof THREE.Vector2
      ? dir.clone()
      : dir instanceof THREE.Vector3
        ? new THREE.Vector2(dir.x, dir.z)
        : dir.length === 3
          ? new THREE.Vector2(dir[0], dir[2])
          : new THREE.Vector2(dir[0], dir[1]);
  if (v.lengthSq() > 1e-8) return v.normalize();
  return new THREE.Vector2(1, 0);
}

const foliage = wgslLibrary(
  `
fn fsFoliageSpringHarmonic(phase: f32, n: f32) -> f32 {
  let ratio = n / 3.35;
  let realPart = 1.0 - ratio * ratio;
  let loss = 2.0 * 0.24 * ratio;
  return (realPart * cos(n * phase) + loss * sin(n * phase)) / (realPart * realPart + loss * loss);
}

fn fsFoliageWindGust(seconds: f32, period: f32, intensity: f32, flutterPhase: f32) -> vec3f {
  let strength = saturate(intensity);
  if (strength <= 0.0 || period <= 0.0) { return vec3f(0.0); }
  let phase = 6.283185307179586 * fract(seconds / period);
  let gust = pow(0.5 - 0.5 * cos(phase), 4.0);
  let bend = (
    35.0 - 56.0 * fsFoliageSpringHarmonic(phase, 1.0)
    + 28.0 * fsFoliageSpringHarmonic(phase, 2.0)
    - 8.0 * fsFoliageSpringHarmonic(phase, 3.0)
    + fsFoliageSpringHarmonic(phase, 4.0)
  ) / 128.0;
  let load = strength * gust;
  let flutter = smoothstep(0.18, 0.76, load);
  return vec3f(
    strength * bend,
    0.16 * load + 0.43 * flutter * sin(8.0 * phase + flutterPhase - 0.55),
    flutter * sin(8.0 * phase + flutterPhase - 1.18)
  );
}

fn fsFoliagePose(seed: vec2f, time: f32, period: f32, gustiness: f32, strength: f32) -> vec2f {
  let gust = fsFoliageWindGust(time + seed.x * period, period, gustiness, seed.y * 6.283185307179586);
  return vec2f(strength * (0.28 + 0.72 * gust.x + 0.14 * gust.z), gust.y * strength * 0.6);
}

fn fsFoliageSeed(model: mat4x4f, instance: mat4x4f) -> vec2f {
  let origin = model * vec4f(instance[3].xyz, 1.0);
  return fsHash22(floor(origin.xz * 4.0));
}

fn fsFoliageLocalDir(model: mat4x4f, instance: mat4x4f, worldDir: vec2f) -> vec2f {
  let m = model * instance;
  let basis = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
  let x = basis[0].xz;
  let z = basis[2].xz;
  let sizes = length(x) * length(z);
  let turn = x.x * z.y - x.y * z.x;
  if (length(x) > 1e-5 && length(z) > 1e-5 && abs(turn) > 1e-5 * sizes) {
    let along = vec2f(dot(worldDir, vec2f(z.y, -z.x)), dot(worldDir, vec2f(-x.y, x.x)));
    let size = length(along);
    if (size > 1e-5) { return (along / size) * select(1.0, -1.0, turn < 0.0); }
  }
  let local = transpose(basis) * vec3f(worldDir.x, 0.0, worldDir.y);
  let size = length(local.xz);
  return select(worldDir, local.xz / size, size > 1e-5);
}

fn fsFoliageFrame(dir: vec2f) -> mat3x3f {
  let y = normalize(vec3f(dir.x, 0.0, dir.y));
  let z = vec3f(0.0, 1.0, 0.0);
  return mat3x3f(cross(y, z), y, z);
}

fn fsFoliageBend(at: vec3f, anchorY: f32, dir: vec2f, span: f32, pose: vec2f) -> vec3f {
  let anchor = vec3f(0.0, anchorY, 0.0);
  let frame = fsFoliageFrame(dir);
  let p = transpose(frame) * (at - anchor);
  if (span <= 0.0 || p.z <= 0.0) { return at; }
  let s = smoothstep(0.0, span, p.z);
  let turned = fsRot2(pose.y * s) * p.xy + vec2f(0.0, pose.x * s);
  return anchor + frame * vec3f(turned, p.z);
}

fn fsFoliageBendNormal(at: vec3f, normal: vec3f, anchorY: f32, dir: vec2f, span: f32, pose: vec2f) -> vec3f {
  let frame = fsFoliageFrame(dir);
  let p = transpose(frame) * (at - vec3f(0.0, anchorY, 0.0));
  if (span <= 0.0 || p.z <= 0.0) { return normal; }
  let u = saturate(p.z / span);
  let slope = 6.0 * u * (1.0 - u) / span;
  let turn = fsRot2(pose.y * smoothstep(0.0, span, p.z));
  let radial = turn * p.xy;
  let shear = slope * (pose.y * vec2f(-radial.y, radial.x) + vec2f(0.0, pose.x));
  let n = transpose(frame) * normal;
  let across = turn * n.xy;
  return normalize(frame * vec3f(across, n.z - dot(across, shear)));
}

fn fsFoliageCurrent(at: vec3f, anchorY: f32, dir: vec2f, span: f32, strength: f32, phase: f32) -> vec3f {
  let h = saturate((at.y - anchorY) / max(span, 1e-4));
  let bend = dir * fsCurrentBend(h, strength, phase);
  return at + vec3f(bend.x, 0.0, bend.y);
}

fn fsFoliageCurrentNormal(at: vec3f, normal: vec3f, anchorY: f32, dir: vec2f, span: f32, strength: f32, phase: f32) -> vec3f {
  let h = saturate((at.y - anchorY) / max(span, 1e-4));
  let a1 = phase - 2.4 * h;
  let a2 = 1.7 * phase + 3.1 * h;
  let slope = strength * (
    2.0 * h * (0.72 * sin(a1) + 0.28 * sin(a2)) + h * h * (-1.728 * cos(a1) + 0.868 * cos(a2))
  ) / max(span, 1e-4);
  return normalize(vec3f(normal.x, normal.y - dot(normal.xz, dir) * slope, normal.z));
}

fn fsFoliageDome(at: vec3f, normal: vec3f, center: vec3f, blend: f32) -> vec3f {
  let out = at - center;
  let size = length(out);
  if (size <= 1e-5) { return normal; }
  return normalize(mix(normal, out / size, blend));
}
`,
  common,
  hash,
  water,
);

export function applyFoliageWind(
  material: THREE.Material,
  opts: FoliageWindOptions = {},
): FoliageWindHandle {
  const existing = WIND_HANDLES.get(material);
  if (existing) {
    return existing;
  }

  const timeUniform: HookUniform<number> = { value: 0 };
  const mode: FoliageWindMode = opts.mode ?? "wind";
  const strength = Math.max(opts.strength ?? 0.22, 0);
  const speed = Math.max(opts.speed ?? 1.0, 0);
  const heightScale = Math.max(opts.heightScale ?? 1.5, 1e-4);
  const anchorY = opts.anchorY ?? 0;
  const windDir = resolveWindDir2(opts.windDir);
  const gustiness = THREE.MathUtils.clamp(opts.gustiness ?? 0.65, 0, 1);
  const period = Math.max(opts.period ?? 5.5, 0.25);

  const hasDome = opts.domeNormalCenter !== undefined;
  const domeCenter =
    opts.domeNormalCenter instanceof THREE.Vector3
      ? opts.domeNormalCenter.clone()
      : new THREE.Vector3(...(opts.domeNormalCenter ?? [0, 0, 0]));
  const domeBlend = hasDome ? THREE.MathUtils.clamp(opts.domeNormalBlend ?? 0.65, 0, 1) : 0;

  const hookHandle = addMaterialHook(material, {
    id: "foliage-wind",
    key: hasDome ? `foliage-wind-${mode}-dome` : `foliage-wind-${mode}`,
    uniforms: {
      uWindTime: timeUniform,
      uWindStrength: { value: strength },
      uWindSpeed: { value: speed },
      uWindHeightScale: { value: heightScale },
      uWindAnchorY: { value: anchorY },
      uWindDir: { value: windDir },
      uWindGustiness: { value: gustiness },
      uWindPeriod: { value: period },
      uWindDomeCenter: { value: domeCenter },
      uWindDomeBlend: { value: domeBlend },
    },
    nodes(u, { instanceMatrix }) {
      const placed = [modelWorldMatrix, instanceMatrix] as const;
      const seed = foliage.fsFoliageSeed(...placed).toVar();
      const dir = foliage.fsFoliageLocalDir(...placed, u.uWindDir).toVar();
      const seconds = u.uWindTime.mul(u.uWindSpeed);
      const span = u.uWindHeightScale;
      const dome = (n: NodeOf<"vec3">) =>
        hasDome
          ? foliage.fsFoliageDome(positionGeometry, n, u.uWindDomeCenter, u.uWindDomeBlend)
          : n;
      if (mode === "underwater") {
        const phase = seconds.add(seed.x.mul(Math.PI * 2)).toVar();
        const sway = [u.uWindAnchorY, dir, span, u.uWindStrength, phase] as const;
        return {
          normalLocal: (n) => foliage.fsFoliageCurrentNormal(positionGeometry, dome(n), ...sway),
          position: (p) => foliage.fsFoliageCurrent(p, ...sway),
        };
      }
      const pose = foliage
        .fsFoliagePose(seed, seconds, u.uWindPeriod, u.uWindGustiness, u.uWindStrength)
        .toVar();
      const sway = [u.uWindAnchorY, dir, span, pose] as const;
      return {
        normalLocal: (n) => foliage.fsFoliageBendNormal(positionGeometry, dome(n), ...sway),
        position: (p) => foliage.fsFoliageBend(p, ...sway),
      };
    },
  });

  let disposed = false;
  const handle: FoliageWindHandle = {
    update(t: number) {
      timeUniform.value = Number.isFinite(t) ? t : 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hookHandle.dispose();
      WIND_HANDLES.delete(material);
    },
  };

  WIND_HANDLES.set(material, handle);
  return handle;
}

export type WaterCausticsMode = "lace" | "analytic";

export interface WaterCausticsOptions {
  surfaceY?: number;
  maxDepth?: number;
  scale?: number;
  speed?: number;
  intensity?: number;
  color?: THREE.ColorRepresentation;
  minUpNormal?: number;
  mode?: WaterCausticsMode;
  sunDir?: readonly [number, number, number] | THREE.Vector3;
  rippleStrength?: number;
}

export function applyWaterCaustics(
  material: THREE.Material,
  opts: WaterCausticsOptions = {},
): ShaderTimeHandle {
  const existing = CAUSTICS_TIME_UNIFORMS.get(material);
  if (existing) {
    return {
      update(t: number) {
        existing.value = Number.isFinite(t) ? t : 0;
      },
    };
  }

  const timeUniform: HookUniform<number> = { value: 0 };
  CAUSTICS_TIME_UNIFORMS.set(material, timeUniform);

  const surfaceY = opts.surfaceY ?? 0;
  const maxDepth = Math.max(opts.maxDepth ?? 8.0, 0.1);
  const scale = Math.max(opts.scale ?? 1.6, 1e-4);
  const speed = opts.speed ?? 1.2;
  const intensity = Math.max(opts.intensity ?? 0.65, 0);
  const color = new THREE.Color(opts.color ?? "#b8f0ff");
  const minUpNormal = THREE.MathUtils.clamp(opts.minUpNormal ?? 0.15, -1, 0.99);
  const mode: WaterCausticsMode = opts.mode === "analytic" ? "analytic" : "lace";
  const rawSun =
    opts.sunDir instanceof THREE.Vector3
      ? opts.sunDir.clone()
      : new THREE.Vector3(...(opts.sunDir ?? [0.35, 0.88, 0.32]));
  if (rawSun.lengthSq() > 1e-8) rawSun.normalize();
  else rawSun.set(0.35, 0.88, 0.32).normalize();
  const rippleStrength = Math.max(opts.rippleStrength ?? 0.025, 0);

  addMaterialHook(material, {
    id: "water-caustics",
    key: mode === "analytic" ? "water-caustics-analytic" : "water-caustics",
    uniforms: {
      uCausticsTime: timeUniform,
      uCausticsSurfaceY: { value: surfaceY },
      uCausticsMaxDepth: { value: maxDepth },
      uCausticsScale: { value: scale },
      uCausticsSpeed: { value: speed },
      uCausticsIntensity: { value: intensity },
      uCausticsColor: { value: color },
      uCausticsMinUpNormal: { value: minUpNormal },
      uCausticsSunDir: { value: rawSun },
      uCausticsRippleStrength: { value: rippleStrength },
    },
    nodes: (u) => ({
      output(c) {
        const at = positionWorld.xz.mul(u.uCausticsScale).toVar();
        const footprint = fwidth(at).length().max(1e-4).toVar();
        const depth = u.uCausticsSurfaceY.sub(positionWorld.y).toVar();
        const seconds = u.uCausticsTime.mul(u.uCausticsSpeed);
        const light =
          mode === "analytic"
            ? water
                .fsAnalyticCaustic(
                  at,
                  depth.max(0),
                  u.uCausticsSunDir,
                  seconds,
                  footprint,
                  u.uCausticsRippleStrength,
                )
                .sub(1)
                .div(3)
                .clamp(0, 1.5)
            : water.fsCausticLace(at, seconds, footprint);
        const submerged = smoothstep(0, 0.12, depth).mul(
          depth.max(0).negate().div(u.uCausticsMaxDepth.max(0.1)).exp(),
        );
        const up = smoothstep(u.uCausticsMinUpNormal, 0.85, normalWorldGeometry.y);
        const shine = light.mul(u.uCausticsIntensity).mul(submerged).mul(up);
        return vec4(c.rgb.add(vec3(u.uCausticsColor).mul(shine)), c.a);
      },
    }),
  });

  return {
    update(t: number) {
      timeUniform.value = Number.isFinite(t) ? t : 0;
    },
  };
}

export interface BoxProjectedIBLProbe {
  boxMin: THREE.Vector3;
  boxMax: THREE.Vector3;
  probePos: THREE.Vector3;
}

const boxProjection = wgslLibrary(`
fn fsBoxProjectReflect(at: vec3f, dir: vec3f, boxMin: vec3f, boxMax: vec3f, probe: vec3f) -> vec3f {
  let safeDir = select(vec3f(1e-5), dir, abs(dir) > vec3f(1e-5));
  let wall = max((boxMax - at) / safeDir, (boxMin - at) / safeDir);
  let toHit = at + dir * max(min(min(wall.x, wall.y), wall.z), 0.0) - probe;
  let far = length(toHit);
  return select(dir, toHit / far, far > 1e-5);
}
`);

export function applyBoxProjectedIBL<T extends THREE.Material>(
  material: T,
  probe: BoxProjectedIBLProbe,
): T {
  if (hasMaterialHook(material, "box-projected-ibl")) return material;

  const boxMin = new THREE.Vector3(
    Math.min(probe.boxMin.x, probe.boxMax.x),
    Math.min(probe.boxMin.y, probe.boxMax.y),
    Math.min(probe.boxMin.z, probe.boxMax.z),
  );
  const boxMax = new THREE.Vector3(
    Math.max(probe.boxMin.x, probe.boxMax.x),
    Math.max(probe.boxMin.y, probe.boxMax.y),
    Math.max(probe.boxMin.z, probe.boxMax.z),
  );
  const probePos = probe.probePos.clone();

  addMaterialHook(material, {
    id: "box-projected-ibl",
    key: "box-projected-ibl",
    uniforms: {
      uBoxIblMin: { value: boxMin },
      uBoxIblMax: { value: boxMax },
      uBoxIblProbePos: { value: probePos },
    },
    nodes: (u) => ({
      environment: (direction) =>
        boxProjection.fsBoxProjectReflect(
          positionWorld,
          direction,
          u.uBoxIblMin,
          u.uBoxIblMax,
          u.uBoxIblProbePos,
        ),
    }),
  });
  return material;
}

export type ParallaxHeightChannel = "heightMap" | "aoMap.a";

export interface ParallaxOcclusionOptions {
  scale?: number;
  minSteps?: number;
  maxSteps?: number;
  selfShadow?: boolean;
  shadowStrength?: number;
  shadowSteps?: number;
  lightDir?: readonly [number, number, number] | THREE.Vector3;
  invertHeight?: boolean;
  heightChannel?: ParallaxHeightChannel;
}

const parallax = wgslLibrary(`
fn fsPomDepth(map: texture_2d<f32>, mapSampler: sampler, uv: vec2f, dx: vec2f, dy: vec2f, channel: i32, invert: f32) -> f32 {
  let h = textureSampleGrad(map, mapSampler, uv, dx, dy)[channel];
  return select(1.0 - h, h, invert > 0.5);
}

fn fsPomFrame(at: vec3f, n: vec3f, uv: vec2f) -> mat3x3f {
  let dp1 = dpdx(at);
  let dp2 = -dpdy(at);
  let duv1 = dpdx(uv);
  let duv2 = -dpdy(uv);
  let across2 = cross(dp2, n);
  let across1 = cross(n, dp1);
  let t = across2 * duv1.x + across1 * duv2.x;
  let b = across2 * duv1.y + across1 * duv2.y;
  let scale = inverseSqrt(max(max(dot(t, t), dot(b, b)), 1e-8));
  return mat3x3f(t * scale, b * scale, n);
}

fn fsPomUnit(v: vec3f, other: vec3f) -> vec3f {
  let size = length(v);
  return select(other, v / size, size > 1e-6);
}

fn fsPomMarch(map: texture_2d<f32>, mapSampler: sampler, uv: vec2f, toEye: vec3f, normal: vec3f, at: vec3f, light: vec3f, shape: vec4f, shadow: vec3f, channel: i32) -> vec4f {
  let dx = dpdx(uv);
  let dy = dpdy(uv);
  let ahead = vec3f(0.0, 0.0, 1.0);
  let frame = fsPomFrame(at, fsPomUnit(normal, ahead), uv);
  let eye = fsPomUnit(transpose(frame) * toEye, ahead);
  let steps = clamp(mix(shape.z, shape.y, saturate(abs(eye.z))), 1.0, 64.0);
  let thick = 1.0 / steps;
  let slide = eye.xy / max(abs(eye.z), 0.15) * shape.x / steps;
  var here = uv;
  var layer = 0.0;
  var depth = fsPomDepth(map, mapSampler, here, dx, dy, channel, shape.w);
  for (var i = 0; i < 64; i++) {
    if (layer >= depth || f32(i) >= steps) { break; }
    here -= slide;
    depth = fsPomDepth(map, mapSampler, here, dx, dy, channel, shape.w);
    layer += thick;
  }
  let last = here + slide;
  let after = depth - layer;
  let before = fsPomDepth(map, mapSampler, last, dx, dy, channel, shape.w) - (layer - thick);
  let part = saturate(after / (after - before - 1e-6));
  let hit = mix(here, last, part);
  let hitDepth = mix(depth, layer - thick, part);

  var lit = 1.0;
  let sun = fsPomUnit(transpose(frame) * light, ahead);
  if (shadow.x > 0.5 && shadow.y > 0.0001 && sun.z > 0.05) {
    let count = clamp(shadow.z, 1.0, 32.0);
    let rise = hitDepth / count;
    let walk = (sun.xy / max(sun.z, 0.2) * shape.x) / count;
    var hidden = 0.0;
    var level = hitDepth - rise;
    var spot = hit + walk;
    for (var j = 0; j < 32; j++) {
      if (level <= 0.0 || f32(j) >= count) { break; }
      let ground = fsPomDepth(map, mapSampler, spot, dx, dy, channel, shape.w);
      hidden = max(hidden, (level - ground) * (1.0 - f32(j) / count));
      spot += walk;
      level -= rise;
    }
    lit = 1.0 - clamp(hidden * 3.0 * shadow.y, 0.0, 0.92);
  }
  return vec4f(hit - uv, hitDepth, lit);
}
`);

export function applyParallaxOcclusion<T extends THREE.Material>(
  material: T,
  heightMap: THREE.Texture | null | undefined,
  opts?: ParallaxOcclusionOptions,
): T;
export function applyParallaxOcclusion<T extends THREE.Material>(
  material: T,
  opts: ParallaxOcclusionOptions & { heightChannel: "aoMap.a" },
): T;
export function applyParallaxOcclusion<T extends THREE.Material>(
  material: T,
  heightMapOrOpts?:
    | THREE.Texture
    | null
    | (ParallaxOcclusionOptions & { heightChannel: "aoMap.a" }),
  opts: ParallaxOcclusionOptions = {},
): T {
  if (hasMaterialHook(material, "parallax-occlusion")) return material;

  const isTexArg =
    heightMapOrOpts !== null &&
    heightMapOrOpts !== undefined &&
    (heightMapOrOpts instanceof THREE.Texture || "isTexture" in heightMapOrOpts);
  const resolvedOpts: ParallaxOcclusionOptions =
    heightMapOrOpts && !isTexArg ? (heightMapOrOpts as ParallaxOcclusionOptions) : opts;
  const resolvedHeightMap = isTexArg ? (heightMapOrOpts as THREE.Texture) : null;
  const heightChannel: ParallaxHeightChannel = resolvedOpts.heightChannel ?? "heightMap";
  const useAoMapAlpha = heightChannel === "aoMap.a";

  const aoMat = material as unknown as { aoMap?: THREE.Texture | null };
  let uvSourceTex: THREE.Texture;
  if (useAoMapAlpha) {
    if (!aoMat.aoMap || aoMat.aoMap.channel !== 0) {
      throw new Error(
        "applyParallaxOcclusion: heightChannel 'aoMap.a' requires material.aoMap != null and material.aoMap.channel === 0",
      );
    }
    aoMat.aoMap.updateMatrix();
    uvSourceTex = aoMat.aoMap;
  } else {
    if (!resolvedHeightMap) {
      throw new Error(
        "applyParallaxOcclusion: heightMap texture is required when heightChannel is 'heightMap'",
      );
    }
    resolvedHeightMap.updateMatrix();
    uvSourceTex = resolvedHeightMap;
  }

  const scale = Math.max(resolvedOpts.scale ?? 0.04, 0);
  const minSteps = THREE.MathUtils.clamp(Math.round(resolvedOpts.minSteps ?? 8), 1, 64);
  const maxSteps = THREE.MathUtils.clamp(Math.round(resolvedOpts.maxSteps ?? 32), minSteps, 64);
  const selfShadow = resolvedOpts.selfShadow ?? false;
  const shadowStrength = THREE.MathUtils.clamp(resolvedOpts.shadowStrength ?? 0.65, 0, 1);
  const shadowSteps = THREE.MathUtils.clamp(Math.round(resolvedOpts.shadowSteps ?? 12), 1, 32);
  const invertHeight = resolvedOpts.invertHeight ?? false;
  const rawLight =
    resolvedOpts.lightDir instanceof THREE.Vector3
      ? resolvedOpts.lightDir.clone()
      : new THREE.Vector3(...(resolvedOpts.lightDir ?? [0.4, 0.7, 0.55]));
  if (rawLight.lengthSq() > 1e-8) rawLight.normalize();
  else rawLight.set(0, 1, 0);

  const keyParts = [
    "parallax-occlusion",
    useAoMapAlpha ? "aomap-alpha" : "",
    selfShadow ? "shadow" : "",
  ].filter(Boolean);

  const uniforms: Record<string, HookUniform> = {
    ...(useAoMapAlpha ? {} : { uPomHeightMap: { value: resolvedHeightMap } }),
    uPomScale: { value: scale },
    uPomMinSteps: { value: minSteps },
    uPomMaxSteps: { value: maxSteps },
    uPomInvert: { value: invertHeight ? 1 : 0 },
    uPomSelfShadow: { value: selfShadow ? 1 : 0 },
    uPomShadowStrength: { value: shadowStrength },
    uPomShadowSteps: { value: shadowSteps },
    uPomLightDir: { value: rawLight },
    uPomUvTransform: { value: uvSourceTex.matrix },
  };

  addMaterialHook(material, {
    id: "parallax-occlusion",
    key: keyParts.join("-"),
    priority: 20,
    uniforms,
    nodes(u, { builder }) {
      const base = u.uPomUvTransform.mul(vec3(uv(), 1)).xy.toVar();
      const flat =
        (builder as unknown as { camera: THREE.Camera }).camera instanceof THREE.OrthographicCamera;
      const height = useAoMapAlpha
        ? (materialReference("aoMap", "texture") as unknown as THREE.Node)
        : u.uPomHeightMap;
      const march = parallax
        .fsPomMarch(
          height,
          samplerOf(height),
          base,
          flat ? vec3(0, 0, 1) : positionViewDirection,
          normalViewGeometry,
          positionView,
          viewDirectionOf(u.uPomLightDir),
          vec4(u.uPomScale, u.uPomMinSteps, u.uPomMaxSteps, u.uPomInvert),
          vec3(u.uPomSelfShadow, u.uPomShadowStrength, u.uPomShadowSteps),
          int(useAoMapAlpha ? 3 : 0),
        )
        .toVar();
      const stages: MaterialStages = { uv: (at) => at.add(march.xy) };
      if (selfShadow)
        stages.lights = ({ directDiffuse, directSpecular }) => {
          directDiffuse.mulAssign(march.w);
          directSpecular.mulAssign(march.w);
        };
      return stages;
    },
  });
  return material;
}

export interface TriplanarSplatOptions {
  albedoArray: THREE.DataArrayTexture;
  normalArray?: THREE.DataArrayTexture;
  roughnessArray?: THREE.DataArrayTexture;
  splatMap?: THREE.Texture;
  splatWeights?: readonly [number, number, number, number];
  worldScale?: number;
  triplanarSharpness?: number;
  heightContrast?: number;
  slopeThreshold?: number;
  slopeBlend?: number;
  normalStrength?: number;
}

const triplanar = wgslLibrary(`
fn fsTriWeights(wn: vec3f, sharpness: f32) -> vec3f {
  let w = pow(max(abs(wn), vec3f(1e-4)), vec3f(sharpness));
  return w / max(w.x + w.y + w.z, 1e-5);
}

fn fsTriUvX(p: vec3f, wn: vec3f) -> vec2f { return vec2f(select(p.z, -p.z, wn.x < 0.0), p.y); }
fn fsTriUvY(p: vec3f, wn: vec3f) -> vec2f { return vec2f(p.x, select(p.z, -p.z, wn.y < 0.0)); }
fn fsTriUvZ(p: vec3f, wn: vec3f) -> vec2f { return vec2f(select(p.x, -p.x, wn.z < 0.0), p.y); }

fn fsTriSample(map: texture_2d_array<f32>, mapSampler: sampler, layer: i32, p: vec3f, wn: vec3f, w: vec3f) -> vec4f {
  return textureSample(map, mapSampler, fsTriUvX(p, wn), layer) * w.x
    + textureSample(map, mapSampler, fsTriUvY(p, wn), layer) * w.y
    + textureSample(map, mapSampler, fsTriUvZ(p, wn), layer) * w.z;
}

fn fsTriBlendNormals(n1: vec3f, n2: vec3f) -> vec3f {
  let t = n1 + vec3f(0.0, 0.0, 1.0);
  let u = n2 * vec3f(-1.0, -1.0, 1.0);
  return normalize(t * dot(t, u) - u * t.z);
}

fn fsTriSampleNormal(map: texture_2d_array<f32>, mapSampler: sampler, layer: i32, p: vec3f, wn: vec3f, w: vec3f, strength: f32) -> vec3f {
  let side = select(vec3f(1.0), vec3f(-1.0), wn < vec3f(0.0));
  let tall = vec3f(strength, strength, 1.0);
  let tx = (textureSample(map, mapSampler, fsTriUvX(p, wn), layer).xyz * 2.0 - 1.0) * tall * vec3f(side.x, 1.0, 1.0);
  let ty = (textureSample(map, mapSampler, fsTriUvY(p, wn), layer).xyz * 2.0 - 1.0) * tall * vec3f(1.0, side.y, 1.0);
  let tz = (textureSample(map, mapSampler, fsTriUvZ(p, wn), layer).xyz * 2.0 - 1.0) * tall * vec3f(side.z, 1.0, 1.0);
  let nx = fsTriBlendNormals(vec3f(wn.zy, abs(wn.x)), tx);
  let ny = fsTriBlendNormals(vec3f(wn.xz, abs(wn.y)), ty);
  let nz = fsTriBlendNormals(vec3f(wn.xy, abs(wn.z)), tz);
  return normalize(
    vec3f(nx.z * side.x, nx.y, nx.x) * w.x
      + vec3f(ny.x, ny.z * side.y, ny.y) * w.y
      + vec3f(nz.x, nz.y, nz.z * side.z) * w.z
  );
}

fn fsTriHeightBlend(weights: vec4f, heights: vec4f, contrast: f32) -> vec4f {
  let hw = weights + heights;
  let top = max(max(hw.x, hw.y), max(hw.z, hw.w)) - max(contrast, 0.01);
  let b = max(hw - vec4f(top), vec4f(0.0)) * step(vec4f(1e-4), weights);
  let s = b.x + b.y + b.z + b.w;
  return select(weights / max(dot(weights, vec4f(1.0)), 1e-5), b / s, s > 1e-5);
}

fn fsTriSplatWeights(start: vec4f, wn: vec3f, slopeThreshold: f32, slopeBlend: f32) -> vec4f {
  var w = start;
  if (slopeBlend > 0.0001) {
    let cliff = 1.0 - smoothstep(slopeThreshold - 0.15, slopeThreshold + 0.15, abs(wn.y));
    w.y = max(w.y, cliff * slopeBlend);
    w.x *= (1.0 - cliff * slopeBlend * 0.85);
  }
  let sum = w.x + w.y + w.z + w.w;
  return select(vec4f(1.0, 0.0, 0.0, 0.0), w / sum, sum > 1e-5);
}
`);

export function applyTriplanarSplat<T extends THREE.Material>(
  material: T,
  opts: TriplanarSplatOptions,
): T {
  if (hasMaterialHook(material, "triplanar-splat")) return material;

  const hasNormalArray = opts.normalArray !== undefined;
  const hasRoughnessArray = opts.roughnessArray !== undefined;
  const hasSplatMap = opts.splatMap !== undefined;
  const w = opts.splatWeights ?? [1, 0, 0, 0];
  const worldScale = Math.max(opts.worldScale ?? 0.5, 1e-4);
  const sharpness = THREE.MathUtils.clamp(opts.triplanarSharpness ?? 4.0, 1.0, 16.0);
  const heightContrast = THREE.MathUtils.clamp(opts.heightContrast ?? 0.18, 0.01, 1.0);
  const slopeThreshold = THREE.MathUtils.clamp(opts.slopeThreshold ?? 0.68, 0.05, 0.99);
  const slopeBlend = THREE.MathUtils.clamp(opts.slopeBlend ?? 0.0, 0.0, 1.0);
  const normalStrength = Math.max(opts.normalStrength ?? 1.0, 0);

  const uniforms: Record<string, HookUniform> = {
    uTriAlbedoArray: { value: opts.albedoArray },
    uTriWeights: { value: new THREE.Vector4(w[0], w[1], w[2], w[3]) },
    uTriWorldScale: { value: worldScale },
    uTriSharpness: { value: sharpness },
    uTriHeightContrast: { value: heightContrast },
    uTriSlopeThreshold: { value: slopeThreshold },
    uTriSlopeBlend: { value: slopeBlend },
    uTriNormalStrength: { value: normalStrength },
  };
  if (hasNormalArray) uniforms.uTriNormalArray = { value: opts.normalArray };
  if (hasRoughnessArray) uniforms.uTriRoughnessArray = { value: opts.roughnessArray };
  if (hasSplatMap) uniforms.uTriSplatMap = { value: opts.splatMap };

  const flags = [hasNormalArray ? "n" : "", hasRoughnessArray ? "r" : "", hasSplatMap ? "s" : ""]
    .filter(Boolean)
    .join("");
  const key = flags ? `triplanar-splat-${flags}` : "triplanar-splat";

  addMaterialHook(material, {
    id: "triplanar-splat",
    key,
    uniforms,
    nodes(u) {
      const wn = normalWorldGeometry;
      const at = positionWorld.mul(u.uTriWorldScale).toVar();
      const sides = triplanar.fsTriWeights(wn, u.uTriSharpness).toVar();
      const layers = [0, 1, 2, 3];
      const sample = (map: THREE.Node, layer: number) =>
        triplanar.fsTriSample(map, samplerOf(map), int(layer), at, wn, sides).toVar();
      const albedo = layers.map((layer) => sample(u.uTriAlbedoArray, layer));
      const blend = triplanar
        .fsTriHeightBlend(
          triplanar.fsTriSplatWeights(
            hasSplatMap ? u.uTriSplatMap.sample(uv()).mul(u.uTriWeights) : u.uTriWeights,
            wn,
            u.uTriSlopeThreshold,
            u.uTriSlopeBlend,
          ),
          vec4(albedo[0]!.a, albedo[1]!.a, albedo[2]!.a, albedo[3]!.a),
          u.uTriHeightContrast,
        )
        .toVar();
      const mixed = (parts: NodeOf<"vec4">[]) =>
        parts.map((part, i) => part.mul(elementOf<"float">(blend, i))).reduce((sum, part) => sum.add(part));
      const stages: MaterialStages = {
        color: (c) => vec4(c.rgb.mul(mixed(albedo).rgb), c.a),
      };
      if (hasRoughnessArray)
        stages.roughness = (r) =>
          r.mul(mixed(layers.map((layer) => sample(u.uTriRoughnessArray, layer))).r.clamp(0.04, 1));
      if (hasNormalArray)
        stages.normal = () => {
          const facets = layers.map((layer) =>
            vec4(
              triplanar.fsTriSampleNormal(
                u.uTriNormalArray,
                samplerOf(u.uTriNormalArray),
                int(layer),
                at,
                wn,
                sides,
                u.uTriNormalStrength,
              ),
              0,
            ),
          );
          return viewDirectionOf(mixed(facets).xyz).normalize();
        };
      return stages;
    },
  });
  return material;
}

export interface PatchIridescenceOptions {
  outsideIOR?: number;
  spectralOrders?: number;
  intensityBoost?: number;
}

const thinFilm = wgslLibrary(`
fn fsFilmReflectance(cosI: f32, etaI: f32, etaT: f32) -> vec2f {
  let ci = saturate(abs(cosI));
  let ratio = etaI / max(etaT, 1e-4);
  let sinT2 = ratio * ratio * max(0.0, 1.0 - ci * ci);
  if (sinT2 >= 1.0) { return vec2f(1.0, 0.0); }
  let ct = sqrt(max(0.0, 1.0 - sinT2));
  let rs = (etaI * ci - etaT * ct) / max(etaI * ci + etaT * ct, 1e-5);
  let rp = (etaT * ci - etaI * ct) / max(etaT * ci + etaI * ct, 1e-5);
  return vec2f(saturate(0.5 * (rs * rs + rp * rp)), select(0.0, 3.141592653589793, etaT > etaI));
}

fn fsFilmSensitivity(opd: f32, shift: vec3f) -> vec3f {
  let phase = 6.283185307179586 * opd * 1.0e-9;
  let val = vec3f(5.4856e-13, 4.4201e-13, 5.2481e-13);
  let pos = vec3f(1.6810e+06, 1.7953e+06, 2.2084e+06);
  let spread = vec3f(4.3278e+09, 9.3046e+09, 6.6121e+09);
  var xyz = val * sqrt(6.283185307179586 * spread) * cos(pos * phase + shift) * exp(-phase * phase * spread);
  xyz.x += 9.7470e-14 * sqrt(6.283185307179586 * 4.5282e+09) * cos(2.2399e+06 * phase + shift.x) * exp(-4.5282e+09 * phase * phase);
  return mat3x3f(
    3.2404542, -0.9692660, 0.0556434,
    -1.5371385, 1.8760108, -0.2040259,
    -0.4985314, 0.0415560, 1.0572252
  ) * (xyz / 1.0685e-7);
}

fn fsThinFilm(outsideIor: f32, filmIor: f32, cosOut: f32, thickness: f32, f0: vec3f, orders: i32, boost: f32) -> vec3f {
  let outside = max(outsideIor, 1.0);
  let film = mix(outside, filmIor, smoothstep(0.0, 0.03, thickness));
  let ratio = outside / max(film, 1e-4);
  let cosIn2 = 1.0 - ratio * ratio * max(0.0, 1.0 - cosOut * cosOut);
  if (cosIn2 < 0.0) { return vec3f(1.0); }
  let cosIn = sqrt(cosIn2);
  let first = fsFilmReflectance(cosOut, outside, film);
  let root = sqrt(clamp(f0, vec3f(0.0), vec3f(0.9999)));
  let base = (1.0 + root) / max(1.0 - root, vec3f(1e-4));
  let r = fsFilmReflectance(cosIn, film, base.x);
  let g = fsFilmReflectance(cosIn, film, base.y);
  let b = fsFilmReflectance(cosIn, film, base.z);
  let second = vec3f(r.x, g.x, b.x);
  let opd = 2.0 * film * thickness * cosIn;
  let shift = 3.141592653589793 - first.y + vec3f(r.y, g.y, b.y);
  let through = 1.0 - first.x;
  let both = clamp(first.x * second, vec3f(1e-5), vec3f(0.9999));
  let bounce = through * through * second / max(1.0 - both, vec3f(1e-4));
  var total = first.x + bounce;
  var wave = bounce - through;
  for (var m = 1; m <= orders; m++) {
    wave *= sqrt(both);
    total += wave * 2.0 * fsFilmSensitivity(f32(m) * opd, f32(m) * shift) * boost;
  }
  return max(total, vec3f(0.0));
}

fn fsFilmF0(f: vec3f, cosV: f32) -> vec3f {
  let x5 = min(pow(saturate(1.0 - cosV), 5.0), 0.9999);
  return (f - vec3f(x5)) / (1.0 - x5);
}
`);

interface FilmSurface {
  iridescenceFresnel: THREE.Node;
  iridescenceF0Dielectric: THREE.Node;
  iridescenceF0Metallic: THREE.Node;
  totalScatteringDielectric: THREE.Node;
  computeMultiscattering(f90: THREE.Node, f0: THREE.Node, filmF0: THREE.Node): NodeOf<"vec3">;
}

export function patchIridescence<T extends THREE.Material>(
  material: T,
  opts: PatchIridescenceOptions = {},
): T {
  if (hasMaterialHook(material, "patch-iridescence")) return material;

  const outsideIOR = Math.max(opts.outsideIOR ?? 1.0, 1.0);
  const spectralOrders = THREE.MathUtils.clamp(Math.round(opts.spectralOrders ?? 3), 1, 4);
  const intensityBoost = Math.max(opts.intensityBoost ?? 1.0, 0);

  addMaterialHook(material, {
    id: "patch-iridescence",
    key: "snell-iridescence",
    uniforms: {
      uIridOutsideIor: { value: outsideIOR },
      uIridSpectralOrders: { value: spectralOrders },
      uIridIntensityBoost: { value: intensityBoost },
    },
    nodes: (u) => {
      let model: FilmSurface | null = null;
      let own: Partial<FilmSurface> = {};
      return {
        lighting(made) {
          model = null;
          if (!(made instanceof THREE.PhysicalLightingModel) || !made.iridescence) return;
          model = made as unknown as FilmSurface;
          const facing = normalView.dot(positionViewDirection).saturate();
          const film = (f0: THREE.Node) =>
            thinFilm
              .fsThinFilm(
                u.uIridOutsideIor,
                iridescenceIOR,
                facing,
                iridescenceThickness,
                f0,
                u.uIridSpectralOrders,
                u.uIridIntensityBoost,
              )
              .toVar();
          const [dielectric, metallic] = [film(specularColor), film(diffuseColor.rgb)];
          own = {
            iridescenceFresnel: mix(dielectric, metallic, metalness),
            iridescenceF0Dielectric: thinFilm.fsFilmF0(dielectric, facing),
            iridescenceF0Metallic: thinFilm.fsFilmF0(metallic, facing),
          };
        },
        direct(_light, next) {
          if (model) Object.assign(model, own);
          next();
        },
        indirect(_context, next) {
          if (model) {
            Object.assign(model, own);
            model.totalScatteringDielectric = model
              .computeMultiscattering(specularF90, specularColor, model.iridescenceF0Dielectric)
              .toVar();
          }
          next();
        },
      };
    },
  });
  return material;
}

export interface RealismDefaultsOptions {
  relief?: false | ProceduralReliefOptions;
  reliefOnTextured?: boolean;
  includeSkinned?: boolean;
  includeTransparent?: boolean;
  weathering?: false | SurfaceWeatheringOptions;
  heightFog?: false | HeightFogOptions;
  stochasticTiling?: false | StochasticTilingOptions;
  specularAA?: boolean | SpecularAAOptions;
  filter?: (material: THREE.Material) => boolean;
}

export interface RealismDefaultsResult {
  touched: number;
  materials: THREE.Material[];
}

const DEFAULT_REALISM_RELIEF: Readonly<ProceduralReliefOptions> = Object.freeze({
  mode: "grain",
  scale: 22.0,
  strength: 0.08,
  roughnessJitter: 0.035,
});

export function applyRealismDefaults(
  root: THREE.Object3D | THREE.Material,
  opts: RealismDefaultsOptions = {},
): RealismDefaultsResult {
  const candidates = new Set<THREE.Material>();
  if (root instanceof THREE.Material) {
    candidates.add(root);
  } else {
    root.traverse((obj) => {
      if (!opts.includeSkinned && obj instanceof THREE.SkinnedMesh) return;
      if (!(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m) candidates.add(m);
      }
    });
  }

  const materials: THREE.Material[] = [];
  for (const mat of candidates) {
    if (REALISM_DEFAULTS_HOOKED.has(mat)) continue;
    if (!(mat instanceof THREE.MeshStandardMaterial)) continue;
    if (
      !opts.includeTransparent &&
      (mat.transparent || (mat instanceof THREE.MeshPhysicalMaterial && mat.transmission > 0))
    ) {
      continue;
    }
    if (opts.filter && !opts.filter(mat)) continue;

    let modified = false;
    const isUntextured = !mat.map && !mat.normalMap && !mat.roughnessMap && !mat.bumpMap;

    if (
      opts.relief !== false &&
      (isUntextured || opts.reliefOnTextured) &&
      !hasMaterialHook(mat, "procedural-relief")
    ) {
      applyProceduralRelief(mat, opts.relief ?? DEFAULT_REALISM_RELIEF);
      modified = true;
    }

    if (
      opts.stochasticTiling &&
      (mat.map || mat.normalMap || mat.roughnessMap) &&
      !hasMaterialHook(mat, "stochastic-tiling") &&
      !mat.customProgramCacheKey().includes(":hex-tiling")
    ) {
      applyStochasticTiling(mat, opts.stochasticTiling);
      modified = true;
    }

    if (opts.weathering && !hasMaterialHook(mat, "surface-weathering")) {
      applySurfaceWeathering(mat, opts.weathering);
      modified = true;
    }

    if (opts.heightFog && !hasMaterialHook(mat, "height-fog")) {
      applyHeightFog(mat, opts.heightFog);
      modified = true;
    }

    if (opts.specularAA && !hasMaterialHook(mat, "specular-aa")) {
      applySpecularAA(mat, opts.specularAA === true ? {} : opts.specularAA);
      modified = true;
    }

    if (modified) {
      REALISM_DEFAULTS_HOOKED.add(mat);
      materials.push(mat);
    }
  }

  return { touched: materials.length, materials };
}

export type SpecularAAMode = "quartic" | "linear";

export interface SpecularAAOptions {
  strength?: number;
  minRoughness?: number;
  maxRoughness?: number;
  mode?: SpecularAAMode;
  varianceScale?: number;
  maxVariance?: number;
  stabilizeNormals?: boolean;
}

const specularAA = wgslLibrary(`
fn fsFaceNormal(normal: vec3f, toEye: vec3f, at: vec3f) -> vec3f {
  let area = cross(dpdx(at), dpdy(at));
  var face = normal;
  if (dot(area, area) > 1e-30) { face = normalize(area); }
  if (dot(face, toEye) < 0.0) { face = -face; }
  let away = 1.0 - smoothstep(0.0, 0.32, abs(dot(face, normal)));
  let lift = max(0.0, 0.14 * saturate(dot(face, toEye)) - dot(normal, toEye));
  return normalize(mix(normal, face, away) + toEye * lift);
}

fn fsWidenRoughness(rough: f32, normal: vec3f, quartic: f32, strength: f32, variance: vec2f, range: vec2f) -> f32 {
  let dx = dpdx(normal);
  let dy = dpdy(normal);
  if (quartic > 0.5) {
    let spread = min(variance.y, variance.x * (dot(dx, dx) + dot(dy, dy)));
    return clamp(sqrt(sqrt(min(1.0, pow(rough, 4.0) + spread))), range.x, range.y);
  }
  return clamp(max(rough, length(abs(dx) + abs(dy)) * strength), range.x, range.y);
}
`);

export function applySpecularAA<T extends THREE.Material>(
  material: T,
  opts: SpecularAAOptions = {},
): T {
  if (hasMaterialHook(material, "specular-aa")) return material;
  const mode: SpecularAAMode = opts.mode === "linear" ? "linear" : "quartic";
  const strength =
    typeof opts.strength === "number" && Number.isFinite(opts.strength)
      ? Math.max(0, opts.strength)
      : 0.5;
  const minRough = THREE.MathUtils.clamp(
    opts.minRoughness ?? (mode === "quartic" ? 0.045 : 0.085),
    0.001,
    1,
  );
  const maxRough = THREE.MathUtils.clamp(opts.maxRoughness ?? 0.98, minRough, 1);
  const varianceScale =
    typeof opts.varianceScale === "number" && Number.isFinite(opts.varianceScale)
      ? Math.max(0, opts.varianceScale)
      : 0.068;
  const maxVariance =
    typeof opts.maxVariance === "number" && Number.isFinite(opts.maxVariance)
      ? Math.max(0, opts.maxVariance)
      : 0.016;
  const stabilize = opts.stabilizeNormals !== false ? 1 : 0;

  addMaterialHook(material, {
    id: "specular-aa",
    key: "specular-aa",
    priority: 30,
    uniforms: {
      uSpecularAaStrength: { value: strength },
      uSpecularAaMin: { value: minRough },
      uSpecularAaMax: { value: maxRough },
      uSpecularAaMode: { value: mode === "linear" ? 0 : 1 },
      uSpecularAaVarianceScale: { value: varianceScale },
      uSpecularAaMaxVariance: { value: maxVariance },
      uSpecularAaStabilize: { value: stabilize },
    },
    nodes: (u) => ({
      normal: (n) =>
        u.uSpecularAaStabilize
          .greaterThan(0.5)
          .select(specularAA.fsFaceNormal(n, positionViewDirection, positionView), n),
      roughness: (r) =>
        specularAA.fsWidenRoughness(
          r,
          normalView,
          u.uSpecularAaMode,
          u.uSpecularAaStrength,
          vec2(u.uSpecularAaVarianceScale, u.uSpecularAaMaxVariance),
          vec2(u.uSpecularAaMin, u.uSpecularAaMax),
        ),
    }),
  });
  return material;
}

export type FoliageCutoutDither = "ign" | "bayer4";

export interface FoliageCutoutOptions {
  radius?: number;
  maxOpen?: number;
  feetMargin?: number;
  depthMargin?: number;
  dither?: FoliageCutoutDither;
  resolution?: readonly [number, number] | THREE.Vector2;
}

export interface FoliageCutoutHandle {
  update(
    heroScreenUv: readonly [number, number] | THREE.Vector2,
    heroViewDepth: number,
    feetY: number,
    resW?: number,
    resH?: number,
  ): void;
  dispose(): void;
}

const cutout = wgslLibrary(`
fn fsCutoutIgn(px: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(px, vec2f(0.06711056, 0.00583715))));
}

fn fsCutoutBayer4(px: vec2f) -> f32 {
  let order = array<f32, 16>(0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  let p = vec2i(floor(px)) & vec2i(3);
  return (order[p.x + p.y * 4] + 0.5) / 16.0;
}

fn fsCutoutKeep(pixel: vec2f, size: vec2f, hero: vec2f, radius: f32, maxOpen: f32, depthFeet: vec2f, viewDepth: f32, worldY: f32, bayer: f32) -> bool {
  if (maxOpen <= 0.001 || radius <= 0.0001 || viewDepth >= depthFeet.x || worldY < depthFeet.y) { return true; }
  let safe = max(size, vec2f(1.0));
  let px = vec2f(pixel.x, safe.y - pixel.y);
  let away = length((px / safe - hero) * vec2f(safe.x / safe.y, 1.0)) / max(radius, 1e-4);
  if (away >= 1.0) { return true; }
  let open = maxOpen * (1.0 - smoothstep(0.55, 1.0, away));
  var threshold = fsCutoutIgn(px);
  if (bayer > 0.5) { threshold = fsCutoutBayer4(px); }
  return threshold >= open;
}
`);

export function applyFoliageCutout(
  material: THREE.Material,
  opts: FoliageCutoutOptions = {},
): FoliageCutoutHandle {
  const radius = Math.max(opts.radius ?? 0.14, 0.001);
  const maxOpen = THREE.MathUtils.clamp(opts.maxOpen ?? 0.92, 0, 1);
  const feetMargin = Number.isFinite(opts.feetMargin) ? opts.feetMargin! : 0.45;
  const depthMargin = Number.isFinite(opts.depthMargin) ? opts.depthMargin! : 0.25;
  const ditherMode = opts.dither === "bayer4" ? 1 : 0;
  const initRes =
    opts.resolution instanceof THREE.Vector2
      ? opts.resolution.clone()
      : new THREE.Vector2(opts.resolution?.[0] ?? 1920, opts.resolution?.[1] ?? 1080);

  const heroUvUniform = { value: new THREE.Vector2(0.5, 0.5) };
  const radiusUniform = { value: radius };
  const maxOpenUniform = { value: 0 };
  const depthFeetUniform = { value: new THREE.Vector2(0, -1e6) };
  const resolutionUniform = { value: initRes };
  const ditherUniform = { value: ditherMode };

  const hookHandle = addMaterialHook(material, {
    id: "foliage-cutout",
    key: "foliage-cutout",
    priority: -10,
    uniforms: {
      uCutHeroUv: heroUvUniform,
      uCutRadius: radiusUniform,
      uCutMaxOpen: maxOpenUniform,
      uCutDepthFeet: depthFeetUniform,
      uCutResolution: resolutionUniform,
      uCutDitherMode: ditherUniform,
    },
    nodes: (u, { depthOnly }) =>
      depthOnly
        ? {}
        : {
            mask: () =>
              cutout.fsCutoutKeep(
                screenCoordinate,
                u.uCutResolution,
                u.uCutHeroUv,
                u.uCutRadius,
                u.uCutMaxOpen,
                u.uCutDepthFeet,
                positionView.z.negate(),
                positionWorld.y,
                u.uCutDitherMode,
              ),
          },
  });

  const live = getMaterialHookUniforms(material) as Record<string, HookUniform | undefined>;
  let disposed = false;
  return {
    update(heroScreenUv, heroViewDepth, feetY, resW, resH) {
      if (disposed) return;
      const hx = heroScreenUv instanceof THREE.Vector2 ? heroScreenUv.x : heroScreenUv[0];
      const hy = heroScreenUv instanceof THREE.Vector2 ? heroScreenUv.y : heroScreenUv[1];
      const uHero = (live.uCutHeroUv ?? heroUvUniform).value as THREE.Vector2;
      const uDepthFeet = (live.uCutDepthFeet ?? depthFeetUniform).value as THREE.Vector2;
      const uRes = (live.uCutResolution ?? resolutionUniform).value as THREE.Vector2;
      const uOpen = live.uCutMaxOpen ?? maxOpenUniform;
      uHero.set(Number.isFinite(hx) ? hx : 0.5, Number.isFinite(hy) ? hy : 0.5);
      const safeDepth = Number.isFinite(heroViewDepth) ? heroViewDepth - depthMargin : 0;
      const safeFeet = Number.isFinite(feetY) ? feetY + feetMargin : 1e6;
      uDepthFeet.set(safeDepth, safeFeet);
      uOpen.value = Number.isFinite(heroViewDepth) && heroViewDepth > 0 ? maxOpen : 0;
      if (
        typeof resW === "number" &&
        Number.isFinite(resW) &&
        resW > 0 &&
        typeof resH === "number" &&
        Number.isFinite(resH) &&
        resH > 0
      ) {
        uRes.set(resW, resH);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hookHandle.dispose();
    },
  };
}

export interface SurfaceDotGridOptions {
  cellCount?: number | readonly [number, number];
  radius?: number;
  color?: THREE.ColorRepresentation;
  opacity?: number;
  emissive?: number;
  reveal?: number;
  coordinateSpace?: "uv" | "worldXZ" | "worldXY";
}

const dotGrid = wgslLibrary(`
fn fsDotGrid(uv: vec2f, at: vec3f, plane: f32, cells: vec2f, radius: f32, reveal: f32) -> f32 {
  var spot = uv;
  if (plane > 1.5) { spot = at.xy; } else if (plane > 0.5) { spot = at.xz; }
  let grid = spot * cells;
  let pixel = max(fwidth(grid), vec2f(0.0001));
  let size = max(pixel.x, pixel.y);
  let d = length(fract(grid) - 0.5);
  let ink = 1.0 - smoothstep(radius - 0.5 * size, radius + 0.5 * size, d);
  return mix(ink, 3.14159265 * radius * radius, smoothstep(0.35, 1.0, size)) * saturate(reveal);
}
`);

export function applySurfaceDotGrid<T extends THREE.Material>(
  material: T,
  opts: SurfaceDotGridOptions = {},
): T {
  if (hasMaterialHook(material, "surface-dot-grid")) return material;
  const cellX = Array.isArray(opts.cellCount) ? opts.cellCount[0] : (opts.cellCount ?? 24);
  const cellY = Array.isArray(opts.cellCount) ? opts.cellCount[1] : (opts.cellCount ?? 24);
  const safeCellX = Number.isFinite(cellX) && cellX > 0 ? cellX : 24;
  const safeCellY = Number.isFinite(cellY) && cellY > 0 ? cellY : 24;
  const radius = THREE.MathUtils.clamp(opts.radius ?? 0.085, 0.005, 0.48);
  const opacity = THREE.MathUtils.clamp(opts.opacity ?? 0.85, 0, 1);
  const emissive =
    typeof opts.emissive === "number" && Number.isFinite(opts.emissive)
      ? Math.max(0, opts.emissive)
      : 0.25;
  const reveal = THREE.MathUtils.clamp(opts.reveal ?? 1, 0, 1);
  const spaceIdx =
    opts.coordinateSpace === "worldXZ" ? 1 : opts.coordinateSpace === "worldXY" ? 2 : 0;

  addMaterialHook(material, {
    id: "surface-dot-grid",
    key: "surface-dot-grid",
    priority: 18,
    uniforms: {
      uDotCellCount: { value: new THREE.Vector2(safeCellX, safeCellY) },
      uDotRadius: { value: radius },
      uDotColor: { value: new THREE.Color(opts.color ?? "#8eeee0") },
      uDotOpacity: { value: opacity },
      uDotEmissive: { value: emissive },
      uDotReveal: { value: reveal },
      uDotSpace: { value: spaceIdx },
    },
    nodes(u) {
      const ink = dotGrid
        .fsDotGrid(uv(), positionWorld, u.uDotSpace, u.uDotCellCount, u.uDotRadius, u.uDotReveal)
        .toVar();
      return {
        color: (c) => vec4(mix(c.rgb, u.uDotColor, ink.mul(u.uDotOpacity)), c.a),
        emissive: (e) => e.add(vec3(u.uDotColor).mul(ink.mul(u.uDotEmissive))),
      };
    },
  });
  return material;
}

export interface WireframeScanRevealOptions {
  origin?: THREE.Vector3 | readonly [number, number, number];
  maxRadius?: number;
  solidLag?: number;
  rimWidth?: number;
  wireTrail?: number;
  wobbleAmp?: number;
  wobbleFreq?: number;
  color?: THREE.ColorRepresentation;
  wireOpacity?: number;
  trailDarken?: number;
  edgeThresholdAngle?: number;
  useWireframe?: boolean;
  autoDisposeOnComplete?: boolean;
}

export interface WireframeScanRevealHandle {
  readonly cages: readonly THREE.LineSegments[];
  readonly materials: readonly THREE.Material[];
  readonly maxRadius: number;
  readonly origin: THREE.Vector3;
  update: (progress: number) => void;
  dispose: () => void;
}

const scan = wgslLibrary(`
fn fsScanWobble(p: vec3f, amp: f32, freq: f32) -> f32 {
  return (sin(p.y * freq + p.x * (freq * 0.63)) * 0.68 + sin(p.z * (freq * 1.91) + p.y * (freq * 1.18)) * 0.32) * amp;
}

fn fsScanKeep(at: vec3f, origin: vec3f, enabled: f32, front: f32, wobble: vec2f) -> bool {
  return enabled <= 0.5 || distance(at, origin) <= front + fsScanWobble(at, wobble.x, wobble.y);
}

fn fsScanShade(light: vec3f, at: vec3f, origin: vec3f, enabled: f32, front: f32, rim: f32, tint: vec3f, darken: f32) -> vec3f {
  if (enabled <= 0.5) { return light; }
  let d = (distance(at, origin) - front) / max(rim, 1e-4);
  let glow = exp(-2.8 * d * d);
  let trail = smoothstep(-5.0, -1.2, d) * (1.0 - smoothstep(-0.2, 0.5, d));
  return mix(mix(light, light * (1.0 - darken) + tint * 0.08, trail * 0.64), tint, glow * 0.72);
}

fn fsScanWire(at: vec3f, origin: vec3f, radius: f32, rim: f32, trail: f32, opacity: f32) -> f32 {
  let d = distance(at, origin);
  let e = (d - radius) / max(rim, 1e-4);
  let tail = smoothstep(radius - trail, radius, d) * (1.0 - smoothstep(radius, radius + rim * 1.5, d));
  return saturate((exp(-e * e) * 1.60 + tail * 0.34) * opacity);
}
`);

const smooth01 = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

interface WireUniforms {
  uScanOrigin: HookUniform<THREE.Vector3>;
  uScanRadius: HookUniform<number>;
  uScanEnabled: HookUniform<number>;
  uScanRim: HookUniform<number>;
  uScanTrail: HookUniform<number>;
  uScanWireOpacity: HookUniform<number>;
  uScanColor: HookUniform<THREE.Color>;
}

const DEPTH_NUDGE = 0.000065;

function wireMaterial(shared: WireUniforms): THREE.NodeMaterial {
  const live = <T extends "float" | "vec3" | "color">(name: keyof WireUniforms, type: T) =>
    reference("value", type, shared[name]) as unknown as NodeOf<T extends "float" ? T : "vec3">;
  const glow = scan
    .fsScanWire(
      positionWorld,
      live("uScanOrigin", "vec3"),
      live("uScanRadius", "float"),
      live("uScanRim", "float"),
      live("uScanTrail", "float"),
      live("uScanWireOpacity", "float"),
    )
    .mul(step(0.5, live("uScanEnabled", "float")))
    .toVar();
  const material = new THREE.NodeMaterial();
  Object.assign(material, {
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const clip = modelViewProjection as NodeOf<"vec4">;
  material.vertexNode = clip.sub(vec4(0, 0, clip.w.mul(DEPTH_NUDGE), 0));
  material.fragmentNode = Fn(() => {
    glow.lessThan(0.01).discard();
    return vec4(live("uScanColor", "color").mul(glow), glow);
  })();
  return material;
}

export function applyWireframeScanReveal(
  root: THREE.Object3D,
  opts: WireframeScanRevealOptions = {},
): WireframeScanRevealHandle {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root, true);
  const size = new THREE.Vector3();
  if (!box.isEmpty()) box.getSize(size);
  const diag = Math.max(0.5, size.length());

  const origin =
    opts.origin instanceof THREE.Vector3
      ? opts.origin.clone()
      : Array.isArray(opts.origin)
        ? new THREE.Vector3(opts.origin[0], opts.origin[1], opts.origin[2])
        : box.isEmpty()
          ? new THREE.Vector3(-1, -0.5, -1)
          : new THREE.Vector3(
              box.min.x - diag * 0.12,
              box.min.y - diag * 0.08,
              box.min.z - diag * 0.08,
            );

  const solidLag =
    typeof opts.solidLag === "number" && Number.isFinite(opts.solidLag)
      ? Math.max(0, opts.solidLag)
      : Math.max(0.15, diag * 0.18);
  const rimWidth =
    typeof opts.rimWidth === "number" && Number.isFinite(opts.rimWidth)
      ? Math.max(1e-3, opts.rimWidth)
      : Math.max(0.05, diag * 0.06);
  const wireTrail =
    typeof opts.wireTrail === "number" && Number.isFinite(opts.wireTrail)
      ? Math.max(1e-3, opts.wireTrail)
      : Math.max(0.3, diag * 0.35);
  const wobbleAmp =
    typeof opts.wobbleAmp === "number" && Number.isFinite(opts.wobbleAmp)
      ? Math.max(0, opts.wobbleAmp)
      : Math.max(0.02, diag * 0.025);
  const wobbleFreq =
    typeof opts.wobbleFreq === "number" && Number.isFinite(opts.wobbleFreq)
      ? Math.max(0, opts.wobbleFreq)
      : 6.0 / diag;
  const baseWireOpacity = THREE.MathUtils.clamp(opts.wireOpacity ?? 1, 0, 1);
  const trailDarken = THREE.MathUtils.clamp(opts.trailDarken ?? 0.52, 0, 1);
  const edgeAngle = opts.edgeThresholdAngle ?? 25;
  const useWireframe = opts.useWireframe ?? true;
  const autoDisposeOnComplete = opts.autoDisposeOnComplete ?? true;

  let maxCornerDist = diag;
  if (!box.isEmpty()) {
    const corner = new THREE.Vector3();
    maxCornerDist = 0;
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          corner.set(
            ix ? box.max.x : box.min.x,
            iy ? box.max.y : box.min.y,
            iz ? box.max.z : box.min.z,
          );
          maxCornerDist = Math.max(maxCornerDist, corner.distanceTo(origin));
        }
      }
    }
  }
  const maxRadius =
    typeof opts.maxRadius === "number" && Number.isFinite(opts.maxRadius) && opts.maxRadius > 0
      ? opts.maxRadius
      : maxCornerDist + solidLag + wobbleAmp * 1.6 + 5.0 * rimWidth + diag * 0.15 + 0.5;

  const sharedUniforms = {
    uScanOrigin: { value: origin.clone() },
    uScanRadius: { value: 0 },
    uScanEnabled: { value: 1 },
    uScanLag: { value: solidLag },
    uScanRim: { value: rimWidth },
    uScanTrail: { value: wireTrail },
    uScanWobbleAmp: { value: wobbleAmp },
    uScanWobbleFreq: { value: wobbleFreq },
    uScanWireOpacity: { value: baseWireOpacity },
    uScanColor: { value: new THREE.Color(opts.color ?? "#2effea") },
    uScanTrailDarken: { value: trailDarken },
  };

  const hookedMaterials: THREE.Material[] = [];
  const hookHandles: Array<{ dispose(): void }> = [];
  const targetMeshes: THREE.Mesh[] = [];
  const seenMats = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.userData?.isScanWireCage) return;
    if (obj.geometry) targetMeshes.push(obj);
    for (const mat of [obj.material].flat()) {
      if (!mat || seenMats.has(mat)) continue;
      seenMats.add(mat);
      hookedMaterials.push(mat);
      if (!hasMaterialHook(mat, "wireframe-scan-reveal")) {
        const handle = addMaterialHook(mat, {
          id: "wireframe-scan-reveal",
          key: "wireframe-scan-reveal",
          priority: 25,
          uniforms: sharedUniforms,
          nodes(u) {
            const front = u.uScanRadius.sub(u.uScanLag);
            return {
              mask: () =>
                scan.fsScanKeep(
                  positionWorld,
                  u.uScanOrigin,
                  u.uScanEnabled,
                  front,
                  vec2(u.uScanWobbleAmp, u.uScanWobbleFreq),
                ),
              output: (c) =>
                vec4(
                  scan.fsScanShade(
                    c.rgb,
                    positionWorld,
                    u.uScanOrigin,
                    u.uScanEnabled,
                    front,
                    u.uScanRim,
                    u.uScanColor,
                    u.uScanTrailDarken,
                  ),
                  c.a,
                ),
            };
          },
        });
        hookHandles.push(handle);
      }
    }
  });

  const cages: THREE.LineSegments[] = [];
  let cageMat: THREE.NodeMaterial | null = null;

  const buildCages = () => {
    if (!useWireframe || targetMeshes.length === 0 || cages.length > 0 || cageMat !== null) return;
    cageMat = wireMaterial(sharedUniforms);
    try {
      for (const mesh of targetMeshes) {
        const edgeGeo =
          edgeAngle < 0
            ? new THREE.WireframeGeometry(mesh.geometry)
            : new THREE.EdgesGeometry(mesh.geometry, edgeAngle);
        const line = new THREE.LineSegments(edgeGeo, cageMat);
        line.frustumCulled = mesh.frustumCulled;
        line.userData = { ...line.userData, isScanWireCage: true };
        cages.push(line);
        mesh.add(line);
      }
    } catch (err) {
      cleanupCages();
      throw err;
    }
  };

  const cleanupCages = () => {
    while (cages.length > 0) {
      const line = cages.pop()!;
      line.removeFromParent();
      line.geometry.dispose();
    }
    if (cageMat) {
      cageMat.dispose();
      cageMat = null;
    }
  };

  try {
    buildCages();
  } catch (err) {
    while (hookHandles.length > 0) hookHandles.pop()?.dispose();
    throw err;
  }

  let disposed = false;

  const update = (progress: number) => {
    if (disposed) return;
    const p = THREE.MathUtils.clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
    const eased = 1 - Math.pow(1 - p, 1.35);
    const wireAlpha = Math.min(1, p / 0.06) * (1 - smooth01(0.72, 1, p));
    sharedUniforms.uScanRadius.value = eased * maxRadius;
    sharedUniforms.uScanWireOpacity.value = wireAlpha * baseWireOpacity;
    sharedUniforms.uScanEnabled.value = p < 1 ? 1 : 0;

    if (p >= 1) {
      if (autoDisposeOnComplete) cleanupCages();
      else {
        for (const c of cages) c.visible = false;
      }
    } else if (useWireframe) {
      if (cages.length === 0) buildCages();
      for (const c of cages) c.visible = wireAlpha * baseWireOpacity > 0.005;
    }
  };

  update(0);

  return {
    cages,
    materials: hookedMaterials,
    maxRadius,
    origin,
    update,
    dispose() {
      if (disposed) return;
      disposed = true;
      cleanupCages();
      while (hookHandles.length > 0) hookHandles.pop()?.dispose();
    },
  };
}
