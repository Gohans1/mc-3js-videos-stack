import { blurPx, dofParams } from "film-kit/lens";
import { texture, uniform } from "three/tsl";
import * as THREE from "three/webgpu";

import {
  type Color,
  emptyTexture,
  type Inputs,
  ScreenEffect,
  type ScreenFrame,
  ScreenPass,
  type ScreenPixel,
  type ScreenShader,
  screenShader,
  type ScreenStep,
  type ScreenView,
} from "./screen-effect";
import { common } from "./shader-functions";
import { wgslLibrary } from "./wgsl-library";

export { blurPx };

const bokehFunctions = wgslLibrary(
  `
struct BokehLens {
  focus: f32,
  focal: f32,
  stop: f32,
  sensor: f32,
  most: f32,
}

fn cinemaCoc(viewDist: f32, lens: BokehLens) -> f32 {
  if (lens.stop <= 0.0) { return 0.0; }
  let f = lens.focal * 0.001;
  let s = max(lens.focus, f + 0.05);
  let aperture = f / max(lens.stop, 0.5);
  let cocMeters = abs(aperture * (f * (s - viewDist)) / max(viewDist * (s - f), 1e-4));
  let cocNorm = cocMeters / max(lens.sensor * 0.001, 0.001);
  return clamp(cocNorm, 0.0, lens.most);
}

fn polygonRadius(angle: f32, blades: f32) -> f32 {
  if (blades < 3.0) { return 1.0; }
  let seg = 6.2831853 / blades;
  let local = fsMod(angle + seg * 0.5, seg) - seg * 0.5;
  return cos(3.14159265 / blades) / max(cos(local), 0.15);
}
`,
  common,
);

const cinemaBokeh = screenShader(
  "cinemaBokeh",
  `
  let lens = BokehLens(uFocusDistance, uFocalLength, uFStop, uSensorHeight, uMaxBlur);

  let rawDepth = depthAt(uDepth, uv);
  let centerDist = viewDistance(rawDepth, uNear, uFar, uOrthographic);
  let centerCoc = cinemaCoc(centerDist, lens);
  if (centerCoc < 0.0004) {
    return color;
  }

  let vigVec = (uv - 0.5) * 2.0;
  let vigR = length(vigVec);
  let vigDir = select(vec2f(0.0), vigVec / vigR, vigR > 1e-4);

  let rings = i32(clamp(uSampleRings, 2.0, 5.0));
  var accum = max(color.rgb, vec3f(0.0));
  var weightSum = 1.0;

  for (var r: i32 = 1; r <= 5; r++) {
    if (r > rings) { break; }
    let frac = f32(r) / f32(rings);
    let samples = r * 6;
    for (var j: i32 = 0; j < 30; j++) {
      if (j >= samples) { break; }
      let theta = (f32(j) + 0.5 * f32(r)) * (6.2831853 / f32(samples));
      let poly = polygonRadius(theta, uBlades);
      let disk = vec2f(cos(theta), sin(theta)) * (frac * poly);

      if (uCatsEye > 0.0 && vigR > 0.05) {
        let shifted = disk - vigDir * (vigR * uCatsEye * 0.75);
        if (length(shifted) > 1.05) { continue; }
      }

      let offset = vec2f(disk.x / max(aspect, 0.1), disk.y * max(uAnamorphicRatio, 0.25)) * centerCoc;
      let sUv = clamp(uv + offset, vec2f(0.001), vec2f(0.999));
      let sDepth = depthAt(uDepth, sUv);
      let sDist = viewDistance(sDepth, uNear, uFar, uOrthographic);
      let sCoc = cinemaCoc(sDist, lens);
      let bleedGate = select(saturate(sCoc / max(centerCoc, 1e-4)), 1.0, sDist >= centerDist - 0.15);
      let sCol = max(tap(source, sourceSampler, sUv).rgb, vec3f(0.0));
      let lum = dot(sCol, vec3f(0.2126, 0.7152, 0.0722));
      let hiWeight = 1.0 + smoothstep(uHighlightThreshold, uHighlightThreshold + 1.5, lum) * uBokehGain;
      let w = bleedGate * hiWeight;
      accum += sCol * w;
      weightSum += w;
    }
  }

  return vec4f(accum / max(weightSum, 1e-4), color.a);
`,
  bokehFunctions,
);

export interface CinemaBokehOptions {
  focusDistance?: number;
  focalLength?: number;
  fStop?: number;
  sensorHeight?: number;
  blades?: number;
  anamorphicRatio?: number;
  catsEye?: number;
  maxBlur?: number;
  bokehGain?: number;
  highlightThreshold?: number;
  sampleRings?: number;
}

