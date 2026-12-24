import { texture, uniform } from "three/tsl";
import * as THREE from "three/webgpu";

import {
  type ContactShadowConfig,
  DEFAULT_CONTACT_SHADOW,
  DEFAULT_NAN_SCRUB_MAX_RADIANCE,
  DEFAULT_SKIN_SSS,
  DEFAULT_VOLUMETRIC_FOG,
  type SkinSSSConfig,
  type VolumetricFogConfig,
} from "./post-meta";
import {
  clampNumber,
  type Color,
  emptyTexture,
  type Inputs,
  type Knob,
  screen,
  ScreenEffect,
  type ScreenFrame,
  ScreenPass,
  type ScreenPixel,
  screenShader,
  type ScreenStep,
  type ScreenView,
  withKnobs,
} from "./screen-effect";
import { common, hash } from "./shader-functions";
import { wgslLibrary } from "./wgsl-library";

export type SunDirection = THREE.Vector3 | readonly [number, number, number] | THREE.Light;
type Triple = THREE.Vector3Tuple | readonly [number, number, number];

const from = new THREE.Vector3();
const to = new THREE.Vector3();

function sunVector(sun: SunDirection): THREE.Vector3 | null {
  if ((sun as THREE.Light).isLight) {
    const light = sun as THREE.DirectionalLight;
    light.updateWorldMatrix(true, false);
    from.setFromMatrixPosition(light.matrixWorld);
    if (light.target) {
      light.target.updateWorldMatrix(true, false);
      from.sub(to.setFromMatrixPosition(light.target.matrixWorld));
    }
  } else if (Array.isArray(sun)) from.set(...(sun as [number, number, number]));
  else from.copy(sun as THREE.Vector3);
  const length = from.length();
  return length > 1e-4 && Number.isFinite(length) ? from.divideScalar(length) : null;
}

const scrub = screenShader(
  "nanScrub",
  `
  let bad = (bitcast<vec4u>(color) & vec4u(0x7f800000u)) == vec4u(0x7f800000u);
  let good = clamp(color, vec4f(0.0), vec4f(vec3f(uMaxRadiance), 1.0));
  return select(good, vec4f(0.0, 0.0, 0.0, 1.0), bad);
`,
);

export class NanScrubEffect extends ScreenEffect {
  declare maxRadiance: number;

  constructor(options: { maxRadiance?: number } = {}) {
    super("NaN scrub");
    this.knobs({ maxRadiance: [options.maxRadiance, DEFAULT_NAN_SCRUB_MAX_RADIANCE, 1, 65504] });
  }

  color(pixel: ScreenPixel): Color {
    return scrub(pixel, this.inputs);
  }
}

const contact = screenShader(
  "contactShadow",
  `
  let rawDepth = depthAt(uDepth, uv);
  let origin = viewPosition(uv, rawDepth, uInverseProjection);
  let rawN = cross(dpdx(origin), dpdy(origin));
  let nLen = length(rawN);
  if (rawDepth >= 0.9999 || rawDepth <= 0.0001) {
    return color;
  }

  if (nLen < 1e-8) {
    return color;
  }
  var viewN = rawN / nLen;
  if (dot(viewN, -origin) < 0.0) { viewN = -viewN; }
  let nDotL = dot(viewN, uSun);
  let facingAtten = smoothstep(0.05, 0.25, nDotL);
  if (facingAtten <= 0.001) {
    return color;
  }
  let viewDist = max(abs(origin.z), 0.1);
  let rayOrigin = origin + viewN * (0.002 * viewDist);
  let scaledBias = uBias * max(1.0, viewDist * 0.15);
  let scaledThickness = uThickness * max(1.0, viewDist * 0.1);

  let steps = clamp(uSteps, 4.0, 16.0);
  let stepLen = uMaxDistance / steps;
  let qFrame = fsMod(floor(uTime * 24.0), 65536.0);
  let jitter = fsHash13(vec3f(floor(pixel), qFrame));
  var occl = 0.0;

  for (var i: i32 = 0; i < 16; i++) {
    if (f32(i) >= steps) { break; }
    let dist = (f32(i) + 0.35 + jitter * 0.65) * stepLen;
    let rayPos = rayOrigin + uSun * dist;
    let clip = uProjection * vec4f(rayPos, 1.0);
    if (abs(clip.w) < 1e-6) { break; }
    let ndc = clip.xyz / clip.w;
    let sUv = ndc.xy * 0.5 + 0.5;
    if (sUv.x <= 0.001 || sUv.x >= 0.999 || sUv.y <= 0.001 || sUv.y >= 0.999) { break; }

    let sampleDepth = depthAt(uDepth, sUv);
    if (sampleDepth >= 0.9999 || sampleDepth <= 0.0001) { continue; }
    let sceneZ = -viewDistance(sampleDepth, uNear, uFar, uOrthographic);
    let diff = sceneZ - rayPos.z;
    if (diff > scaledBias && diff < scaledThickness) {
      let edgeDist = min(min(sUv.x, 1.0 - sUv.x), min(sUv.y, 1.0 - sUv.y));
      let edgeAtten = smoothstep(0.0, max(uEdgeFade, 0.001), edgeDist);
      let distAtten = 1.0 - (dist / max(uMaxDistance, 0.001));
      let thickAtten = 1.0 - smoothstep(scaledThickness * 0.55, scaledThickness, diff);
      occl = max(occl, edgeAtten * distAtten * thickAtten);
    }
  }

  var shadow = 1.0 - clamp(occl * uIntensity * facingAtten, 0.0, 0.92);
  shadow = mix(shadow, 1.0, tap(uMask, uMaskSampler, uv).a);
  return vec4f(max(color.rgb, vec3f(0.0)) * shadow, color.a);
`,
  hash,
  common,
);

