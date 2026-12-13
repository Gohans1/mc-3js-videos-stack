import { BlendFunction, Effect, EffectAttribute } from "postprocessing";
import * as THREE from "three";

export interface EyelidsEffectOptions {
  aspect?: number;
  open?: number;
  blur?: number;
  desaturate?: number;
  doubleVision?: number;
}

const EYELIDS_FRAG = `
uniform float uOpen;
uniform float uAspect;
uniform float uBlur;
uniform float uDesaturate;
uniform float uDoubleVision;

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float o = clamp(uOpen, 0.0, 1.0);
  if (o >= 0.999) {
    outputColor = inputColor;
    return;
  }

  vec2 p = uv - 0.5;
  p.x *= max(uAspect, 0.001);

  vec3 base = inputColor.rgb;
  float blurAmp = (1.0 - o) * clamp(uBlur, 0.0, 1.0) * 0.005;
  if (blurAmp > 0.0001) {
    vec3 s0 = texture2D(inputBuffer, clamp(uv + vec2(blurAmp, blurAmp), 0.0, 1.0)).rgb;
    vec3 s1 = texture2D(inputBuffer, clamp(uv + vec2(-blurAmp, blurAmp), 0.0, 1.0)).rgb;
    vec3 s2 = texture2D(inputBuffer, clamp(uv + vec2(blurAmp, -blurAmp), 0.0, 1.0)).rgb;
    vec3 s3 = texture2D(inputBuffer, clamp(uv + vec2(-blurAmp, -blurAmp), 0.0, 1.0)).rgb;
    base = (base + s0 + s1 + s2 + s3) * 0.2;
  }

  float dv = clamp(uDoubleVision, 0.0, 1.0);
  float split = (1.0 - o) * 0.016 * dv;
  vec3 ghost = texture2D(inputBuffer, clamp(uv + vec2(split, split * 0.4), 0.0, 1.0)).rgb;
  vec3 c = mix(base, ghost, 0.42 * (1.0 - o) * dv);

  float h = o * 0.62;
  float w = 0.22 + 0.5 * o;
  float edge = h * (1.0 - pow(clamp(abs(p.x) / w, 0.0, 1.0), 2.2));
  float soft = 0.02 + 0.06 * (1.0 - o);
  float lid = smoothstep(edge - soft, edge, abs(p.y + 0.02 * (1.0 - o)));

  float r = length(p * vec2(1.0, 0.9));
  float tunnel = smoothstep(0.18 + 0.4 * o, 0.62 + 0.3 * o, r);
  float grey = dot(c, vec3(0.299, 0.587, 0.114));
  float desat = clamp((1.0 - o) * clamp(uDesaturate, 0.0, 1.0) + 0.3 * tunnel, 0.0, 1.0);
  c = mix(c, vec3(grey) * vec3(1.05, 0.95, 0.92), desat);
  c *= 1.0 - 0.85 * tunnel;

  outputColor = vec4(c * (1.0 - lid), inputColor.a);
}
`;

const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);

const positiveAspect = (v: number | undefined): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 16 / 9;

export class EyelidsEffect extends Effect {
  constructor(opts: EyelidsEffectOptions = {}) {
    super("EyelidsEffect", EYELIDS_FRAG, {
      blendFunction: BlendFunction.SRC,
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, THREE.Uniform<number>>([
        ["uOpen", new THREE.Uniform(clamp01(opts.open ?? 1))],
        ["uAspect", new THREE.Uniform(positiveAspect(opts.aspect))],
        ["uBlur", new THREE.Uniform(clamp01(opts.blur ?? 0.5))],
        ["uDesaturate", new THREE.Uniform(clamp01(opts.desaturate ?? 0.55))],
        ["uDoubleVision", new THREE.Uniform(clamp01(opts.doubleVision ?? 1))],
      ]),
    });
  }

  setOpen(open: number): void {
    const u = this.uniforms.get("uOpen");
    if (u && Number.isFinite(open)) u.value = clamp01(open);
  }

  setAspect(aspect: number): void {
    const u = this.uniforms.get("uAspect");
    if (u && Number.isFinite(aspect) && aspect > 0) u.value = aspect;
  }

  setState(state: Partial<Required<EyelidsEffectOptions>>): void {
    if (state.open !== undefined) this.setOpen(state.open);
    if (state.aspect !== undefined) this.setAspect(state.aspect);
    if (state.blur !== undefined && Number.isFinite(state.blur)) {
      this.uniforms.get("uBlur")!.value = clamp01(state.blur);
    }
    if (state.desaturate !== undefined && Number.isFinite(state.desaturate)) {
      this.uniforms.get("uDesaturate")!.value = clamp01(state.desaturate);
    }
    if (state.doubleVision !== undefined && Number.isFinite(state.doubleVision)) {
      this.uniforms.get("uDoubleVision")!.value = clamp01(state.doubleVision);
    }
  }
}

export interface EyelidsEffectHandle {
  effect: Effect;
  setOpen: (open: number) => void;
  setAspect: (aspect: number) => void;
  setState: (state: Partial<Required<EyelidsEffectOptions>>) => void;
  dispose: () => void;
}

export function createEyelidsEffect(opts: EyelidsEffectOptions = {}): EyelidsEffectHandle {
  const effect = new EyelidsEffect(opts);
  let disposed = false;
  return {
    effect,
    setOpen: (open) => effect.setOpen(open),
    setAspect: (aspect) => effect.setAspect(aspect),
    setState: (state) => effect.setState(state),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      effect.dispose();
    },
  };
}