export class CinemaBokehEffect extends ScreenEffect {
  declare focusDistance: number;
  declare focalLength: number;
  declare fStop: number;
  declare sensorHeight: number;
  declare blades: number;
  declare anamorphicRatio: number;
  declare catsEye: number;
  declare maxBlur: number;
  declare bokehGain: number;
  declare highlightThreshold: number;
  declare sampleRings: number;

  constructor(options: CinemaBokehOptions = {}) {
    super("cinema bokeh", true);
    this.knobs({
      focusDistance: [options.focusDistance, 4, 0.1, 1000],
      focalLength: [options.focalLength, 50, 8, 600],
      fStop: [options.fStop, 2, 0, 32],
      sensorHeight: [options.sensorHeight, 24, 4, 70],
      blades: [options.blades, 7, 0, 12, "whole"],
      anamorphicRatio: [options.anamorphicRatio, 1, 0.5, 3],
      catsEye: [options.catsEye, 0.35, 0, 1],
      maxBlur: [options.maxBlur, 0.028, 0, 0.08],
      bokehGain: [options.bokehGain, 1.8, 0, 8],
      highlightThreshold: [options.highlightThreshold, 1.2, 0, 16],
      sampleRings: [options.sampleRings, 3, 2, 5, "whole"],
    });
  }

  override get active(): boolean {
    return super.active && this.fStop > 0 && this.maxBlur > 0;
  }

  updateParams(options: CinemaBokehOptions): void {
    for (const [name, value] of Object.entries(options))
      if (value !== undefined) this[name as keyof CinemaBokehOptions] = value as number;
  }

  color(pixel: ScreenPixel): Color {
    const { depth, near, far, orthographic } = pixel.view;
    return cinemaBokeh(pixel, {
      ...this.inputs,
      uDepth: depth,
      uNear: near,
      uFar: far,
      uOrthographic: orthographic,
    });
  }
}

const GOLDEN_ANGLE = 2.39996323;
const disc = Array.from({ length: 80 }, (_, i) => {
  const radius = Math.sqrt(i / 80);
  return [radius * Math.cos(i * GOLDEN_ANGLE), radius * Math.sin(i * GOLDEN_ANGLE)] as const;
});
const points = (keep: (i: number) => boolean) => {
  const kept = disc.filter((_, i) => keep(i));
  const list = kept.map(([x, y]) => `vec2f(${x.toFixed(8)}, ${y.toFixed(8)})`).join(", ");
  return `array<vec2f, ${kept.length}>(${list})`;
};

const discs = wgslLibrary(`
fn discPoint(i: i32) -> vec2f {
  var all = ${points((i) => i % 5 !== 0)};
  return all[i];
}

fn fillPoint(i: i32) -> vec2f {
  var all = ${points((i) => i % 5 === 0)};
  return all[i];
}
`);

const confusion = screenShader(
  "circleOfConfusion",
  `
  let away = length(viewPosition(uv, depthAt(uDepth, uv), uInverseProjection)) - uFocus;
  let size = smoothstep(0.0, uRange, abs(away));
  return vec4f(size * step(away, 0.0), size * step(0.0, away), 0.0, 1.0);
`,
);

const soften = screenShader(
  "softenConfusion",
  `
  let d = 0.5 / vec2f(textureDimensions(uFull));
  return 0.25 * (
    tap(source, sourceSampler, uv + vec2f(-d.x, d.y)) + tap(source, sourceSampler, uv + d) +
    tap(source, sourceSampler, uv + vec2f(d.x, -d.y)) + tap(source, sourceSampler, uv - d)
  );
`,
);

const behind = screenShader(
  "behindFocus",
  `
  return vec4f(color.rgb * saturate(tap(uConfusion, uConfusionSampler, uv).g * uScale), color.a);
`,
);

const discBody = (near: boolean, loop: string) => `
  let sizes = tap(uConfusion, uConfusionSampler, uv).rg * uScale;
  if (sizes.${near ? "x" : "y"} == 0.0) { return color; }
  let reach = ${near ? "max(sizes.x, sizes.y)" : "sizes.y"} / vec2f(textureDimensions(uFull));
${loop}
`;
const BASE = `
  var sum = vec4f(0.0);
  for (var i = 0; i < 64; i++) { sum += tap(source, sourceSampler, uv + reach * discPoint(i)); }
  return sum / 64.0;`;
const FILL = `
  var most = color;
  for (var i = 0; i < 16; i++) { most = max(most, tap(source, sourceSampler, uv + reach * fillPoint(i))); }
  return most;`;
const nearBase = screenShader("nearDisc", discBody(true, BASE), discs);
const nearFill = screenShader("nearFill", discBody(true, FILL), discs);
const farBase = screenShader("farDisc", discBody(false, BASE), discs);
const farFill = screenShader("farFill", discBody(false, FILL), discs);