export interface ContactShadowOptions extends Partial<ContactShadowConfig> {}

export class ContactShadowEffect extends ScreenEffect {
  declare intensity: number;
  declare maxDistance: number;
  declare thickness: number;
  declare steps: number;
  declare bias: number;
  declare edgeFade: number;
  #sun: THREE.Vector3 | null = null;
  readonly #sunInView = uniform(new THREE.Vector3(0, 1, 0));

  constructor(
    readonly mask: THREE.TextureNode,
    options: ContactShadowOptions = {},
  ) {
    super("contact shadow");
    const base = DEFAULT_CONTACT_SHADOW;
    this.knobs({
      intensity: [options.intensity, base.intensity, 0, 1],
      maxDistance: [options.maxDistance, base.maxDistance, 0.05, 4],
      thickness: [options.thickness, base.thickness, 0.005, 1],
      steps: [options.steps, base.steps, 4, 16, "whole"],
      bias: [options.bias, base.bias, 0.0005, 0.2],
      edgeFade: [options.edgeFade, base.edgeFade, 0.01, 0.5],
    });
    this.setSunDirection(options.sunDir ?? null);
  }

  override get active(): boolean {
    return super.active && this.intensity > 0 && this.#sun !== null;
  }

  get sunDirection(): THREE.Vector3 | null {
    return this.#sun;
  }

  setSunDirection(sun: SunDirection | null): void {
    this.#sun = (sun && sunVector(sun)?.clone()) ?? null;
  }

  override prepare({ camera }: ScreenFrame): void {
    if (this.#sun)
      this.#sunInView.value.copy(this.#sun).transformDirection(camera.matrixWorldInverse);
  }

  color(pixel: ScreenPixel): Color {
    const { depth, projection, inverseProjection, near, far, orthographic, time } = pixel.view;
    return contact(pixel, {
      ...this.inputs,
      uSun: this.#sunInView,
      uMask: this.mask,
      uDepth: depth,
      uProjection: projection,
      uInverseProjection: inverseProjection,
      uNear: near,
      uFar: far,
      uOrthographic: orthographic,
      uTime: time,
    });
  }
}

const skinFunctions = wgslLibrary(`

fn autoSkinMask(c: vec3f) -> f32 {
  let mx = max(c.r, max(c.g, c.b));
  let mn = min(c.r, min(c.g, c.b));
  let warmth = smoothstep(0.02, 0.18, c.r - c.b) * smoothstep(-0.02, 0.14, c.r - c.g);
  let chroma = smoothstep(0.03, 0.12, mx - mn);
  let lit = smoothstep(0.01, 0.08, mx);
  return warmth * chroma * lit;
}
`);

const skin = screenShader(
  "skinScatter",
  `
  let center = color;
  let rawDepth = depthAt(uDepth, uv);
  if (rawDepth >= 0.9999 || rawDepth <= 0.0001) {
    return center;
  }

  var mask = autoSkinMask(center.rgb);
  if (uHasMask > 0.5) {
    mask = tap(uMask, uMaskSampler, uv).r;
  }
  if (mask <= 0.001) {
    return center;
  }

  let centerZ = viewDistance(rawDepth, uNear, uFar, uOrthographic);
  let stepScale = (uWidth * uFovScale) / max(centerZ, 0.15);

  
  

  var weights = array<vec3f, 7>(
    vec3f(0.048, 0.015, 0.008),
    vec3f(0.115, 0.064, 0.036),
    vec3f(0.214, 0.218, 0.172),
    vec3f(0.246, 0.406, 0.568),
    vec3f(0.214, 0.218, 0.172),
    vec3f(0.115, 0.064, 0.036),
    vec3f(0.048, 0.015, 0.008)
  );
  var accum = vec3f(0.0);
  var weightSum = vec3f(0.0);
  for (var i: i32 = 0; i < 7; i++) {
    let sUv = clamp(uv + uDirection * f32(i - 3) * stepScale, vec2f(0.001), vec2f(0.999));
    let sCol = max(tap(source, sourceSampler, sUv).rgb, vec3f(0.0));
    let sDepth = depthAt(uDepth, sUv);
    let sZ = viewDistance(sDepth, uNear, uFar, uOrthographic);
    let dz = abs(centerZ - sZ);
    let reject = exp(-dz / max(uDepthFalloff, 0.001));
    let w = weights[i] * reject;
    accum += sCol * w;
    weightSum += w;
  }

  let scattered = accum / max(weightSum, vec3f(1e-4));
  let outCol = mix(center.rgb, scattered, saturate(uStrength * mask));
  return vec4f(outCol, center.a);
`,
  skinFunctions,
);

export interface SkinSSSPassOptions extends Partial<SkinSSSConfig> {
  maskTexture?: THREE.Texture | null;
}

export class SkinSSSPass implements ScreenStep {
  readonly name = "skin scatter";
  enabled = true;
  declare strength: number;
  declare width: number;
  declare depthFalloff: number;
  readonly fovDeg: number | null;
  readonly #inputs: Inputs = {};
  readonly #mask = texture(emptyTexture()) as THREE.TextureNode;
  readonly #hasMask = uniform(0);
  readonly #direction = uniform(new THREE.Vector2());
  readonly #fovScale = uniform(1);
  readonly #pass: ScreenPass;

