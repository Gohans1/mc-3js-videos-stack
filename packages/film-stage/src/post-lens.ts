import { uniform } from "three/tsl";
import * as THREE from "three/webgpu";

import {
  type CasSharpenConfig,
  DEFAULT_CAS_SHARPEN,
  DEFAULT_HEAT_HAZE,
  DEFAULT_RAIN_GLASS,
  type HeatHazeConfig,
  type OpticalFinishConfig,
  type RainGlassConfig,
  resolveOpticalFinishConfig,
  resolveScreenEffectConfig,
  type ScreenEffectOptions,
  type ScreenEffectPresetId,
} from "./post-meta";
import {
  clampNumber,
  type Color,
  screen,
  ScreenEffect,
  type ScreenPixel,
  screenShader,
} from "./screen-effect";
import { common, hash } from "./shader-functions";
import { wgslLibrary } from "./wgsl-library";

const sharpen = screenShader(
  "casSharpen",
  `
  if (uSharpness <= 0.0) {
    return color;
  }
  let c = saturate(color.rgb);
  let n = saturate(tap(source, sourceSampler, uv + vec2f(0.0, texel.y)).rgb);
  let s = saturate(tap(source, sourceSampler, uv - vec2f(0.0, texel.y)).rgb);
  let e = saturate(tap(source, sourceSampler, uv + vec2f(texel.x, 0.0)).rgb);
  let w = saturate(tap(source, sourceSampler, uv - vec2f(texel.x, 0.0)).rgb);

  let mn = min(c, min(min(n, s), min(e, w)));
  let mx = max(c, max(max(n, s), max(e, w)));
  let amp = sqrt(saturate(min(mn, 1.0 - mx) / max(mx, vec3f(1e-5))));
  let peak = -1.0 / mix(8.0, 5.0, saturate(uSharpness));
  let weight = amp * peak;
  let sharpened = (c + (n + s + e + w) * weight) / (1.0 + 4.0 * weight);
  return vec4f(saturate(sharpened), color.a);
`,
);

export class SharpenEffect extends ScreenEffect {
  declare sharpness: number;

  constructor(options: Partial<CasSharpenConfig> = {}) {
    super("CAS sharpen", true);
    this.knobs({ sharpness: [options.sharpness, DEFAULT_CAS_SHARPEN.sharpness, 0, 1] });
  }

  override get active(): boolean {
    return super.active && this.sharpness > 0;
  }

  color(pixel: ScreenPixel): Color {
    return sharpen(pixel, this.inputs);
  }
}

const hazeFunctions = wgslLibrary(
  `
fn hazeValueNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = fsHash12(i);
  let b = fsHash12(i + vec2f(1.0, 0.0));
  let c = fsHash12(i + vec2f(0.0, 1.0));
  let d = fsHash12(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
`,
  hash,
);

const haze = screenShader(
  "heatHaze",
  `
  if (uIntensity <= 0.0 && uShockStrength <= 0.0) {
    return color;
  }

  var disp = vec2f(0.0);
  if (uIntensity > 0.0) {
    let p = vec2f(uv.x * uFrequency * aspect, uv.y * uFrequency - uTime * uSpeed);
    let n1 = hazeValueNoise(p) - 0.5;
    let n2 = hazeValueNoise(p * 2.13 + vec2f(17.3, -9.1)) - 0.5;
    let plume = mix(1.0, smoothstep(0.0, 0.25, uv.y) * (1.0 - smoothstep(0.55, 1.0, uv.y)), uPlumeMask);
    disp += vec2f(n1 * 0.7 + n2 * 0.3, (n2 - n1) * 0.45) * uIntensity * plume;
  }

  if (uShockStrength > 0.0 && uShockRadius > 0.0) {
    let d = (uv - uShockCenter) * vec2f(aspect, 1.0);
    let dist = length(d);
    let ring = exp(-pow(max(abs(dist - uShockRadius) / max(uShockWidth, 0.004), 0.0), 2.0));
    let dir = d / max(dist, 1e-4);
    disp += (dir / vec2f(aspect, 1.0)) * ring * uShockStrength;
  }

  let sUv = clamp(uv + disp, vec2f(0.001), vec2f(0.999));
  return tap(source, sourceSampler, sUv);
`,
  hazeFunctions,
);

export class HeatHazeEffect extends ScreenEffect {
  declare intensity: number;
  declare frequency: number;
  declare speed: number;
  declare plumeMask: number;
  declare shockRadius: number;
  declare shockWidth: number;
  declare shockStrength: number;
  readonly shockCenter = new THREE.Vector2();

