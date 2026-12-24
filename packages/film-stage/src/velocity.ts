import { texture, uniform } from "three/tsl";
import * as THREE from "three/webgpu";

import type { CameraOptics } from "./animate-meta";
import type { FilmRenderer } from "./renderer";
import {
  emptyTexture,
  type Inputs,
  screen,
  ScreenPass,
  screenShader,
  ScreenView,
  TargetPool,
} from "./screen-effect";
import { type CustomVelocityHandler, VELOCITY_EFFECTS, type VelocityFrame } from "./velocity-meta";
import { wgslLibrary } from "./wgsl-library";

export * from "./velocity-meta";

const hasOptics = (o?: CameraOptics | null): o is CameraOptics =>
  !!o &&
  (o.blur > 1e-3 ||
    o.exposure > 1e-3 ||
    o.fringe > 1e-3 ||
    Math.abs(o.bulge) > 1e-3 ||
    o.sweep > 1e-3 ||
    Math.hypot(o.smearX ?? 0, o.smearY ?? 0) > 1e-3);

const taps = wgslLibrary(
  `
fn insideFrame(p: vec2f) -> vec2f {
  return clamp(p, vec2f(0.001), vec2f(0.999));
}

fn tapBlurred(base: texture_2d<f32>, soft: texture_2d<f32>, s: sampler, p: vec2f, amount: f32) -> vec4f {
  return mix(tap(base, s, insideFrame(p)), tap(soft, s, insideFrame(p)), amount);
}

fn tapSmeared(base: texture_2d<f32>, soft: texture_2d<f32>, s: sampler, p: vec2f, amount: f32, smear: vec2f) -> vec4f {
  if (length(smear) <= 0.001) { return tapBlurred(base, soft, s, p, amount); }
  let reach = smear * 0.024;
  return 0.25 * (tapBlurred(base, soft, s, p - reach * 1.5, amount)
    + tapBlurred(base, soft, s, p - reach * 0.5, amount)
    + tapBlurred(base, soft, s, p + reach * 0.5, amount)
    + tapBlurred(base, soft, s, p + reach * 1.5, amount));
}
`,
  screen,
);

const fourTaps = screenShader(
  "velocityFourTaps",
  `
  return 0.25 * (tap(source, sourceSampler, uv + uReach)
    + tap(source, sourceSampler, uv - uReach)
    + tap(source, sourceSampler, uv + vec2f(uReach.x, -uReach.y))
    + tap(source, sourceSampler, uv + vec2f(-uReach.x, uReach.y)));
`,
);

const optics = screenShader(
  "cameraOptics",
  `
  let d = uv - 0.5;
  let warped = 0.5 + d * (1.0 + uBulge * dot(d, d) * 1.65) / max(0.35, 1.0 + uBulge * 0.28);
  let soft = saturate(uBlur * 1.15);
  let shift = (d * 0.032 + vec2f(0.009, 0.002)) * uFringe;
  let centre = tapSmeared(source, uBlurred, sourceSampler, warped, soft, uSmear);
  var col = vec3f(
    tapSmeared(source, uBlurred, sourceSampler, warped + shift, soft, uSmear).r,
    centre.g,
    tapSmeared(source, uBlurred, sourceSampler, warped - shift, soft, uSmear).b);
  if (uExposure > 0.001) {
    col = col * (1.0 + uExposure * 1.35) + uExposure * uExposure * 0.88;
  }
  if (uSweep > 0.001) {
    let across = (warped.x * 0.72 + (1.0 - warped.y) * 0.52 - uSweepPos * 1.24) * 5.2;
    col += vec3f(1.0, 0.97, 0.9) * (exp(-across * across) * uSweep * 0.65);
  }
  return vec4f(saturate(col), centre.a);
`,
  taps,
);

const beat = (name: string, body: string) => screenShader(`velocity_${name}`, body, taps);