  constructor(view: ScreenView, options: SkinSSSPassOptions = {}) {
    const base = DEFAULT_SKIN_SSS;
    withKnobs(this, this.#inputs, {
      strength: [options.strength, base.strength, 0, 1],
      width: [options.width, base.width, 0.001, 0.2],
      depthFalloff: [options.depthFalloff, base.depthFalloff, 0.005, 2],
    });
    this.fovDeg = Number.isFinite(options.fovDeg)
      ? clampNumber(options.fovDeg, 5, 160, base.fovDeg)
      : null;
    this.setMaskTexture(options.maskTexture ?? null);
    this.#pass = new ScreenPass(this.name, view, (pixel) =>
      skin(pixel, {
        ...this.#inputs,
        uMask: this.#mask,
        uHasMask: this.#hasMask,
        uDirection: this.#direction,
        uFovScale: this.#fovScale,
        uDepth: view.depth,
        uNear: view.near,
        uFar: view.far,
        uOrthographic: view.orthographic,
      }),
    );
  }

  get active(): boolean {
    return this.enabled && this.strength > 0;
  }

  setMaskTexture(mask: THREE.Texture | null): void {
    this.#mask.value = mask ?? emptyTexture();
    this.#hasMask.value = mask ? 1 : 0;
  }

  fovFor(camera: THREE.Camera): number {
    const lens = camera as THREE.PerspectiveCamera;
    const own = lens.isPerspectiveCamera ? lens.fov : undefined;
    return this.fovDeg ?? clampNumber(own, 5, 160, DEFAULT_SKIN_SSS.fovDeg);
  }

  draw(frame: ScreenFrame, source: THREE.Texture, target: THREE.RenderTarget): void {
    const across = frame.take(target.width, target.height);
    this.#fovScale.value = 1 / Math.tan((this.fovFor(frame.camera) * Math.PI) / 360);
    this.#direction.value.set(target.height / target.width, 0);
    this.#pass.draw(frame.renderer, source, across);
    this.#direction.value.set(0, 1);
    this.#pass.draw(frame.renderer, across.texture, target);
  }

  dispose(): void {
    this.setMaskTexture(null);
    this.#pass.dispose();
  }
}

export const MAX_FOG_ROOMS = 8;

