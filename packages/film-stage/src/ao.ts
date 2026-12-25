import { texture, uniform } from "three/tsl";
import * as THREE from "three/webgpu";

import { BLUE_NOISE_SIZE, blueNoise } from "./blue-noise";
import type { AOConfig, AOQualityMode } from "./post-meta";
import {
  emptyTexture,
  type Inputs,
  screen,
  type ScreenFrame,
  ScreenPass,
  type ScreenShader,
  screenShader,
  type ScreenStep,
  type ScreenView,
  textureSlot,
} from "./screen-effect";
import { wgslLibrary } from "./wgsl-library";

interface Quality {
  samples: number;
  taps: number;
  radius: number;
}

const QUALITY: Record<AOQualityMode, Quality> = {
  Performance: { samples: 8, taps: 4, radius: 12 },
  Low: { samples: 16, taps: 4, radius: 12 },
  Medium: { samples: 16, taps: 8, radius: 12 },
  High: { samples: 64, taps: 8, radius: 6 },
  Ultra: { samples: 64, taps: 16, radius: 6 },
};

const list = (type: string, points: readonly (readonly number[])[]) =>
  `array<${type}, ${points.length}>(${points
    .map((point) => `${type}(${point.map((v) => v.toFixed(8)).join(", ")})`)
    .join(", ")})`;

const hemisphere = (count: number) =>
  Array.from({ length: count }, (_, k) => {
    const r = Math.sqrt((k + 0.5) / count);
    return [r * Math.cos(2.399963 * k), r * Math.sin(2.399963 * k), Math.sqrt(1 - r * r)] as const;
  });

const rings = (count: number) =>
  Array.from({ length: count }, (_, k) => {
    const angle = (2 * Math.PI * 11 * k) / count;
    const r = ((k + 1) / count) ** 0.75;
    return [r * Math.cos(angle), r * Math.sin(angle)] as const;
  });

const surface = wgslLibrary(
  `
fn depthCell(t: texture_2d<f32>, cell: vec2i) -> f32 {
  let size = vec2i(textureDimensions(t));
  let held = clamp(cell, vec2i(0), size - 1);
  return textureLoad(t, vec2i(held.x, size.y - 1 - held.y), 0).r;
}

fn depthNormal(t: texture_2d<f32>, at: vec2f, inverseProjection: mat4x4f) -> vec3f {
  let size = vec2f(textureDimensions(t));
  let p = vec2i(floor(at * size));
  let c0 = depthCell(t, p);
  let l2 = depthCell(t, p - vec2i(2, 0));
  let l1 = depthCell(t, p - vec2i(1, 0));
  let r1 = depthCell(t, p + vec2i(1, 0));
  let r2 = depthCell(t, p + vec2i(2, 0));
  let b2 = depthCell(t, p - vec2i(0, 2));
  let b1 = depthCell(t, p - vec2i(0, 1));
  let t1 = depthCell(t, p + vec2i(0, 1));
  let t2 = depthCell(t, p + vec2i(0, 2));
  let stepX = vec2f(1.0 / size.x, 0.0);
  let stepY = vec2f(0.0, 1.0 / size.y);
  let centre = viewPosition(at, c0, inverseProjection);
  var across: vec3f;
  var up: vec3f;
  if (abs(2.0 * l1 - l2 - c0) < abs(2.0 * r1 - r2 - c0)) {
    across = centre - viewPosition(at - stepX, l1, inverseProjection);
  } else {
    across = viewPosition(at + stepX, r1, inverseProjection) - centre;
  }
  if (abs(2.0 * b1 - b2 - c0) < abs(2.0 * t1 - t2 - c0)) {
    up = centre - viewPosition(at - stepY, b1, inverseProjection);
  } else {
    up = viewPosition(at + stepY, t1, inverseProjection) - centre;
  }
  let facing = cross(across, up);
  let long = dot(facing, facing);
  return select(vec3f(0.0, 0.0, 1.0), facing * inverseSqrt(long), long > 0.0);
}
`,
  screen,
);