  constructor(options: Partial<HeatHazeConfig> = {}) {
    super("heat haze", true);
    const base = DEFAULT_HEAT_HAZE;
    this.knobs({
      intensity: [options.intensity, base.intensity, 0, 0.15],
      frequency: [options.frequency, base.frequency, 1, 64],
      speed: [options.speed, base.speed, 0, 20],
      plumeMask: [options.plumeMask, base.plumeMask, 0, 1],
      shockRadius: [options.shockwaveRadius, base.shockwaveRadius, 0, 2],
      shockWidth: [options.shockwaveWidth, base.shockwaveWidth, 0.005, 0.5],
      shockStrength: [options.shockwaveStrength, base.shockwaveStrength, 0, 0.2],
    });
    this.shockCenter.set(...(options.shockwaveCenter ?? base.shockwaveCenter));
    this.inputs.uShockCenter = uniform(this.shockCenter);
  }

  override get active(): boolean {
    return super.active && (this.intensity > 0 || this.shockStrength > 0);
  }

  setShockwave(radius: number, strength: number, center?: readonly [number, number]): void {
    this.shockRadius = clampNumber(radius, 0, 2, 0);
    this.shockStrength = clampNumber(strength, 0, 0.2, 0);
    if (center)
      this.shockCenter.set(clampNumber(center[0], 0, 1, 0.5), clampNumber(center[1], 0, 1, 0.5));
  }

  color(pixel: ScreenPixel): Color {
    return haze(pixel, { ...this.inputs, uTime: pixel.view.time });
  }
}

const rainFunctions = wgslLibrary(
  `
fn rainHash22(p: vec2f) -> vec2f {
  let q = vec2u(vec2i(floor(p)));
  let first = fsPcg1d(q.x + fsPcg1d(q.y));
  let second = fsPcg1d(first ^ 0x9e3779b9u);
  return vec2f(f32(first >> 8u), f32(second >> 8u)) * (1.0 / 16777216.0);
}

fn rainLayer(uv: vec2f, aspect: f32, scale: f32, speed: f32, trailLen: f32, t: f32, seedOffset: f32) -> vec3f {
  let grid = vec2f(scale * aspect, scale * 0.55);
  var p = uv * grid;
  p.y += t * speed * 0.35;
  let id = floor(p);
  let gv = fract(p) - 0.5;
  let rnd = rainHash22(id + vec2f(seedOffset, seedOffset * 1.7));
  let phase = fract(t * speed * (0.65 + 0.5 * rnd.y) + rnd.x);
  let dropY = 0.42 - phase * 0.84;
  let dropX = (rnd.x - 0.5) * 0.62 + sin((uv.y * 8.0 + rnd.y * 6.28318)) * 0.08;
  let d = (gv - vec2f(dropX, dropY)) * vec2f(1.0, 1.35);
  let dropMask = 1.0 - smoothstep(0.05, 0.16, length(d));

  let trailDistX = abs(gv.x - dropX);
  let aboveDrop = smoothstep(dropY, dropY + 0.06, gv.y) * (1.0 - smoothstep(dropY + trailLen * 0.55, dropY + trailLen * 0.85, gv.y));
  let trailMask = (1.0 - smoothstep(0.015, 0.065, trailDistX)) * aboveDrop * 0.65;
  let mask = saturate(max(dropMask, trailMask));
  let normal = d * dropMask + vec2f(gv.x - dropX, 0.0) * trailMask * 0.5;
  return vec3f(normal, mask);
}

fn rainWetPearl(p: vec2f, radii: vec2f) -> vec2f {
  let q = p / max(radii, vec2f(0.05));
  let d = length(q);
  let aa = 0.58 / max(0.15, min(radii.x, radii.y));
  let body = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, d);
  let edge = 1.0 - smoothstep(0.94, 1.0 + aa * 1.6, d);
  let cOff = q - vec2f(-0.31, 0.39);
  let catchlight = exp(-11.0 * dot(cOff, cOff));
  let foot = exp(-18.0 * pow(abs(q.y + 0.61), 2.0)) * exp(-1.8 * q.x * q.x);
  return vec2f(edge * (0.28 + 0.48 * smoothstep(0.28, 1.0, d)), body * (0.10 + 0.64 * foot + 1.32 * catchlight + 0.27 * smoothstep(0.66, 0.96, d)));
}

fn rainSprayDrop(p: vec2f, v: vec2f, size: f32, exposureSec: f32) -> vec2f {
  let trail = v * exposureSec;
  let along = clamp(dot(p, trail) / max(0.001, dot(trail, trail)), -0.5, 0.5);
  return rainWetPearl(p - trail * along, vec2f(size)) / (1.0 + 0.13 * length(trail));
}

fn rainCrownSplash(uv: vec2f, aspect: f32, t: f32, exposureSec: f32) -> vec2f {
  let px = vec2f(uv.x * aspect, uv.y) * 600.0;
  let rimY = 18.0;
  var shine = vec2f(0.0);
  let line = px.y - rimY;
  if (abs(line) > 90.0) { return shine; }
  for (var j: i32 = 0; j < 6; j++) {
    let seed = f32(j) + 1.0;
    let s0 = fsHash12(vec2f(seed, 17.0));
    let period = 1.84 + 0.86 * s0;
    let u = t / period + fract(0.61803 * f32(j) + 0.14 * s0);
    let k = seed * 53.0 + floor(u);
    let dt = fract(u) * period - 0.175;
    let x = ((f32(j) + 0.08 + 0.84 * fsHash12(vec2f(k, 5.0))) / 6.0) * (600.0 * aspect);
    let hit = px - vec2f(x, rimY);
    if (abs(hit.x) > 40.0 || dt < 0.0 || dt >= 0.43) { continue; }
    let size = 0.80 + 0.46 * fsHash12(vec2f(k, 8.0));
    let life = dt / 0.43;
    let fade = 1.0 - smoothstep(0.21, 1.0, life);
    let wave = length(vec2f(hit.x, line * 4.2));
    let ring = exp(-0.58 * pow(abs(wave - 17.0 * (1.0 - exp(-6.0 * life))), 2.0));
    shine += vec2f(0.31, 0.63) * ring * fade * smoothstep(0.0, 0.025, dt);
    for (var n: i32 = 0; n < 4; n++) {
      let a = f32(n);
      let salt = fsHash12(vec2f(k, 2.7 * a));
      let v = vec2f((a - 1.67) * 36.0 + 12.0 * salt, (61.0 + 52.0 * salt) * size);
      let loc = dt * (v - vec2f(0.0, 336.0 * dt));
      let strength = fade * smoothstep(-1.0, 2.0, loc.y);
      shine += rainSprayDrop(hit - loc, v - vec2f(0.0, 672.0 * dt), (0.79 + 0.56 * salt) * size, exposureSec) * strength;
    }
  }
  return shine;
}
`,
  hash,
);