const BEATS: Record<(typeof VELOCITY_EFFECTS)[number], ReturnType<typeof screenShader>> = {
  blurShake: beat(
    "blurShake",
    `
  let env = (1.0 - uPhase) * (1.0 - uPhase) * uAmount;
  let shift = vec2f(sin(uPhase * 38.0) * 0.018 * uSign, cos(uPhase * 51.0) * 0.011) * env;
  return tapBlurred(source, uBlurred, sourceSampler, 0.5 + (uv - 0.5 + shift) / (1.0 + 0.045 * env), saturate(env * 0.92));
`,
  ),
  fadeBlur: beat(
    "fadeBlur",
    `
  let env = sin(uPhase * 3.14159265) * uAmount;
  let col = mix(tap(source, sourceSampler, uv), tap(uBlurred, sourceSampler, uv), saturate(env * 0.9));
  return vec4f(col.rgb * (1.0 - 0.38 * env), col.a);
`,
  ),
  flash: beat(
    "flash",
    `
  let env = (1.0 - uPhase) * (1.0 - uPhase) * uAmount;
  return vec4f(saturate((color.rgb + 0.46 * env - 0.5) * (1.0 + 0.18 * env) + 0.5), 1.0);
`,
  ),
  rainbow: beat(
    "rainbow",
    `
  let angle = uBeat * 1.7 + uPhase * 6.2831853;
  let split = vec2f(cos(angle), sin(angle)) * (0.012 * sin(uPhase * 3.14159265) * uAmount);
  return vec4f(
    tap(source, sourceSampler, insideFrame(uv + split)).r,
    color.g,
    tap(source, sourceSampler, insideFrame(uv - split)).b,
    1.0);
`,
  ),
  hitPunch: beat(
    "hitPunch",
    `
  let falling = pow(max(0.0, 1.0 - (uPhase - 0.18) / 0.82), 1.8);
  let pulse = select(falling, uPhase / 0.18, uPhase < 0.18) * uAmount;
  let base = tap(source, sourceSampler, insideFrame(0.5 + (uv - 0.5) / pow(1.095, pulse)));
  return vec4f(saturate((base.rgb - 0.5) * (1.0 + 0.22 * pulse) + 0.5 + 0.04 * pulse), base.a);
`,
  ),
  fringeBeat: beat(
    "fringeBeat",
    `
  let env = pow(1.0 - uPhase, 1.8) * uAmount;
  let d = uv - 0.5;
  let split = (d * 0.065 + vec2f(0.008 * uSign, 0.003)) * env * saturate(dot(d, d) * 3.2);
  return vec4f(
    tap(source, sourceSampler, insideFrame(uv + split)).r,
    color.g,
    tap(source, sourceSampler, insideFrame(uv - split)).b,
    1.0);
`,
  ),
  shutterStreak: beat(
    "shutterStreak",
    `
  let env = pow(1.0 - uPhase, 1.5) * uAmount;
  let reach = normalize(vec2f(1.0, 0.24 * uSign)) * (0.022 * env);
  let smeared = 0.25 * (tap(source, sourceSampler, insideFrame(uv - reach * 1.5))
    + tap(source, sourceSampler, insideFrame(uv - reach * 0.5))
    + tap(source, sourceSampler, insideFrame(uv + reach * 0.5))
    + tap(source, sourceSampler, insideFrame(uv + reach * 1.5)));
  return vec4f(saturate(smeared.rgb * (1.0 + 0.12 * env)), smeared.a);
`,
  ),
  retroZoom: beat(
    "retroZoom",
    `
  let left = (1.0 - uPhase) * uAmount;
  let d = (uv - 0.5) / (1.0 + 0.16 * pow(1.0 - uPhase, 1.35) * uAmount);
  let split = d * 0.04 * left;
  let centre = tap(source, sourceSampler, insideFrame(0.5 + d));
  let col = vec3f(
    tap(source, sourceSampler, insideFrame(0.5 + d + split)).r,
    centre.g,
    tap(source, sourceSampler, insideFrame(0.5 + d - split)).b);
  return vec4f(saturate(col + vec3f(0.08, 0.05, 0.01) * left), centre.a);
`,
  ),
};

const EIGHT_BIT = { type: THREE.UnsignedByteType } as const;
const clamp = THREE.MathUtils.clamp;
const unit = (x: number) => clamp(x, 0, 1);
const isBeat = (name: string): name is keyof typeof BEATS => Object.hasOwn(BEATS, name);

const addOptics = (
  base: CameraOptics | null | undefined,
  patch: Partial<CameraOptics>,
): CameraOptics => ({
  blur: (base?.blur ?? 0) + (patch.blur ?? 0),
  exposure: (base?.exposure ?? 0) + (patch.exposure ?? 0),
  fringe: (base?.fringe ?? 0) + (patch.fringe ?? 0),
  bulge: (base?.bulge ?? 0) + (patch.bulge ?? 0),
  sweep: Math.max(base?.sweep ?? 0, patch.sweep ?? 0),
  sweepPos: patch.sweepPos ?? base?.sweepPos ?? 0.5,
  smearX: (base?.smearX ?? 0) + (patch.smearX ?? 0),
  smearY: (base?.smearY ?? 0) + (patch.smearY ?? 0),
});