const downsample = screenShader(
  "aoDownsample",
  `
  let size = vec2i(textureDimensions(uDepth));
  let corner = vec2i(floor(uv * vec2f(size) - 0.5));
  let depths = vec4f(
    depthCell(uDepth, corner), depthCell(uDepth, corner + vec2i(1, 0)),
    depthCell(uDepth, corner + vec2i(0, 1)), depthCell(uDepth, corner + vec2i(1, 1))
  );
  let nearest = min(min(depths.x, depths.y), min(depths.z, depths.w));
  let farthest = max(max(depths.x, depths.y), max(depths.z, depths.w));
  let cell = vec2i(floor(pixel));
  let wanted = select(farthest, nearest, (cell.x + cell.y + 1) % 2 == 0);
  var pick = 3;
  if (depths.x == wanted) { pick = 0; }
  else if (depths.y == wanted) { pick = 1; }
  else if (depths.z == wanted) { pick = 2; }
  let at = (vec2f(corner + vec2i(pick % 2, pick / 2)) + 0.5) / vec2f(size);
  return vec4f(wanted, depthNormal(uDepth, at, uInverseProjection));
`,
  surface,
);

const occlusion = (samples: number, half: boolean) =>
  screenShader(
    `ambientOcclusion${samples}${half ? "half" : ""}`,
    `
  let here = textureLoad(uSurface, vec2i(vec2f(uv.x, 1.0 - uv.y) * vec2f(textureDimensions(uSurface))), 0);
  let depth = here.r;
  if (depth >= 1.0) { return vec4f(1.0); }
  let position = viewPosition(uv, depth, uInverseProjection);
  let normal = ${half ? "here.gba" : "depthNormal(uSurface, uv, uInverseProjection)"};
  let noise = textureLoad(uNoise, vec2i(floor(pixel)) % ${BLUE_NOISE_SIZE}, 0);
  let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), normal.y > 0.99);
  let tangent = normalize(cross(helper, normal));
  let angle = noise.r * 6.2831924;
  let c = cos(angle);
  let s = sin(angle);
  let basis = mat3x3f(tangent, cross(normal, tangent), normal) * mat3x3f(c, -s, 0.0, s, c, 0.0, 0.0, 0.0, 1.0);
  let falloff = uRadius * uFalloff * 0.2;
  let resolution = vec2f(textureDimensions(uSurface));
  var around = ${list("vec3f", hemisphere(samples))};
  var occluded = 0.0;
  var inside = 0.0;
  for (var i = 0; i < ${samples}; i++) {
    let reach = fract(noise.g + f32(i) / ${samples.toFixed(1)});
    let clip = uProjection * vec4f(position + uRadius * reach * (basis * around[i]), 1.0);
    let ndc = clip.xyz / clip.w;
    let at = vec3f(ndc.xy * 0.5 + 0.5, ndc.z);
    if (all(at * (1.0 - at) > vec3f(0.0))) {
      inside += 1.0;
      let hit = depthAt(uSurface, at.xy);
      let hitDistance = viewDistance(hit, uNear, uFar, uOrthographic);
      let distance = viewDistance(at.z, uNear, uFar, uOrthographic);
      let apart = pixel - floor(at.xy * resolution);
      if (hit != depth && hitDistance < distance && dot(apart, apart) >= 1.0) {
        occluded += smoothstep(0.0, 1.0, falloff / abs(hitDistance - distance));
      }
    }
  }
  return vec4f(saturate(1.0 - occluded / max(inside, 1.0)), 0.5 + 0.5 * normal);
`,
    surface,
  );

const denoise = (taps: number) =>
  screenShader(
    `aoDenoise${taps}`,
    `
  let normal = color.gba * 2.0 - 1.0;
  let depth = depthAt(uSurface, uv);
  if (depth >= 1.0) { return color; }
  let position = viewPosition(uv, depth, uInverseProjection);
  let noise = textureLoad(uNoise, vec2i(floor(pixel)) % ${BLUE_NOISE_SIZE}, 0);
  let angle = select(noise.z, noise.w, uRound == 0.0) * 6.2831853;
  let c = cos(angle);
  let s = sin(angle);
  let turn = mat2x2f(c, -s, s, c);
  let falloff = uRadius * uFalloff * 0.2;
  var disk = ${list("vec2f", rings(taps))};
  var sum = color.r;
  var count = 1.0;
  for (var i = 0; i < ${taps}; i++) {
    let at = uv + turn * disk[i] * texel * uReach;
    let there = tap(source, sourceSampler, at);
    let thereDepth = depthAt(uSurface, at);
    if (thereDepth >= 1.0) { continue; }
    let apart = abs(dot(viewPosition(at, thereDepth, uInverseProjection) - position, normal));
    let weight = exp(-apart / falloff) * max(dot(normal, there.gba * 2.0 - 1.0), 0.0);
    sum += there.r * weight;
    count += weight;
  }
  let result = saturate(sum / count);
  return vec4f(select(result, 1.0, result == 0.0), color.gba);
`,
  );