const rain = screenShader(
  "rainGlass",
  `
  if (uIntensity <= 0.0 && uBevelDispersion <= 0.0 && uRimSplash <= 0.0) {
    return color;
  }

  let t = floor(uTime * 60.0) / 60.0;
  var l1 = vec3f(0.0);
  var l2 = vec3f(0.0);
  if (uIntensity > 0.0) {
    l1 = rainLayer(uv, aspect, uScale, uSpeed, uTrailLength, t, 11.0);
    l2 = rainLayer(uv + vec2f(0.37, 0.19), aspect, uScale * 1.65, uSpeed * 0.72, uTrailLength * 0.7, t, 53.0);
  }
  let mask = saturate(max(l1.z, l2.z * 0.85) * uIntensity);
  let refr = (l1.xy + l2.xy * 0.7) * uRefraction * uIntensity;

  let bevelW = max(uBevelWidth, 0.005);
  var bevelOffset = vec2f(0.0);
  var bevelRim = 0.0;
  var bevelMask = 0.0;
  if (uBevelDispersion > 0.0) {
    let centered = uv - 0.5;
    let edgeDist = 0.5 - max(abs(centered.x), abs(centered.y));
    let shoulder = saturate(1.0 - edgeDist / bevelW);
    if (shoulder > 0.001) {
      let slope = shoulder * shoulder * (2.30 - 1.31 * shoulder);
      let outward = normalize(centered + vec2f(1e-5));
      let bevelN = normalize(vec3f(outward * slope, sqrt(max(1.0 - slope * slope, 0.001))));
      let ray = refract(vec3f(0.0, 0.0, -1.0), bevelN, 1.0 / 1.46);
      bevelOffset = (bevelW * 0.45) * ray.xy / max(0.15, -ray.z);
      let fresnel = 0.04 + 0.96 * pow(max(0.0, 1.0 - bevelN.z), 5.0);
      let band = exp(-pow(abs(edgeDist - bevelW * 0.22) / max(bevelW * 0.18, 0.002), 2.0));
      bevelRim = shoulder * (0.10 + fresnel * 0.34 + 0.075 * band) * saturate(uBevelDispersion);
      bevelMask = shoulder;
    }
  }

  let q = clamp(uv - refr - bevelOffset, vec2f(0.001), vec2f(0.999));
  var sharpCol: vec4f;
  if (uBevelDispersion > 0.0 && bevelMask > 0.001) {
    let disp = (q - uv) * 0.045 * uBevelDispersion;
    let r = tap(source, sourceSampler, clamp(q + disp, vec2f(0.001), vec2f(0.999))).r;
    let gSample = tap(source, sourceSampler, q);
    let b = tap(source, sourceSampler, clamp(q - disp, vec2f(0.001), vec2f(0.999))).b;
    sharpCol = vec4f(r, gSample.g, b, gSample.a);
    let reflUv = clamp(uv + normalize(uv - 0.5 + vec2f(1e-5)) * bevelW * 0.35, vec2f(0.001), vec2f(0.999));
    sharpCol = vec4f(mix(sharpCol.rgb, tap(source, sourceSampler, reflUv).rgb, bevelRim), sharpCol.a);
  } else {
    sharpCol = tap(source, sourceSampler, q);
  }

  if (uSnellDroplets > 0.0 && mask > 0.015) {
    var snellN = (l1.xy + l2.xy * 0.7) * 3.2;
    let nr2 = dot(snellN, snellN);
    if (nr2 > 0.995) { snellN *= sqrt(0.995 / nr2); }
    let r2 = min(0.995, dot(snellN, snellN));
    const eta = 1.0 / 1.333;
    let cosine = sqrt(max(0.0, 1.0 - r2));
    let k = sqrt(max(0.0, 1.0 - eta * eta * r2)) - eta * cosine;
    let aspectScale = vec2f(max(aspect, 0.1), 1.0);
    let bend = snellN / aspectScale;
    let path = clamp(
      q - 0.157 * bend * k / max(eta + k * cosine, 0.05) * clamp(uSnellDroplets, 0.0, 2.0),
      vec2f(0.001),
      vec2f(0.999)
    );
    let across = 0.0058 * vec2f(-snellN.y, snellN.x) / aspectScale;
    let snellImg = 0.44 * tap(source, sourceSampler, path).rgb + 0.28 * (
      tap(source, sourceSampler, clamp(path + across, vec2f(0.001), vec2f(0.999))).rgb +
      tap(source, sourceSampler, clamp(path - across, vec2f(0.001), vec2f(0.999))).rgb
    );
    let edge = 1.0 - cosine;
    let fresnel = 0.0204 + 0.9796 * edge * edge * edge * edge * edge;
    let rimSample = tap(source, sourceSampler, clamp(uv + 0.026 * bend, vec2f(0.001), vec2f(0.999))).rgb;
    let droplet = mix(snellImg, rimSample, fresnel * 0.65);
    sharpCol = vec4f(mix(sharpCol.rgb, droplet, saturate(mask * 0.78 * uSnellDroplets)), sharpCol.a);
  }

  let blurRad = uBlur * 0.0045 * uIntensity * (1.0 - mask);
  var outCol: vec4f;
  if (blurRad > 0.0001) {
    let bx = vec2f(blurRad / max(aspect, 0.1), 0.0);
    let by = vec2f(0.0, blurRad);
    let blurred = (
      tap(source, sourceSampler, clamp(uv + bx + by, vec2f(0.001), vec2f(0.999))) +
      tap(source, sourceSampler, clamp(uv - bx + by, vec2f(0.001), vec2f(0.999))) +
      tap(source, sourceSampler, clamp(uv + bx - by, vec2f(0.001), vec2f(0.999))) +
      tap(source, sourceSampler, clamp(uv - bx - by, vec2f(0.001), vec2f(0.999)))
    ) * 0.25;
    outCol = mix(blurred, sharpCol, max(mask, bevelMask));
  } else {
    outCol = mix(color, sharpCol, max(mask, bevelMask));
  }

  if (uRimSplash > 0.0) {
    let splash = rainCrownSplash(uv, aspect, t, uSprayExposureSec);
    let wet = clamp(uRimSplash, 0.0, 2.0);
    outCol = vec4f(mix(outCol.rgb, vec3f(0.016, 0.042, 0.063), min(0.83, splash.x * wet)), outCol.a);
    outCol = vec4f(mix(outCol.rgb, vec3f(0.96, 0.99, 1.0), saturate(1.0 - exp(-1.52 * splash.y * wet))), outCol.a);
  }

  return outCol;
`,
  rainFunctions,
);