const fogFunctions = wgslLibrary(
  `
struct FogRooms {
  count: i32,
  low: array<vec4f, 8>,
  high: array<vec4f, 8>,
}

struct FogBlind {
  enabled: f32,
  bounded: f32,
  low: vec3f,
  high: vec3f,
  sun: vec3f,
  origin: vec3f,
  normal: vec3f,
  size: vec2f,
  pitch: f32,
  halfHeight: f32,
  slats: f32,
  mullionX: f32,
  mullionHalf: f32,
}

fn vfNoise3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let n000 = fsHash13(i + vec3f(0.0, 0.0, 0.0));
  let n100 = fsHash13(i + vec3f(1.0, 0.0, 0.0));
  let n010 = fsHash13(i + vec3f(0.0, 1.0, 0.0));
  let n110 = fsHash13(i + vec3f(1.0, 1.0, 0.0));
  let n001 = fsHash13(i + vec3f(0.0, 0.0, 1.0));
  let n101 = fsHash13(i + vec3f(1.0, 0.0, 1.0));
  let n011 = fsHash13(i + vec3f(0.0, 1.0, 1.0));
  let n111 = fsHash13(i + vec3f(1.0, 1.0, 1.0));
  let nx00 = mix(n000, n100, u.x);
  let nx10 = mix(n010, n110, u.x);
  let nx01 = mix(n001, n101, u.x);
  let nx11 = mix(n011, n111, u.x);
  return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
}

fn hgPhase(cosTheta: f32, g: f32) -> f32 {
  let g2 = g * g;
  let denom = max(1.0 + g2 - 2.0 * g * cosTheta, 0.001);
  return (1.0 - g2) / (4.0 * 3.14159265 * pow(max(denom, 0.001), 1.5));
}

fn openingIntegral(y: f32, spacing: f32, halfProj: f32) -> f32 {
  let safeSpacing = max(spacing, 1e-4);
  let q = y / safeSpacing;
  let f = fract(q);
  let clearHalf = max(0.0, 0.5 - halfProj / safeSpacing);
  return safeSpacing * (floor(q) * 2.0 * clearHalf + min(f, clearHalf) + max(0.0, f - (1.0 - clearHalf)));
}

fn airSpan(p: vec3f, invRay: vec3f, limit: f32, low: vec3f, high: vec3f) -> vec2f {
  let a = (low - p) * invRay;
  let b = (high - p) * invRay;
  let n = min(a, b);
  let f = max(a, b);
  return vec2f(max(0.0, max(n.x, max(n.y, n.z))), min(limit, min(f.x, min(f.y, f.z))));
}

fn roomDensityAt(p: vec3f, roomsIn: FogRooms) -> f32 {
  var rooms = roomsIn;
  if (rooms.count <= 0) { return 1.0; }
  var scale = 0.0;
  for (var r = 0; r < rooms.count; r++) {
    if (all(p >= rooms.low[r].xyz) && all(p <= rooms.high[r].xyz)) {
      scale = max(scale, rooms.low[r].w);
    }
  }
  return scale;
}

fn solarVisibility(p: vec3f, solar: texture_2d<f32>, solarSampler: sampler, toSun: mat4x4f, bias: f32) -> f32 {
  let s = toSun * vec4f(p, 1.0);
  if (s.w <= 1e-5) { return 1.0; }
  let q = vec3f(s.xy / s.w * 0.5 + 0.5, s.z / s.w);
  let edge = min(q, 1.0 - q);
  let coverage = smoothstep(0.006, 0.12, min(edge.x, min(edge.y, edge.z)));
  let penumbra = vec2f(0.0028, 0.0017);
  let depth = q.z - bias;
  let a = smoothstep(depth - 0.0018, depth + 0.0018, tap(solar, solarSampler, saturate(q.xy + penumbra)).r);
  let b = smoothstep(depth - 0.0018, depth + 0.0018, tap(solar, solarSampler, saturate(q.xy - penumbra)).r);
  let c = smoothstep(depth - 0.0018, depth + 0.0018, tap(solar, solarSampler, saturate(q.xy + penumbra.yx * vec2f(-1.0, 1.0))).r);
  let d = smoothstep(depth - 0.0018, depth + 0.0018, tap(solar, solarSampler, saturate(q.xy + penumbra.yx * vec2f(1.0, -1.0))).r);
  return mix(1.0, (a + b + c + d) * 0.25, coverage);
}

fn venetianBlindGobo(blind: FogBlind, p: vec3f, rayDir: vec3f, dt: f32) -> f32 {
  if (blind.enabled < 0.5) { return 1.0; }
  if (blind.bounded > 0.5) {
    if (any(p < blind.low) || any(p > blind.high)) { return 0.0; }
  }
  let winN = normalize(blind.normal);
  let sunPerp = dot(blind.sun, winN);
  let safeSunPerp = select(min(sunPerp, -1e-4), max(sunPerp, 1e-4), sunPerp >= 0.0);
  let rayT = dot(blind.origin - p, winN) / safeSunPerp;
  if (rayT < 0.0) { return 0.0; }
  let pane = p + blind.sun * rayT;
  let winUp = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(winN.y) > 0.99);
  let winRight = normalize(cross(winUp, winN));
  let paneRel = pane - blind.origin;
  let paneU = dot(paneRel, winRight);
  let y = blind.size.y * 0.5 - paneRel.y;
  var windowMask = step(-blind.size.x * 0.5, paneU)
    * step(paneU, blind.size.x * 0.5)
    * step(0.0, y)
    * step(y, blind.size.y);
  if (blind.mullionHalf > 0.0) {
    windowMask *= smoothstep(blind.mullionHalf * 0.5, blind.mullionHalf, abs(paneU - blind.mullionX));
  }
  let dirPerp = dot(rayDir, winN);
  let footprint = max(0.003, 0.5 * dt * abs(rayDir.y - dirPerp * blind.sun.y / safeSunPerp));
  let coverage = (openingIntegral(y + footprint, blind.pitch, blind.halfHeight)
                  - openingIntegral(y - footprint, blind.pitch, blind.halfHeight)) / (2.0 * footprint);
  let stackHeight = blind.slats * blind.pitch;
  let opened = mix(1.0, saturate(coverage), 1.0 - smoothstep(stackHeight - footprint, stackHeight + footprint, y));
  return windowMask * opened;
}
`,
  hash,
  screen,
);