const composite = (half: boolean) =>
  screenShader(
    `aoComposite${half ? "Half" : ""}`,
    `
  let depth = depthAt(uDepth, uv);
  var open = 1.0;
  ${
    half
      ? `if (depth < 1.0) {
    let position = viewPosition(uv, depth, uInverseProjection);
    let normal = depthNormal(uDepth, uv, uInverseProjection);
    let size = vec2i(textureDimensions(uOcclusion));
    let cell = vec2i(floor(uv * vec2f(size)));
    var sum = 0.0;
    var total = 0.0;
    for (var x = -1; x <= 1; x++) {
      for (var y = -1; y <= 1; y++) {
        let p = clamp(cell + vec2i(x, y), vec2i(0), size - 1);
        let load = vec2i(p.x, size.y - 1 - p.y);
        let there = textureLoad(uOcclusion, load, 0);
        let at = vec2f(p) / vec2f(size);
        let apart = abs(dot(viewPosition(at, textureLoad(uSurface, load, 0).r, uInverseProjection) - position, normal));
        let weight = exp(-apart / uFalloff) * max(dot(normal, there.gba * 2.0 - 1.0), 0.0);
        total += weight;
        sum += there.r * weight;
      }
    }
    open = select(tap(uOcclusion, uOcclusionSampler, uv).r, sum / total, total > 0.0);
  }`
      : "open = tap(uOcclusion, uOcclusionSampler, uv).r;"
  }
  open = pow(open, uIntensity);
  open = mix(open, 1.0, saturate(tap(uMask, uMaskSampler, uv).a));
  let away = -viewPosition(uv, depth, uInverseProjection).z;
  let linearFog = smoothstep(uFog.x, uFog.y, away);
  let denseFog = 1.0 - exp(-uFog.z * uFog.z * away * away);
  open = mix(open, 1.0, select(select(0.0, linearFog, uFog.y > uFog.x), denseFog, uFog.z > 0.0));
  return vec4f(mix(color.rgb, uColor * color.rgb, 1.0 - open), color.a);
`,
    surface,
  );

let noiseTexture: THREE.DataTexture | null = null;
const sharedNoise = () => {
  if (noiseTexture) return noiseTexture;
  noiseTexture = new THREE.DataTexture(blueNoise(), BLUE_NOISE_SIZE, BLUE_NOISE_SIZE);
  noiseTexture.name = "blue noise";
  noiseTexture.needsUpdate = true;
  return noiseTexture;
};

const cached = (make: (count: number, half: boolean) => ScreenShader) => {
  const made = new Map<string, ScreenShader>();
  return (count: number, half = false) => {
    const key = `${count}:${half}`;
    const shader = made.get(key) ?? make(count, half);
    made.set(key, shader);
    return shader;
  };
};
const occlusionFor = cached(occlusion);
const denoiseFor = cached(denoise);
const compositeFor = cached((_, half) => composite(half));

const node = () => textureSlot();

export interface AmbientOcclusionOptions extends AOConfig {
  qualityMode: AOQualityMode;
  halfRes: boolean;
}

export class AmbientOcclusion implements ScreenStep {
  readonly name = "ambient occlusion";
  enabled = true;
  readonly qualityMode: AOQualityMode;
  readonly halfRes: boolean;
  readonly color = new THREE.Color(0);
  readonly #quality: Quality;
  readonly #intensity = uniform(1);
  readonly #radius = uniform(1);
  readonly #falloff = uniform(1);
  readonly #tint = uniform(new THREE.Vector3());
  readonly #fog = uniform(new THREE.Vector3());
  readonly #round = uniform(0);
  readonly #reach = uniform(1);
  readonly #surface = node();
  readonly #occlusion = node();
  readonly #passes: Record<"downsample" | "occlusion" | "denoise" | "composite", ScreenPass>;