export interface RainGlassOptions extends Partial<RainGlassConfig> {
  bevelDispersion?: number;
  bevelWidth?: number;
  rimSplash?: number;
  sprayExposureSec?: number;
  snellDroplets?: number;
}

export class RainGlassEffect extends ScreenEffect {
  declare intensity: number;
  declare scale: number;
  declare speed: number;
  declare blur: number;
  declare refraction: number;
  declare trailLength: number;
  declare bevelDispersion: number;
  declare bevelWidth: number;
  declare rimSplash: number;
  declare sprayExposureSec: number;
  declare snellDroplets: number;

  constructor(options: RainGlassOptions = {}) {
    super("rain on glass", true);
    const base = DEFAULT_RAIN_GLASS;
    this.knobs({
      intensity: [options.intensity, base.intensity, 0, 1],
      scale: [options.scale, base.scale, 1, 24],
      speed: [options.speed, base.speed, 0, 5],
      blur: [options.blur, base.blur, 0, 1],
      refraction: [options.refraction, base.refraction, 0, 0.15],
      trailLength: [options.trailLength, base.trailLength, 0.1, 1.2],
      bevelDispersion: [options.bevelDispersion, 0, 0, 2],
      bevelWidth: [options.bevelWidth, 0.06, 0.005, 0.25],
      rimSplash: [options.rimSplash, 0, 0, 2],
      sprayExposureSec: [options.sprayExposureSec, 0.011, 0.001, 0.05],
      snellDroplets: [options.snellDroplets, 0, 0, 2],
    });
  }