const join = screenShader(
  "joinFocus",
  `
  let near = tap(uNearColor, uNearColorSampler, uv);
  var far = tap(uFarColor, uFarColorSampler, uv);
  let nearSize = min(tap(uNearSize, uNearSizeSampler, uv).r * uScale, 1.0);
  let farSize = min(tap(uFarSize, uFarSizeSampler, uv).g * uScale, 1.0);
  far.a *= farSize;
  return mix(color * (1.0 - farSize) + far, near, nearSize);
`,
);

export type DofUpdate = {
  fstop?: number;
  focusDistance?: number;
  mm?: number;
  widthPx?: number;
  heightPx?: number;
};

const BYTES = { type: THREE.UnsignedByteType, format: THREE.RGFormat } as const;
const node = () => texture(emptyTexture()) as THREE.TextureNode;

export class DepthOfField implements ScreenStep {
  readonly name = "depth of field";
  enabled = false;
  readonly resolutionScale: number;
  readonly #focus = uniform(3);
  readonly #range = uniform(2);
  readonly #scale = uniform(0);
  readonly #full = node();
  readonly #farSize = node();
  readonly #nearSize = node();
  readonly #farColor = node();
  readonly #nearColor = node();
  readonly #passes: Record<
    "sizes" | "soften" | "behind" | "farBase" | "farFill" | "nearBase" | "nearFill" | "join",
    ScreenPass
  >;

  constructor(view: ScreenView, { draft = false }: { draft?: boolean } = {}) {
    this.resolutionScale = draft ? 0.35 : 0.5;
    const pass = (name: string, shader: ScreenShader, inputs: Inputs) =>
      new ScreenPass(`depth of field: ${name}`, view, (pixel) => shader(pixel, inputs));
    const uScale = this.#scale;
    const uFull = this.#full;
    const far = { uConfusion: this.#farSize, uFull, uScale };
    const near = { uConfusion: this.#nearSize, uFull, uScale };
    this.#passes = {
      sizes: pass("sizes", confusion, {
        uDepth: view.depth,
        uInverseProjection: view.inverseProjection,
        uFocus: this.#focus,
        uRange: this.#range,
      }),
      soften: pass("soften", soften, { uFull }),
      behind: pass("behind", behind, { uConfusion: this.#farSize, uScale }),
      farBase: pass("far disc", farBase, far),
      farFill: pass("far fill", farFill, far),
      nearBase: pass("near disc", nearBase, near),
      nearFill: pass("near fill", nearFill, near),
      join: pass("join", join, {
        uNearColor: this.#nearColor,
        uFarColor: this.#farColor,
        uNearSize: this.#nearSize,
        uFarSize: this.#farSize,
        uScale,
      }),
    };
  }

  get active(): boolean {
    return this.enabled;
  }

  get focusDistance(): number {
    return this.#focus.value;
  }

  get focusRange(): number {
    return this.#range.value;
  }

  get bokehScale(): number {
    return this.#scale.value;
  }

  update({ fstop = 0, focusDistance = 3, mm = 50, widthPx, heightPx }: DofUpdate = {}): boolean {
    const lens = dofParams({ mm, fstop, focus: focusDistance, widthPx, heightPx });
    this.#focus.value = lens.focusDistance;
    this.#range.value = lens.focusRange;
    this.#scale.value = lens.bokehScale;
    this.enabled = lens.bokehScale > 1e-4;
    return this.enabled;
  }

  draw(frame: ScreenFrame, source: THREE.Texture, target: THREE.RenderTarget): void {
    const { renderer, width, height } = frame;
    const w = Math.round(width * this.resolutionScale);
    const h = Math.round(height * this.resolutionScale);
    const { sizes, soften, behind, farBase, farFill, nearBase, nearFill, join } = this.#passes;

    const confused = frame.take(width, height, BYTES);
    this.#full.value = source;
    this.#farSize.value = confused.texture;
    sizes.draw(renderer, emptyTexture(), confused);

    const half = frame.take(w, h, BYTES);
    const softened = frame.take(w, h, BYTES);
    soften.draw(renderer, confused.texture, half);
    soften.draw(renderer, half.texture, softened);
    this.#nearSize.value = softened.texture;

    const masked = frame.take(width, height);
    const disc = frame.take(w, h);
    const far = frame.take(width, height);
    behind.draw(renderer, source, masked);
    farBase.draw(renderer, masked.texture, disc);
    farFill.draw(renderer, disc.texture, far);
    this.#farColor.value = far.texture;

    const near = frame.take(w, h);
    nearBase.draw(renderer, source, disc);
    nearFill.draw(renderer, disc.texture, near);
    this.#nearColor.value = near.texture;

    join.draw(renderer, source, target);
  }

  dispose(): void {
    for (const pass of Object.values(this.#passes)) pass.dispose();
  }
}