export function makeVelocity(
  renderer: FilmRenderer,
  extra: Record<string, CustomVelocityHandler> = {},
) {
  const view = new ScreenView();
  const pool = new TargetPool();
  const blurred = texture(emptyTexture()) as THREE.TextureNode;
  const reach = uniform(new THREE.Vector2());
  const lens = {
    uBlur: uniform(0),
    uExposure: uniform(0),
    uFringe: uniform(0),
    uBulge: uniform(0),
    uSweep: uniform(0),
    uSweepPos: uniform(0.5),
    uSmear: uniform(new THREE.Vector2()),
    uBlurred: blurred,
  };
  const pulse = {
    uAmount: uniform(0),
    uPhase: uniform(0),
    uSign: uniform(1),
    uBeat: uniform(0),
    uBlurred: blurred,
  };
  const passes = new Map<string, ScreenPass>();
  const pass = (name: string, shader: ReturnType<typeof screenShader>, inputs: Inputs) => {
    const made = passes.get(name) ?? new ScreenPass(name, view, (pixel) => shader(pixel, inputs));
    passes.set(name, made);
    return made;
  };

  const soften = (amount: number, source: THREE.Texture) => {
    const { width, height } = renderer.picture;
    const w = Math.max(1, Math.round(width / 2));
    const h = Math.max(1, Math.round(height / 2));
    const across = pool.take(w, h, EIGHT_BIT);
    const down = pool.take(w, h, EIGHT_BIT);
    const quarter = pass("velocity blur", fourTaps, { uReach: reach });
    reach.value.set(1 / width, 1 / height);
    quarter.draw(renderer, source, down);
    for (const spread of [1.4, 3]) {
      const step = (amount * spread + 0.6) / w;
      reach.value.set(step, 0);
      quarter.draw(renderer, down.texture, across);
      reach.value.set(0, (step * w) / h);
      quarter.draw(renderer, across.texture, down);
    }
    blurred.value = down.texture;
    pool.give(across);
    return down;
  };

  const show = (shown: ScreenPass, source: THREE.Texture) => {
    shown.source.value = source;
    renderer.picture.pass(shown.quad);
  };

  const draw = (frame: VelocityFrame | null, base?: CameraOptics | null) => {
    const active = frame && frame.amount > 1e-3 ? frame : null;
    const amount = unit(active?.amount ?? 0);
    const phase = unit(active?.phase ?? 0);
    const beatIndex = Number.isFinite(active?.beatIndex) ? active!.beatIndex! : 0;
    const custom = active ? extra[active.effect] : undefined;
    const patch = custom?.({ ...active!, amount, phase, beatIndex }, base);
    const lensed = patch ? addOptics(base, patch) : base;
    const effect = active && !custom && isBeat(active.effect) ? active.effect : null;
    const before = renderer.getRenderTarget();

    if (hasOptics(lensed)) {
      lens.uBlur.value = unit(lensed.blur);
      lens.uExposure.value = unit(lensed.exposure);
      lens.uFringe.value = unit(lensed.fringe);
      lens.uBulge.value = clamp(lensed.bulge, -1, 1);
      lens.uSweep.value = unit(lensed.sweep);
      lens.uSweepPos.value = unit(lensed.sweepPos);
      lens.uSmear.value.set(
        clamp(lensed.smearX ?? 0, -1.5, 1.5),
        clamp(lensed.smearY ?? 0, -1.5, 1.5),
      );
      const { texture: source } = renderer.picture;
      blurred.value = source;
      const soft = lens.uBlur.value > 1e-3 ? soften(lens.uBlur.value, source) : null;
      show(pass("camera optics", optics, lens), source);
      if (soft) pool.give(soft);
    }
    if (effect) {
      pulse.uAmount.value = amount;
      pulse.uPhase.value = phase;
      pulse.uSign.value = beatIndex % 2 ? -1 : 1;
      pulse.uBeat.value = beatIndex;
      const { texture: source } = renderer.picture;
      blurred.value = source;
      const soft = effect === "blurShake" || effect === "fadeBlur" ? soften(amount, source) : null;
      show(pass(`beat ${effect}`, BEATS[effect], pulse), source);
      if (soft) pool.give(soft);
    }
    renderer.setRenderTarget(before);
    pool.endFrame();
  };
  const release = () => {
    blurred.value = emptyTexture();
    for (const made of passes.values()) made.source.value = emptyTexture();
    pool.dispose();
  };
  return Object.assign(draw, {
    effects: [...VELOCITY_EFFECTS, ...Object.keys(extra).filter((name) => !isBeat(name))],
    release,
    disposeVelocity: () => {
      release();
      for (const made of passes.values()) made.dispose();
      passes.clear();
    },
  });
}