const march = screenShader(
  "fogMarch",
  `

  let ending = viewPosition(uv, min(depthAt(uDepth, uv), 0.99999), uInverseProjection);
  let worldEnd = (uCameraWorld * vec4f(ending, 1.0)).xyz;
  var rayStart = uCameraPosition;
  if (uOrthographic > 0.5) {
    rayStart = (uCameraWorld * vec4f(viewPosition(uv, 0.0, uInverseProjection), 1.0)).xyz;
  }
  let rooms = FogRooms(
    uRoomCount,
    array<vec4f, 8>(uRoomsLowA[0], uRoomsLowA[1], uRoomsLowA[2], uRoomsLowA[3], uRoomsLowB[0], uRoomsLowB[1], uRoomsLowB[2], uRoomsLowB[3]),
    array<vec4f, 8>(uRoomsHighA[0], uRoomsHighA[1], uRoomsHighA[2], uRoomsHighA[3], uRoomsHighB[0], uRoomsHighB[1], uRoomsHighB[2], uRoomsHighB[3])
  );
  let blind = FogBlind(
    uBlindEnabled, uBoundsEnabled, uBoundsLow, uBoundsHigh, uSunDirection, uWindowOrigin, uWindowNormal, uWindowSize,
    uBlindPitch, uBlindHalfHeight, uSlatCount, uMullionX, uMullionHalfWidth
  );
  let rayVec = worldEnd - rayStart;
  let rayDist = min(length(rayVec), uMaxDistance);
  let rayDir = rayVec / max(length(rayVec), 1e-5);

  let steps = clamp(uSteps, 6.0, 48.0);
  var marchStart = 0.0;
  var marchEnd = rayDist;
  if (uRoomCount > 0) {
    var roomsAt = rooms;
    let invRay = mix(vec3f(-1.0), vec3f(1.0), step(vec3f(0.0), rayDir)) / max(abs(rayDir), vec3f(1e-6));
    var totalAir = 0.0;
    var minNear = rayDist;
    var maxFar = 0.0;
    for (var r = 0; r < uRoomCount; r++) {
      let crossed = airSpan(rayStart, invRay, rayDist, roomsAt.low[r].xyz, roomsAt.high[r].xyz);
      let span = max(0.0, crossed.y - crossed.x);
      if (span > 0.0) {
        totalAir += span;
        minNear = min(minNear, crossed.x);
        maxFar = max(maxFar, crossed.y);
      }
    }
    if (totalAir <= 1e-5) {
      return vec4f(0.0, 0.0, 0.0, 1.0);
    }
    marchStart = minNear;
    marchEnd = maxFar;
  }
  let dt = max(0.0, marchEnd - marchStart) / steps;
  let jitter = fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
  let phase = hgPhase(dot(rayDir, uSunDirection), clamp(uAnisotropy, -0.9, 0.92));

  var scatter = vec3f(0.0);
  var transmittance = 1.0;

  for (var i: i32 = 0; i < 48; i++) {
    if (f32(i) >= steps) { break; }
    let dist = marchStart + (f32(i) + jitter) * dt;
    let pos = rayStart + rayDir * dist;
    let roomScale = roomDensityAt(pos, rooms);
    if (roomScale <= 0.0) { continue; }
    let h = max(pos.y - uBaseHeight, 0.0);
    let heightDensity = exp(-h * uHeightFalloff);
    var n = 1.0;
    if (uNoiseStrength > 0.0) {
      n = mix(1.0, 0.55 + 0.9 * vfNoise3(pos * uNoiseScale + vec3f(uTime * 0.08, 0.0, 0.0)), uNoiseStrength);
    }
    let localDensity = uDensity * heightDensity * n * roomScale;
    let stepTrans = exp(-localDensity * dt);
    var sunVis = venetianBlindGobo(blind, pos, rayDir, dt);
    if (uHasSolarDepth > 0.5) {
      sunVis *= solarVisibility(pos, uSolar, uSolarSampler, uSolarMatrix, uSolarShadowBias);
    }
    let lightTerm = uFogColor * 0.65 + uSunColor * (phase * 1.8 * sunVis);
    scatter += transmittance * lightTerm * (1.0 - stepTrans) * uScatteringAlbedo;
    transmittance *= stepTrans;
    if (transmittance < 0.01) { break; }
  }

  if (uSpotEnabled > 0.5 && uSpotRadius > 0.0 && uSpotIntensity > 0.0) {
    let spStart = rayStart - uSpotPosition;
    let nearest = -dot(spStart, rayDir);
    let offsetSq = dot(spStart, spStart) - nearest * nearest;
    let r2 = uSpotRadius * uSpotRadius;
    if (offsetSq < r2) {
      let chord = sqrt(max(0.0, r2 - offsetSq));
      let cStart = max(0.0, nearest - chord);
      let cEnd = min(rayDist, nearest + chord);
      if (cEnd > cStart) {
        let cDt = (cEnd - cStart) / 16.0;
        let spDir = normalize(uSpotDirection);
        for (var j: i32 = 0; j < 16; j++) {
          let dAlong = cStart + (f32(j) + jitter) * cDt;
          let sp = rayStart + rayDir * dAlong;
          let toP = sp - uSpotPosition;
          let distToSpot = length(toP);
          let lDir = toP / max(distToSpot, 1e-4);
          let cone = smoothstep(uSpotCosCutoff, min(1.0, uSpotCosCutoff + 0.12), dot(lDir, spDir));
          let radialFade = 1.0 - smoothstep(uSpotRadius * 0.65, uSpotRadius, distToSpot);
          let falloff = cone * radialFade / (1.0 + 0.08 * distToSpot * distToSpot);
          let hSpot = max(sp.y - uBaseHeight, 0.0);
          let dSpot = uDensity * exp(-hSpot * uHeightFalloff) * roomDensityAt(sp, rooms);
          let spotPhase = hgPhase(dot(rayDir, -lDir), clamp(uAnisotropy, -0.9, 0.92));
          scatter += uSpotColor * (uSpotIntensity * falloff * spotPhase * dSpot * cDt * uScatteringAlbedo * exp(-dSpot * dAlong * 0.25));
        }
      }
    }
  }

  return vec4f(scatter * uIntensity, mix(1.0, transmittance, saturate(uIntensity)));
`,
  fogFunctions,
);