  override get active(): boolean {
    return super.active && (this.intensity > 0 || this.bevelDispersion > 0 || this.rimSplash > 0);
  }

  color(pixel: ScreenPixel): Color {
    return rain(pixel, { ...this.inputs, uTime: pixel.view.time });
  }
}

const finishFunctions = wgslLibrary(`

fn opticalFovToFocal(fovDegrees: f32) -> f32 {
  return 1.0 / tan(radians(clamp(fovDegrees, 5.0, 160.0)) * 0.5);
}

fn opticalVignette(screenUv: vec2f, focal: f32) -> f32 {
  let f2 = focal * focal;
  let k = f2 / (f2 + dot(screenUv, screenUv));
  return k * k;
}

fn opticalFilmGrain(col: vec3f, amount: f32, n: vec3f) -> vec3f {
  let response = sqrt(max(col, vec3f(0.0)));
  let shadowLift = mix(vec3f(1.18), vec3f(0.72), saturate(col / (col + vec3f(0.35))));
  return col + amount * response * shadowLift * n;
}
`);

const finish = screenShader(
  "opticalFinish",
  `
  var baseSample = color;
  if (uGateWeave > 0.0) {
    let qWeave = fsMod(floor(uTime * max(uGateWeaveFps, 1.0)), 65536.0);
    let wx = (fsHash13(vec3f(13.0, 29.0, qWeave)) * 2.0 - 1.0) * uGateWeave;
    let wy = (fsHash13(vec3f(71.0, 103.0, qWeave)) * 2.0 - 1.0) * uGateWeave;
    let wUv = clamp(uv + vec2f(wx, wy) * texel, vec2f(0.0005), vec2f(0.9995));
    baseSample = tap(source, sourceSampler, wUv);
  }
  var col = max(baseSample.rgb, vec3f(0.0));
  if (uVignette > 0.0) {
    let p = (uv * 2.0 - 1.0) * vec2f(aspect, 1.0);
    let focal = opticalFovToFocal(uFovDeg);
    let cos4 = opticalVignette(p, focal);
    col *= mix(1.0, cos4, saturate(uVignette));
  }
  if (uGrain > 0.0) {
    let qFrame = fsMod(floor(uTime * max(uGrainFps, 1.0)), 65536.0);
    let fc = floor(pixel);
    var noise: vec3f;
    if (uRgbGrain > 0.5) {
      let nr = fsHash13(vec3f(fc, qFrame)) * 2.0 - 1.0;
      let ng = fsHash13(vec3f(fc + vec2f(17.0, 31.0), qFrame + 97.0)) * 2.0 - 1.0;
      let nb = fsHash13(vec3f(fc + vec2f(43.0, 67.0), qFrame + 211.0)) * 2.0 - 1.0;
      noise = vec3f(nr, ng, nb) * uGrainScaleRgb;
    } else {
      let n = fsHash13(vec3f(fc, qFrame)) * 2.0 - 1.0;
      noise = vec3f(n);
    }
    col = max(opticalFilmGrain(col, uGrain, noise), vec3f(0.0));
  }
  return vec4f(col, baseSample.a);
`,
  finishFunctions,
  hash,
  common,
);

export class OpticalFinishEffect extends ScreenEffect {
  declare vignette: number;
  declare grain: number;
  declare grainFps: number;
  declare fovDeg: number;
  declare gateWeaveFps: number;
  rgbGrain: boolean;
  readonly #grainScale = new THREE.Vector3();
  readonly #rgb = uniform(0);
  readonly #weave = uniform(0);

  constructor(config: OpticalFinishConfig = {}) {
    const resolved = resolveOpticalFinishConfig(config);
    super("optical finish", (resolved.gateWeave ?? 0) > 0);
    this.knobs({
      vignette: [resolved.vignette, resolved.vignette, 0, 1],
      grain: [resolved.grain, resolved.grain, 0, 0.25],
      grainFps: [resolved.grainFps, resolved.grainFps, 1, 120],
      fovDeg: [resolved.fovDeg, resolved.fovDeg, 5, 160],
      gateWeaveFps: [resolved.gateWeaveFps, 24, 1, 120],
    });
    this.rgbGrain = resolved.rgbGrain === true;
    this.gateWeave = resolved.gateWeave ?? 0;
    this.grainScaleRgb = resolved.grainScaleRgb ?? [1, 0.88, 1.18];
    this.inputs.uRgbGrain = this.#rgb;
    this.inputs.uGateWeave = this.#weave;
    this.inputs.uGrainScaleRgb = uniform(this.#grainScale);
  }

  override get active(): boolean {
    return super.active && (this.vignette > 0 || this.grain > 0 || this.gateWeave > 0);
  }

  get gateWeave(): number {
    return this.#weave.value;
  }

  set gateWeave(value: number) {
    const next = clampNumber(value, 0, 0.9, this.gateWeave);
    if (next > 0 && !this.neighbours)
      throw new Error(
        "OpticalFinishEffect: construct with gateWeave > 0 to give gate weave its own pass",
      );
    this.#weave.value = next;
  }

  get grainScaleRgb(): [number, number, number] {
    return this.#grainScale.toArray();
  }

  set grainScaleRgb([r, g, b]: readonly [number, number, number]) {
    this.#grainScale.set(
      clampNumber(r, 0, 4, 1),
      clampNumber(g, 0, 4, 0.88),
      clampNumber(b, 0, 4, 1.18),
    );
  }