  constructor(view: ScreenView, mask: THREE.TextureNode, options: AmbientOcclusionOptions) {
    const { qualityMode, halfRes } = options;
    this.qualityMode = qualityMode;
    this.halfRes = halfRes;
    this.#quality = QUALITY[qualityMode];
    this.aoRadius = options.aoRadius;
    this.distanceFalloff = options.distanceFalloff;
    this.intensity = options.intensity;
    if (options.color !== undefined) this.color.set(options.color);
    const { depth, inverseProjection } = view;
    const shared = {
      uSurface: halfRes ? this.#surface : depth,
      uInverseProjection: inverseProjection,
      uRadius: this.#radius,
      uFalloff: this.#falloff,
      uNoise: texture(sharedNoise()),
    };
    const pass = (name: string, shader: ScreenShader, inputs: Inputs) =>
      new ScreenPass(`ambient occlusion: ${name}`, view, (pixel) => shader(pixel, inputs));
    const { samples, taps } = this.#quality;
    this.#passes = {
      downsample: pass("half depth", downsample, {
        uDepth: depth,
        uInverseProjection: inverseProjection,
      }),
      occlusion: pass("gather", occlusionFor(samples, halfRes), {
        ...shared,
        uProjection: view.projection,
        uNear: view.near,
        uFar: view.far,
        uOrthographic: view.orthographic,
      }),
      denoise: pass("denoise", denoiseFor(taps), {
        ...shared,
        uRound: this.#round,
        uReach: this.#reach,
      }),
      composite: pass("blend", compositeFor(0, halfRes), {
        uDepth: depth,
        uOcclusion: this.#occlusion,
        uMask: mask,
        uInverseProjection: inverseProjection,
        uIntensity: this.#intensity,
        uColor: this.#tint,
        uFog: this.#fog,
        ...(halfRes ? { uSurface: this.#surface, uFalloff: this.#falloff } : {}),
      }),
    };
  }

  get active(): boolean {
    return this.enabled && this.intensity > 0;
  }

  get intensity(): number {
    return this.#intensity.value;
  }
  set intensity(value: number) {
    this.#intensity.value = Math.max(0, value);
  }

  get aoRadius(): number {
    return this.#radius.value;
  }
  set aoRadius(value: number) {
    this.#radius.value = Math.max(1e-4, value);
  }

  get distanceFalloff(): number {
    return this.#falloff.value;
  }
  set distanceFalloff(value: number) {
    this.#falloff.value = Math.max(1e-4, value);
  }

  draw(frame: ScreenFrame, source: THREE.Texture, target: THREE.RenderTarget): void {
    const { renderer, scene } = frame;
    const width = this.halfRes ? frame.width / 2 : frame.width;
    const height = this.halfRes ? frame.height / 2 : frame.height;
    this.#tint.value.set(this.color.r, this.color.g, this.color.b);
    const fog = scene.fog as (THREE.Fog & THREE.FogExp2) | null;
    this.#fog.value.set(fog?.near ?? 0, fog?.far ?? 0, fog?.isFogExp2 ? fog.density : 0);

    const { downsample, occlusion, denoise, composite } = this.#passes;
    if (this.halfRes) {
      const surface = frame.take(width, height, {
        type: THREE.FloatType,
        filter: THREE.NearestFilter,
      });
      downsample.draw(renderer, emptyTexture(), surface);
      this.#surface.value = surface.texture;
    }
    const bytes = { type: THREE.UnsignedByteType };
    let read = frame.take(width, height, bytes);
    let write = frame.take(width, height, bytes);
    occlusion.draw(renderer, emptyTexture(), read);
    this.#reach.value = this.#quality.radius * (this.halfRes ? 0.5 : 1);
    for (const round of [0, 1]) {
      this.#round.value = round;
      denoise.draw(renderer, read.texture, write);
      [read, write] = [write, read];
    }
    this.#occlusion.value = read.texture;
    composite.draw(renderer, source, target);
  }

  dispose(): void {
    for (const pass of Object.values(this.#passes)) pass.dispose();
  }
}