const fogComposite = screenShader(
  "fogComposite",
  `
  let fogTexel = 1.0 / vec2f(textureDimensions(uFog));
  var offs = array<vec2f, 5>(
    vec2f(0.0),
    vec2f(fogTexel.x, 0.0),
    vec2f(-fogTexel.x, 0.0),
    vec2f(0.0, fogTexel.y),
    vec2f(0.0, -fogTexel.y)
  );
  let centerD = depthAt(uDepth, uv);
  var acc = vec4f(0.0);
  var wSum = 0.0;

  

  for (var i: i32 = 0; i < 5; i++) {
    let sUv = clamp(uv + offs[i], vec2f(0.001), vec2f(0.999));
    let sD = depthAt(uDepth, sUv);
    let w = exp(-abs(centerD - sD) * 180.0) * (select(1.0, 2.0, i == 0));
    acc += tap(uFog, uFogSampler, sUv) * w;
    wSum += w;
  }

  let fog = acc / max(wSum, 1e-4);
  let outRgb = max(color.rgb, vec3f(0.0)) * fog.a + max(fog.rgb, vec3f(0.0));
  return vec4f(outRgb, color.a);
`,
);

export interface VolumetricFogVenetianBlindsOptions {
  enabled?: boolean;
  windowOrigin: Triple;
  windowNormal: Triple;
  windowSize: readonly [number, number];
  pitch: number;
  slatDepth?: number;
  slatThickness?: number;
  tiltRad?: number;
  halfProjY?: number;
  slatCount?: number;
  mullionX?: number;
  mullionHalfWidth?: number;
  roomBounds?: { min: Triple; max: Triple };
}

export interface VolumetricFogSpotlightOptions {
  enabled?: boolean;
  position: Triple;
  direction: Triple;
  color?: Triple;
  radius?: number;
  angleRad?: number;
  intensity?: number;
}

export interface VolumetricFogRoomBounds {
  min: Triple;
  max: Triple;
  densityScale?: number;
}

export interface VolumetricFogPassOptions extends Partial<VolumetricFogConfig> {
  scatteringAlbedo?: number;
  solarDepthTexture?: THREE.Texture | null;
  solarMatrix?: THREE.Matrix4 | null;
  solarShadowBias?: number;
  venetianBlinds?: VolumetricFogVenetianBlindsOptions | null;
  spotlight?: VolumetricFogSpotlightOptions | null;
  roomBounds?: { min: Triple; max: Triple } | null;
  rooms?: ReadonlyArray<VolumetricFogRoomBounds> | null;
}

export function computeBlindProjectedHalfY(
  slatDepth: number,
  slatThickness: number,
  tiltRad: number,
  sunDir: Triple | THREE.Vector3,
  winNormal: Triple | THREE.Vector3,
): number {
  const unit = ([x, y, z]: Triple | THREE.Vector3) => {
    const length = Math.hypot(x, y, z) || 1;
    return [x / length, y / length, z / length] as const;
  };
  const sun = unit(sunDir);
  const normal = unit(winNormal);
  const facing = sun[0] * normal[0] + sun[1] * normal[1] + sun[2] * normal[2];
  const slope = sun[1] / ((facing >= 0 ? 1 : -1) * Math.max(Math.abs(facing), 1e-3));
  return (
    0.5 *
    (Math.max(0, slatDepth) * Math.abs(Math.sin(tiltRad) + slope * Math.cos(tiltRad)) +
      Math.max(0, slatThickness) * Math.abs(Math.cos(tiltRad) - slope * Math.sin(tiltRad)))
  );
}

const triple = (value: Triple) => new THREE.Vector3(...(value as THREE.Vector3Tuple));
const direction = (into: THREE.Vector3, value: Triple, fallback: Triple) => {
  into.set(...(value as THREE.Vector3Tuple));
  if (into.lengthSq() > 1e-8) into.normalize();
  else into.set(...(fallback as THREE.Vector3Tuple));
};
const corners = (min: Triple, max: Triple, low: number, high: number) => {
  const a = min.map((v) => (Number.isFinite(v) ? v : low)) as THREE.Vector3Tuple;
  const b = max.map((v) => (Number.isFinite(v) ? v : high)) as THREE.Vector3Tuple;
  return [triple(a).min(triple(b)), triple(a).max(triple(b))] as const;
};