  syncCameraFov(camera: THREE.Camera): void {
    const lens = camera as THREE.PerspectiveCamera;
    if (lens.isPerspectiveCamera) this.fovDeg = lens.fov;
  }

  override prepare(): void {
    this.#rgb.value = this.rgbGrain ? 1 : 0;
  }

  color(pixel: ScreenPixel): Color {
    return finish(pixel, { ...this.inputs, uTime: pixel.view.time });
  }
}

const vignette = screenShader(
  "vignette",
  `
  if (uEskil > 0.5) {
    let at = (uv - 0.5) * uOffset;
    return vec4f(mix(color.rgb, vec3f(1.0 - uDarkness), dot(at, at)), color.a);
  }
  let d = distance(uv, vec2f(0.5));
  return vec4f(color.rgb * smoothstep(0.8, uOffset * 0.799, d * (uDarkness + uOffset)), color.a);
`,
);

export class VignetteEffect extends ScreenEffect {
  declare offset: number;
  declare darkness: number;

  constructor(options: { offset?: number; darkness?: number; eskil?: boolean } = {}) {
    super("vignette");
    this.knobs({ offset: [options.offset, 0.5, 0, 4], darkness: [options.darkness, 0.5, 0, 4] });
    this.inputs.uEskil = uniform(options.eskil ? 1 : 0);
  }

  color(pixel: ScreenPixel): Color {
    return vignette(pixel, this.inputs);
  }
}

const presetFunctions = wgslLibrary(`
fn thermalRamp(t: f32) -> vec3f {
  let c0 = vec3f(0.04, 0.02, 0.22);
  let c1 = vec3f(0.55, 0.06, 0.48);
  let c2 = vec3f(0.95, 0.36, 0.04);
  let c3 = vec3f(1.0, 0.88, 0.16);
  let c4 = vec3f(1.0, 1.0, 0.98);
  let s = saturate(t) * 4.0;
  if (s < 1.0) { return mix(c0, c1, s); }
  if (s < 2.0) { return mix(c1, c2, s - 1.0); }
  if (s < 3.0) { return mix(c2, c3, s - 2.0); }
  return mix(c3, c4, s - 3.0);
}

fn rgbToYcbcr(c: vec3f) -> vec3f {
  let y = dot(c, vec3f(0.299, 0.587, 0.114));
  let cb = -0.168736 * c.r - 0.331264 * c.g + 0.5 * c.b + 0.5;
  let cr = 0.5 * c.r - 0.418688 * c.g - 0.081312 * c.b + 0.5;
  return vec3f(y, cb, cr);
}

fn ycbcrToRgb(ycc: vec3f) -> vec3f {
  let cb = ycc.y - 0.5;
  let cr = ycc.z - 0.5;
  return saturate(vec3f(
    ycc.x + 1.402 * cr,
    ycc.x - 0.344136 * cb - 0.714136 * cr,
    ycc.x + 1.772 * cb
  ));
}

fn halftoneDot(px: vec2f, angleRad: f32, spacing: f32, ink: f32) -> f32 {
  let ca = cos(angleRad);
  let sa = sin(angleRad);
  let rot = vec2f(ca * px.x - sa * px.y, sa * px.x + ca * px.y) / max(spacing, 1.0);
  let cell = fract(rot) - 0.5;
  let radius = sqrt(saturate(ink)) * 0.54;
  return 1.0 - smoothstep(radius - 0.08, radius + 0.08, length(cell));
}
`);

const MODES: Record<ScreenEffectPresetId, number> = {
  cctv: 0,
  "vhs-crt": 1,
  "night-vision": 2,
  thermal: 3,
  badJpeg: 4,
  halftoneCmyk: 5,
};

