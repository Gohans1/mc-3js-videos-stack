import { blurPx, dofParams } from "film-kit/lens";
import {
  BlendFunction,
  DepthOfFieldEffect,
  Effect,
  EffectAttribute,
  type EffectComposer,
  EffectPass,
  KernelSize,
} from "postprocessing";
import { type Camera, Uniform } from "three";

export { blurPx };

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
  blendFunction?: BlendFunction;
}

const clampBokeh = (v: number | undefined, lo: number, hi: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

const CINEMA_BOKEH_FRAG = `
uniform float uFocusDistance;
uniform float uFocalLengthMm;
uniform float uFStop;
uniform float uSensorHeightMm;
uniform float uBlades;
uniform float uAnamorphicRatio;
uniform float uCatsEye;
uniform float uMaxBlur;
uniform float uBokehGain;
uniform float uHighlightThreshold;
uniform float uSampleRings;

float cinemaCoc(float viewDist) {
  if (uFStop <= 0.0) return 0.0;
  float f = uFocalLengthMm * 0.001;
  float s = max(uFocusDistance, f + 0.05);
  float aperture = f / max(uFStop, 0.5);
  float cocMeters = abs(aperture * (f * (s - viewDist)) / max(viewDist * (s - f), 1e-4));
  float cocNorm = cocMeters / max(uSensorHeightMm * 0.001, 0.001);
  return clamp(cocNorm, 0.0, uMaxBlur);
}

float polygonRadius(float angle, float blades) {
  if (blades < 3.0) return 1.0;
  float seg = 6.2831853 / blades;
  float local = mod(angle + seg * 0.5, seg) - seg * 0.5;
  return cos(3.14159265 / blades) / max(cos(local), 0.15);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  if (uFStop <= 0.0 || uMaxBlur <= 0.0) {
    outputColor = inputColor;
    return;
  }

  float rawDepth = readDepth(uv);
  float centerDist = abs(getViewZ(rawDepth));
  float centerCoc = cinemaCoc(centerDist);
  if (centerCoc < 0.0004) {
    outputColor = inputColor;
    return;
  }

  vec2 vigVec = (uv - 0.5) * 2.0;
  float vigR = length(vigVec);
  vec2 vigDir = vigR > 1e-4 ? vigVec / vigR : vec2(0.0);

  int rings = int(clamp(uSampleRings, 2.0, 5.0));
  vec3 accum = max(inputColor.rgb, vec3(0.0));
  float weightSum = 1.0;

  for (int r = 1; r <= 5; r++) {
    if (r > rings) break;
    float frac = float(r) / float(rings);
    int samples = r * 6;
    for (int j = 0; j < 30; j++) {
      if (j >= samples) break;
      float theta = (float(j) + 0.5 * float(r)) * (6.2831853 / float(samples));
      float poly = polygonRadius(theta, uBlades);
      vec2 disk = vec2(cos(theta), sin(theta)) * (frac * poly);

      if (uCatsEye > 0.0 && vigR > 0.05) {
        vec2 shifted = disk - vigDir * (vigR * uCatsEye * 0.75);
        if (length(shifted) > 1.05) continue;
      }

      vec2 offset = vec2(disk.x / max(aspect, 0.1), disk.y * max(uAnamorphicRatio, 0.25)) * centerCoc;
      vec2 sUv = clamp(uv + offset, vec2(0.001), vec2(0.999));
      float sDepth = readDepth(sUv);
      float sDist = abs(getViewZ(sDepth));
      float sCoc = cinemaCoc(sDist);
      float bleedGate = sDist >= centerDist - 0.15 ? 1.0 : clamp(sCoc / max(centerCoc, 1e-4), 0.0, 1.0);
      vec3 sCol = max(texture2D(inputBuffer, sUv).rgb, vec3(0.0));
      float lum = dot(sCol, vec3(0.2126, 0.7152, 0.0722));
      float hiWeight = 1.0 + smoothstep(uHighlightThreshold, uHighlightThreshold + 1.5, lum) * uBokehGain;
      float w = bleedGate * hiWeight;
      accum += sCol * w;
      weightSum += w;
    }
  }

  outputColor = vec4(accum / max(weightSum, 1e-4), inputColor.a);
}
`;

export class CinemaBokehEffect extends Effect {
  constructor(opts: CinemaBokehOptions = {}) {
    super("CinemaBokehEffect", CINEMA_BOKEH_FRAG, {
      blendFunction: opts.blendFunction ?? BlendFunction.SRC,
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, Uniform<number>>([
        ["uFocusDistance", new Uniform(clampBokeh(opts.focusDistance, 0.1, 1000, 4))],
        ["uFocalLengthMm", new Uniform(clampBokeh(opts.focalLength, 8, 600, 50))],
        ["uFStop", new Uniform(clampBokeh(opts.fStop, 0, 32, 2.0))],
        ["uSensorHeightMm", new Uniform(clampBokeh(opts.sensorHeight, 4, 70, 24))],
        ["uBlades", new Uniform(Math.round(clampBokeh(opts.blades, 0, 12, 7)))],
        ["uAnamorphicRatio", new Uniform(clampBokeh(opts.anamorphicRatio, 0.5, 3, 1))],
        ["uCatsEye", new Uniform(clampBokeh(opts.catsEye, 0, 1, 0.35))],
        ["uMaxBlur", new Uniform(clampBokeh(opts.maxBlur, 0, 0.08, 0.028))],
        ["uBokehGain", new Uniform(clampBokeh(opts.bokehGain, 0, 8, 1.8))],
        ["uHighlightThreshold", new Uniform(clampBokeh(opts.highlightThreshold, 0, 16, 1.2))],
        ["uSampleRings", new Uniform(Math.round(clampBokeh(opts.sampleRings, 2, 5, 3)))],
      ]),
    });
  }

  get focusDistance(): number {
    return this.uniforms.get("uFocusDistance")!.value as number;
  }

  set focusDistance(v: number) {
    this.uniforms.get("uFocusDistance")!.value = clampBokeh(v, 0.1, 1000, this.focusDistance);
  }

  get focalLength(): number {
    return this.uniforms.get("uFocalLengthMm")!.value as number;
  }

  set focalLength(v: number) {
    this.uniforms.get("uFocalLengthMm")!.value = clampBokeh(v, 8, 600, this.focalLength);
  }

  get fStop(): number {
    return this.uniforms.get("uFStop")!.value as number;
  }

  set fStop(v: number) {
    this.uniforms.get("uFStop")!.value = clampBokeh(v, 0, 32, this.fStop);
  }

  get blades(): number {
    return this.uniforms.get("uBlades")!.value as number;
  }

  set blades(v: number) {
    this.uniforms.get("uBlades")!.value = Math.round(clampBokeh(v, 0, 12, this.blades));
  }

  get anamorphicRatio(): number {
    return this.uniforms.get("uAnamorphicRatio")!.value as number;
  }

  set anamorphicRatio(v: number) {
    this.uniforms.get("uAnamorphicRatio")!.value = clampBokeh(v, 0.5, 3, this.anamorphicRatio);
  }

  get catsEye(): number {
    return this.uniforms.get("uCatsEye")!.value as number;
  }

  set catsEye(v: number) {
    this.uniforms.get("uCatsEye")!.value = clampBokeh(v, 0, 1, this.catsEye);
  }

  updateParams(opts: CinemaBokehOptions): void {
    if (opts.focusDistance !== undefined) this.focusDistance = opts.focusDistance;
    if (opts.focalLength !== undefined) this.focalLength = opts.focalLength;
    if (opts.fStop !== undefined) this.fStop = opts.fStop;
    if (opts.sensorHeight !== undefined) {
      this.uniforms.get("uSensorHeightMm")!.value = clampBokeh(opts.sensorHeight, 4, 70, 24);
    }
    if (opts.blades !== undefined) this.blades = opts.blades;
    if (opts.anamorphicRatio !== undefined) this.anamorphicRatio = opts.anamorphicRatio;
    if (opts.catsEye !== undefined) this.catsEye = opts.catsEye;
    if (opts.maxBlur !== undefined) {
      this.uniforms.get("uMaxBlur")!.value = clampBokeh(opts.maxBlur, 0, 0.08, 0.028);
    }
    if (opts.bokehGain !== undefined) {
      this.uniforms.get("uBokehGain")!.value = clampBokeh(opts.bokehGain, 0, 8, 1.8);
    }
    if (opts.highlightThreshold !== undefined) {
      this.uniforms.get("uHighlightThreshold")!.value = clampBokeh(
        opts.highlightThreshold,
        0,
        16,
        1.2,
      );
    }
    if (opts.sampleRings !== undefined) {
      this.uniforms.get("uSampleRings")!.value = Math.round(
        clampBokeh(opts.sampleRings, 2, 5, 3),
      );
    }
  }
}

export type DofUpdate = {
  fstop?: number;
  focusDistance?: number;
  mm?: number;
  widthPx?: number;
  heightPx?: number;
};

export function makeDof(
  composer: EffectComposer,
  camera: Camera,
  { draft = false }: { draft?: boolean } = {},
) {
  const effect = new DepthOfFieldEffect(camera, {
    focusDistance: 3,
    focusRange: 2,
    bokehScale: 0,
    resolutionScale: draft ? 0.35 : 0.5,
  });
  effect.target = null;
  // the near CoC is blurred so a soft foreground's edge spreads over what is behind it, then scaled by the blur's radius
  // (bokehScale, up to 48 px): a wider kernel let a table's edge swallow the subject standing on it
  effect.blurPass.kernelSize = KernelSize.VERY_SMALL;
  const pass = new EffectPass(camera, effect);
  composer.addPass(pass);
  pass.enabled = false;

  let lastW = 1;
  let lastH = 1;
  let targetsAllocated = true;

  type DofInternals = {
    renderTarget: { setSize: (w: number, h: number) => void; dispose: () => void };
    renderTargetMasked: { setSize: (w: number, h: number) => void; dispose: () => void };
    renderTargetNear: { setSize: (w: number, h: number) => void; dispose: () => void };
    renderTargetFar: { setSize: (w: number, h: number) => void; dispose: () => void };
    renderTargetCoC: { setSize: (w: number, h: number) => void; dispose: () => void };
    renderTargetCoCBlurred: { setSize: (w: number, h: number) => void; dispose: () => void };
    blurPass: {
      renderTargetA?: { setSize: (w: number, h: number) => void; dispose: () => void };
      renderTargetB?: { setSize: (w: number, h: number) => void; dispose: () => void };
      setSize: (w: number, h: number) => void;
    };
    bokehNearBasePass?: { fullscreenMaterial?: { setSize?: (w: number, h: number) => void } };
    bokehNearFillPass?: { fullscreenMaterial?: { setSize?: (w: number, h: number) => void } };
    bokehFarBasePass?: { fullscreenMaterial?: { setSize?: (w: number, h: number) => void } };
    bokehFarFillPass?: { fullscreenMaterial?: { setSize?: (w: number, h: number) => void } };
  };
  const internals = effect as unknown as DofInternals;
  const baseSetSize = effect.setSize.bind(effect);

  const releaseTargets = () => {
    if (!targetsAllocated) return;
    targetsAllocated = false;
    const rts = [
      internals.renderTarget,
      internals.renderTargetMasked,
      internals.renderTargetNear,
      internals.renderTargetFar,
      internals.renderTargetCoC,
      internals.renderTargetCoCBlurred,
      internals.blurPass?.renderTargetA,
      internals.blurPass?.renderTargetB,
    ];
    for (const rt of rts) {
      if (!rt) continue;
      rt.setSize(1, 1);
      rt.dispose();
    }
  };

  const initialRes = effect.resolution;
  if (initialRes.baseWidth > 1 || initialRes.baseHeight > 1) {
    lastW = Math.max(1, Math.floor(initialRes.baseWidth));
    lastH = Math.max(1, Math.floor(initialRes.baseHeight));
  }
  releaseTargets();

  effect.setSize = (width: number, height: number) => {
    lastW = Math.max(1, Math.floor(width));
    lastH = Math.max(1, Math.floor(height));
    if (pass.enabled) {
      baseSetSize(lastW, lastH);
      targetsAllocated = true;
    } else {
      internals.bokehNearBasePass?.fullscreenMaterial?.setSize?.(lastW, lastH);
      internals.bokehNearFillPass?.fullscreenMaterial?.setSize?.(lastW, lastH);
      internals.bokehFarBasePass?.fullscreenMaterial?.setSize?.(lastW, lastH);
      internals.bokehFarFillPass?.fullscreenMaterial?.setSize?.(lastW, lastH);
    }
  };

  let lastCamera: Camera | null = camera;
  let lastNear = (camera as { near?: number }).near;
  let lastFar = (camera as { far?: number }).far;

  const update = ({ fstop = 0, focusDistance = 3, mm = 50, widthPx, heightPx }: DofUpdate = {}) => {
    if (!(fstop > 0) || !Number.isFinite(fstop)) {
      effect.bokehScale = 0;
      pass.enabled = false;
      releaseTargets();
      return false;
    }
    const p = dofParams({ mm, fstop, focus: focusDistance, widthPx, heightPx });
    // the CoC shader shares the camera's matrices but copied its near and far once, at construction; a rig that sets them
    // per frame (projectCamera) would otherwise have every depth read back at the wrong distance and blur the focus plane
    const activeCamera = (effect as unknown as { camera?: Camera }).camera ?? camera;
    const camNear = (activeCamera as { near?: number }).near;
    const camFar = (activeCamera as { far?: number }).far;
    if (activeCamera !== lastCamera || camNear !== lastNear || camFar !== lastFar) {
      effect.cocMaterial.adoptCameraSettings(activeCamera);
      lastCamera = activeCamera;
      lastNear = camNear;
      lastFar = camFar;
    }
    effect.cocMaterial.focusDistance = p.focusDistance;
    effect.cocMaterial.focusRange = p.focusRange;
    effect.bokehScale = p.bokehScale;
    const enabled = p.bokehScale > 1e-4;
    pass.enabled = enabled;
    if (enabled) {
      if (!targetsAllocated) {
        baseSetSize(lastW, lastH);
        targetsAllocated = true;
      }
    } else {
      releaseTargets();
    }
    return enabled;
  };

  const dispose = () => {
    releaseTargets();
    effect.setSize = baseSetSize;
    effect.dispose();
    pass.dispose();
  };

  return { pass, effect, update, dispose };
}