export class VolumetricFogPass implements ScreenStep {
  readonly name = "volumetric fog";
  enabled = true;
  declare intensity: number;
  declare density: number;
  declare scatteringAlbedo: number;
  declare heightFalloff: number;
  declare baseHeight: number;
  declare anisotropy: number;
  declare steps: number;
  declare maxDistance: number;
  declare noiseStrength: number;
  declare noiseScale: number;
  declare solarShadowBias: number;
  readonly #inputs: Inputs = {};
  readonly #solar = texture(emptyTexture()) as THREE.TextureNode;
  readonly #fog = texture(emptyTexture()) as THREE.TextureNode;
  readonly #march: ScreenPass;
  readonly #composite: ScreenPass;
  readonly settings = {
    hasSolarDepth: uniform(0),
    solarMatrix: uniform(new THREE.Matrix4()),
    sunDirection: uniform(new THREE.Vector3(0.4, 0.75, 0.52).normalize()),
    sunColor: uniform(new THREE.Vector3()),
    fogColor: uniform(new THREE.Vector3()),
    blindEnabled: uniform(0),
    windowOrigin: uniform(new THREE.Vector3()),
    windowNormal: uniform(new THREE.Vector3(1, 0, 0)),
    windowSize: uniform(new THREE.Vector2(2, 2)),
    blindPitch: uniform(0.05),
    blindHalfHeight: uniform(0.015),
    slatCount: uniform(20),
    mullionX: uniform(0),
    mullionHalfWidth: uniform(0),
    boundsEnabled: uniform(0),
    boundsLow: uniform(new THREE.Vector3(-10, -10, -10)),
    boundsHigh: uniform(new THREE.Vector3(10, 10, 10)),
    roomCount: uniform(0, "int"),
    roomsLowA: uniform(new THREE.Matrix4()),
    roomsLowB: uniform(new THREE.Matrix4()),
    roomsHighA: uniform(new THREE.Matrix4()),
    roomsHighB: uniform(new THREE.Matrix4()),
    spotEnabled: uniform(0),
    spotPosition: uniform(new THREE.Vector3()),
    spotDirection: uniform(new THREE.Vector3(0, -1, 0)),
    spotColor: uniform(new THREE.Vector3(1, 0.9, 0.75)),
    spotRadius: uniform(18),
    spotCosCutoff: uniform(Math.cos(Math.PI / 4)),
    spotIntensity: uniform(0),
  };
  #slats: { depth: number; thickness: number; tilt: number } | null = null;