const preset = screenShader(
  "screenPreset",
  `
  if (uIntensity <= 0.0) {
    return color;
  }

  let baseLin = saturate(color.rgb);
  var srcLin = baseLin;

  if (uChromatic > 0.0 || uTracking > 0.0) {
    let bandPos = fract(uTime * 0.18);
    let bandDist = abs(uv.y - bandPos);
    let trackMask = (1.0 - smoothstep(0.0, 0.06, bandDist)) * uTracking;
    let jitter = (fsHash12(vec2f(floor(uv.y * 180.0), floor(uTime * 24.0))) - 0.5) * 0.012 * trackMask;
    let sampleUv = vec2f(saturate(uv.x + jitter), uv.y);
    let ca = uChromatic + trackMask * 0.006;
    let r = tap(source, sourceSampler, vec2f(saturate(sampleUv.x - ca), sampleUv.y)).r;
    let g = tap(source, sourceSampler, sampleUv).g;
    let b = tap(source, sourceSampler, vec2f(saturate(sampleUv.x + ca), sampleUv.y)).b;
    srcLin = saturate(vec3f(r, g, b));
  }

  let s = encodeSrgb(srcLin);
  let lum = dot(s, vec3f(0.2126, 0.7152, 0.0722));
  var fx = s;

  if (uMode == 0) {
    let mono = saturate((lum - 0.5) * 1.18 + 0.5);
    fx = mix(vec3f(mono), s, 0.12) * uTint;
  } else if (uMode == 1) {
    fx = s * uTint;
  } else if (uMode == 2) {
    let amp = saturate(pow(max(saturate(lum * 1.85), 0.0), 0.72));
    fx = vec3f(amp) * uTint;
  } else if (uMode == 3) {
    let heat = saturate(pow(max(lum, 0.0), 0.88));
    fx = thermalRamp(heat) * uTint;
  } else if (uMode == 4) {
    let blockPx = vec2f(8.0);
    let blockOrigin = (floor(pixel / blockPx) + 0.5) * blockPx;
    let blockUv = clamp(blockOrigin * texel, vec2f(0.001), vec2f(0.999));
    let local = fract(pixel / blockPx);
    let blockS = encodeSrgb(saturate(tap(source, sourceSampler, blockUv).rgb));
    let yccPx = rgbToYcbcr(s);
    let yccBlk = rgbToYcbcr(blockS);
    let basis = cos(local.x * 3.14159265) * cos(local.y * 3.14159265);
    let dctDetail = floor((yccPx.x - yccBlk.x) * 6.0 + 0.5) / 6.0;
    let qY = saturate(floor(yccBlk.x * 12.0 + 0.5) / 12.0 + dctDetail * (0.65 + 0.35 * basis));
    let qCb = floor(yccBlk.y * 10.0 + 0.5) / 10.0;
    let qCr = floor(yccBlk.z * 10.0 + 0.5) / 10.0;
    let blkCol = ycbcrToRgb(vec3f(qY, qCb, qCr));
    let edgeMask = step(0.875, max(local.x, local.y));
    let ring = (fsHash12(floor(pixel / blockPx) + floor(uTime * 12.0)) - 0.5) * 0.06;
    fx = saturate(blkCol + vec3f(edgeMask * ring)) * uTint;
  } else {
    let k = 1.0 - max(s.r, max(s.g, s.b));
    let invK = 1.0 / max(1.0 - k, 1e-4);
    let cInk = saturate((1.0 - s.r - k) * invK);
    let mInk = saturate((1.0 - s.g - k) * invK);
    let yInk = saturate((1.0 - s.b - k) * invK);
    let spacing = max((1.0 / texel.y) / 140.0, 3.0);
    let cDot = halftoneDot(pixel, 0.2617994, spacing, cInk);
    let mDot = halftoneDot(pixel, 1.3089969, spacing, mInk);
    let yDot = halftoneDot(pixel, 0.0, spacing, yInk);
    let kDot = halftoneDot(pixel, 0.7853982, spacing, k);
    let paper = vec3f(0.97, 0.96, 0.93);
    let rgb = paper * (1.0 - vec3f(cDot * 0.85, mDot * 0.85, yDot * 0.82)) * (1.0 - kDot * 0.92);
    fx = saturate(rgb) * uTint;
  }

  if (uTracking > 0.0) {
    let bandPos = fract(uTime * 0.18);
    let trackBar = (1.0 - smoothstep(0.0, 0.04, abs(uv.y - bandPos))) * uTracking;
    fx += vec3f(trackBar * 0.18);
  }

  let scanPhase = sin(pixel.y * 3.14159265);
  fx *= 1.0 - uScanlines * (0.5 - 0.5 * scanPhase);

  let qTime = floor(uTime * 24.0) * 0.0416667;
  let n = fsHash12(pixel + vec2f(qTime * 97.3, qTime * 53.1)) - 0.5;
  fx += vec3f(n * uGrain);

  let centered = (uv - 0.5) * vec2f(aspect, 1.0);
  let rNorm = length(centered) / max(0.5 * length(vec2f(aspect, 1.0)), 0.0001);
  let vig = select(1.0 - smoothstep(0.35, 1.15, rNorm) * uVignette, 1.0 - smoothstep(0.62, 0.98, rNorm) * uVignette, uMode == 2);
  fx = saturate(fx * vig);

  let outLin = mix(baseLin, decodeSrgb(fx), saturate(uIntensity));
  return vec4f(outLin, color.a);
`,
  presetFunctions,
  hash,
);

export class ScreenPresetEffect extends ScreenEffect {
  declare intensity: number;
  declare scanlines: number;
  declare grain: number;
  declare vignette: number;
  declare chromatic: number;
  declare tracking: number;

  constructor(
    readonly preset: ScreenEffectPresetId,
    options: ScreenEffectOptions = {},
  ) {
    const config = resolveScreenEffectConfig(preset, options);
    super(
      `screen preset ${preset}`,
      config.chromaticAberration > 0 || config.tracking > 0 || preset === "badJpeg",
    );
    this.knobs({
      intensity: [config.intensity, 1, 0, 1],
      scanlines: [config.scanlines, 0, 0, 1],
      grain: [config.grain, 0, 0, 1],
      vignette: [config.vignette, 0, 0, 1],
      chromatic: [config.chromaticAberration, 0, 0, 0.1],
      tracking: [config.tracking, 0, 0, 1],
    });
    this.inputs.uMode = uniform(MODES[preset], "int");
    this.inputs.uTint = uniform(new THREE.Vector3(...config.tint));
  }

  override get active(): boolean {
    return super.active && this.intensity > 0;
  }

  color(pixel: ScreenPixel): Color {
    return preset(pixel, { ...this.inputs, uTime: pixel.view.time });
  }
}

export const createScreenEffect = (
  id: ScreenEffectPresetId,
  options: ScreenEffectOptions = {},
): ScreenPresetEffect => new ScreenPresetEffect(id, options);

const falseColor = screenShader(
  "falseColor",
  `
  let s = encodeSrgb(saturate(color.rgb));
  let ire = dot(s, vec3f(0.2126, 0.7152, 0.0722)) * 100.0;
  var mapped: vec3f;
  if (ire < 2.5) { mapped = vec3f(0.24, 0.06, 0.38); }
  else if (ire < 15.0) { mapped = vec3f(0.11, 0.31, 0.84); }
  else if (ire < 28.0) { mapped = vec3f(0.21, 0.72, 0.83); }
  else if (ire < 42.0) { mapped = vec3f(ire / 100.0); }
  else if (ire < 55.0) { mapped = vec3f(0.19, 0.78, 0.29); }
  else if (ire < 70.0) { mapped = vec3f(0.94, 0.56, 0.72); }
  else if (ire < 82.0) { mapped = vec3f(ire / 100.0); }
  else if (ire < 94.0) { mapped = vec3f(0.96, 0.85, 0.21); }
  else { mapped = vec3f(0.90, 0.13, 0.13); }
  return vec4f(decodeSrgb(mapped), color.a);
`,
);

export class FalseColorEffect extends ScreenEffect {
  constructor() {
    super("false colour");
    this.enabled = false;
  }

  color(pixel: ScreenPixel): Color {
    return falseColor(pixel, this.inputs);
  }
}

export const antialias = wgslLibrary(
  `
fn selectiveAlphaFxaa(t: texture_2d<f32>, s: sampler, uv: vec2f, texel: vec2f, alphaThreshold: f32) -> vec4f {
  let middle = tap(t, s, uv);
  let a = tap(t, s, uv + vec2f(-1.0, -1.0) * texel);
  let b = tap(t, s, uv + vec2f(1.0, -1.0) * texel);
  let c = tap(t, s, uv + vec2f(-1.0, 1.0) * texel);
  let d = tap(t, s, uv + vec2f(1.0, 1.0) * texel);
  if (max(max(middle.a, a.a), max(max(b.a, c.a), d.a)) < alphaThreshold) {
    return vec4f(middle.rgb, 1.0);
  }
  let weights = vec3f(0.299, 0.587, 0.114);
  let around = vec4f(dot(a.rgb, weights), dot(b.rgb, weights), dot(c.rgb, weights), dot(d.rgb, weights));
  let at = dot(middle.rgb, weights);
  let low = min(at, min(min(around.x, around.y), min(around.z, around.w)));
  let high = max(at, max(max(around.x, around.y), max(around.z, around.w)));
  var along = vec2f(-((around.x + around.y) - (around.z + around.w)), (around.x + around.z) - (around.y + around.w));
  let reduce = max(dot(around, vec4f(1.0)) * 0.03125, 1.0 / 128.0);
  along = clamp(along / (min(abs(along.x), abs(along.y)) + reduce), vec2f(-8.0), vec2f(8.0)) * texel;
  let near = 0.5 * (tap(t, s, uv - along / 6.0).rgb + tap(t, s, uv + along / 6.0).rgb);
  let wide = near * 0.5 + 0.25 * (tap(t, s, uv - along * 0.5).rgb + tap(t, s, uv + along * 0.5).rgb);
  let result = dot(wide, weights);
  return vec4f(select(wide, near, result < low || result > high), 1.0);
}
`,
  screen,
);