  constructor(view: ScreenView, options: VolumetricFogPassOptions = {}) {
    const base = DEFAULT_VOLUMETRIC_FOG;
    const knobs: Record<string, Knob> = {
      intensity: [options.intensity, base.intensity, 0, 2],
      density: [options.density, base.density, 0, 2],
      scatteringAlbedo: [options.scatteringAlbedo, 1, 0, 2],
      heightFalloff: [options.heightFalloff, base.heightFalloff, 0.001, 4],
      baseHeight: [options.baseHeight, base.baseHeight, -500, 500],
      anisotropy: [options.anisotropy, base.anisotropy, -0.9, 0.92],
      steps: [options.steps, base.steps, 6, 48, "whole"],
      maxDistance: [options.maxDistance, base.maxDistance, 2, 1000],
      noiseStrength: [options.noiseStrength, base.noiseStrength, 0, 1],
      noiseScale: [options.noiseScale, base.noiseScale, 0.005, 4],
      solarShadowBias: [options.solarShadowBias, 0.0017, 0, 0.05],
    };
    withKnobs(this, this.#inputs, knobs);
    const { settings } = this;
    settings.sunColor.value.set(...((options.sunColor ?? base.sunColor) as THREE.Vector3Tuple));
    settings.fogColor.value.set(...((options.fogColor ?? base.fogColor) as THREE.Vector3Tuple));
    if (options.sunDir) this.setSunDirection(options.sunDir);
    this.setShadowMap(options.solarDepthTexture ?? null, options.solarMatrix ?? undefined);
    if (options.venetianBlinds) this.setVenetianBlinds(options.venetianBlinds);
    if (options.roomBounds) this.setRoomBounds(options.roomBounds);
    if (options.rooms) this.setRooms(options.rooms);
    if (options.spotlight) this.setSpotlight(options.spotlight);

    const named = Object.fromEntries(
      Object.entries(settings).map(([name, node]) => [
        `u${name[0]!.toUpperCase()}${name.slice(1)}`,
        node as unknown as THREE.Node,
      ]),
    );
    this.#march = new ScreenPass("fog march", view, (pixel) =>
      march(pixel, {
        ...this.#inputs,
        ...named,
        uSolar: this.#solar,
        uDepth: view.depth,
        uInverseProjection: view.inverseProjection,
        uCameraWorld: view.cameraWorld,
        uCameraPosition: view.cameraPosition,
        uOrthographic: view.orthographic,
        uTime: view.time,
      }),
    );
    this.#composite = new ScreenPass("fog composite", view, (pixel) =>
      fogComposite(pixel, { uFog: this.#fog, uDepth: view.depth }),
    );
  }

  get active(): boolean {
    return this.enabled && this.intensity > 0 && this.density > 0;
  }

  setShadowMap(depth: THREE.Texture | null, matrix?: THREE.Matrix4, bias?: number): void {
    this.#solar.value = depth ?? emptyTexture();
    this.settings.hasSolarDepth.value = depth ? 1 : 0;
    if (matrix) this.settings.solarMatrix.value.copy(matrix);
    if (bias !== undefined) this.solarShadowBias = bias;
  }

  setRoomBounds(bounds: { min: Triple; max: Triple } | null): void {
    const { boundsEnabled, boundsLow, boundsHigh } = this.settings;
    boundsEnabled.value = bounds ? 1 : 0;
    if (!bounds) return;
    const [low, high] = corners(bounds.min, bounds.max, -10, 10);
    boundsLow.value.copy(low);
    boundsHigh.value.copy(high);
  }

  setRooms(rooms: ReadonlyArray<VolumetricFogRoomBounds> | null): void {
    const { roomCount, roomsLowA, roomsLowB, roomsHighA, roomsHighB } = this.settings;
    const used = (rooms ?? []).slice(0, MAX_FOG_ROOMS);
    roomCount.value = used.length;
    used.forEach((room, i) => {
      const [low, high] = corners(room.min, room.max, 0, 0);
      const at = (i % 4) * 4;
      const scale = clampNumber(room.densityScale, 0, 10, 1);
      const [lows, highs] = i < 4 ? [roomsLowA, roomsHighA] : [roomsLowB, roomsHighB];
      lows.value.elements.splice(at, 4, low.x, low.y, low.z, scale);
      highs.value.elements.splice(at, 4, high.x, high.y, high.z, 0);
    });
  }

  setVenetianBlinds(blinds: VolumetricFogVenetianBlindsOptions | null): void {
    const { settings } = this;
    if (!blinds || blinds.enabled === false) {
      this.#slats = null;
      settings.blindEnabled.value = 0;
      settings.boundsEnabled.value = 0;
      return;
    }
    settings.blindEnabled.value = 1;
    settings.windowOrigin.value.set(...(blinds.windowOrigin as THREE.Vector3Tuple));
    direction(settings.windowNormal.value, blinds.windowNormal, [1, 0, 0]);
    settings.windowSize.value.set(
      Math.max(0.05, blinds.windowSize[0]),
      Math.max(0.05, blinds.windowSize[1]),
    );
    settings.blindPitch.value = Math.max(0.002, blinds.pitch);
    settings.slatCount.value = Math.max(1, blinds.slatCount ?? 20);
    settings.mullionX.value = blinds.mullionX ?? 0;
    settings.mullionHalfWidth.value = Math.max(0, blinds.mullionHalfWidth ?? 0);
    this.#slats =
      blinds.halfProjY === undefined
        ? {
            depth: blinds.slatDepth ?? 0.025,
            thickness: blinds.slatThickness ?? 0.0008,
            tilt: blinds.tiltRad ?? 0,
          }
        : null;
    if (blinds.halfProjY !== undefined)
      settings.blindHalfHeight.value = Math.max(0, blinds.halfProjY);
    this.#castSlats();
    this.setRoomBounds(blinds.roomBounds ?? null);
  }

  setSpotlight(spot: VolumetricFogSpotlightOptions | null): void {
    const { settings } = this;
    settings.spotEnabled.value = spot && spot.enabled !== false ? 1 : 0;
    if (!spot || spot.enabled === false) return;
    settings.spotPosition.value.set(...(spot.position as THREE.Vector3Tuple));
    direction(settings.spotDirection.value, spot.direction, [0, -1, 0]);
    settings.spotColor.value.set(...((spot.color ?? [1, 0.9, 0.75]) as THREE.Vector3Tuple));
    settings.spotRadius.value = Math.max(0.1, spot.radius ?? 18);
    settings.spotCosCutoff.value = Math.cos(
      clampNumber(spot.angleRad, 0.05, Math.PI * 0.48, Math.PI / 4),
    );
    settings.spotIntensity.value = Math.max(0, spot.intensity ?? 1.5);
  }

  setSunDirection(sun: SunDirection): void {
    const towards = sunVector(sun);
    if (!towards) return;
    this.settings.sunDirection.value.copy(towards);
    this.#castSlats();
  }

  #castSlats(): void {
    if (!this.#slats) return;
    const { depth, thickness, tilt } = this.#slats;
    this.settings.blindHalfHeight.value = computeBlindProjectedHalfY(
      depth,
      thickness,
      tilt,
      this.settings.sunDirection.value,
      this.settings.windowNormal.value,
    );
  }

  draw(frame: ScreenFrame, source: THREE.Texture, target: THREE.RenderTarget): void {
    const fog = frame.take(target.width * 0.5, target.height * 0.5);
    this.#march.draw(frame.renderer, emptyTexture(), fog);
    this.#fog.value = fog.texture;
    this.#composite.draw(frame.renderer, source, target);
  }

  dispose(): void {
    this.#solar.value = emptyTexture();
    this.#march.dispose();
    this.#composite.dispose();
  }
}
