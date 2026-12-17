import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

import type { CameraOptics } from "./animate-meta";
import { type CustomVelocityHandler, VELOCITY_EFFECTS, type VelocityFrame } from "./velocity-meta";

export * from "./velocity-meta";

const BUILTIN_MODES: Record<string, number> = {
  blurShake: 1,
  fadeBlur: 2,
  retroZoom: 3,
  flash: 4,
  rainbow: 5,
  hitPunch: 6,
  fringeBeat: 7,
  shutterStreak: 8,
};

const hasOptics = (o?: CameraOptics | null): o is CameraOptics =>
  !!o &&
  (o.blur > 1e-3 ||
    o.exposure > 1e-3 ||
    o.fringe > 1e-3 ||
    Math.abs(o.bulge) > 1e-3 ||
    o.sweep > 1e-3 ||
    Math.hypot(o.smearX ?? 0, o.smearY ?? 0) > 1e-3);

const VERT =
  "varying vec2 uvOut; void main() { uvOut = uv; gl_Position = vec4(position.xy, 0., 1.); }";

export function makeVelocity(
  renderer: THREE.WebGLRenderer,
  extra?: Record<string, CustomVelocityHandler>,
) {
  const size = new THREE.Vector2(1, 1);
  const targetOpts = {
    depthBuffer: false,
    stencilBuffer: false,
    type: THREE.UnsignedByteType,
    colorSpace: THREE.NoColorSpace,
  };
  let source: THREE.FramebufferTexture | null = null;
  let blurA: THREE.WebGLRenderTarget | null = null;
  let blurB: THREE.WebGLRenderTarget | null = null;
  let composed: THREE.WebGLRenderTarget | null = null;
  const quad = new FullScreenQuad();

  const downMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      tex: { value: null },
      texel: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: VERT,
    fragmentShader: `
      uniform sampler2D tex;
      uniform vec2 texel;
      varying vec2 uvOut;
      void main() {
        vec4 c = texture2D(tex, uvOut + vec2(-texel.x, -texel.y))
               + texture2D(tex, uvOut + vec2( texel.x, -texel.y))
               + texture2D(tex, uvOut + vec2(-texel.x,  texel.y))
               + texture2D(tex, uvOut + vec2( texel.x,  texel.y));
        gl_FragColor = c * .25;
      }`,
  });

  const blurMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { tex: { value: null }, offset: { value: new THREE.Vector2() } },
    vertexShader: VERT,
    fragmentShader: `
      uniform sampler2D tex;
      uniform vec2 offset;
      varying vec2 uvOut;
      void main() {
        vec4 c = texture2D(tex, uvOut + offset)
               + texture2D(tex, uvOut - offset)
               + texture2D(tex, uvOut + vec2(offset.x, -offset.y))
               + texture2D(tex, uvOut + vec2(-offset.x, offset.y));
        gl_FragColor = c * .25;
      }`,
  });

  const material = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      baseTex: { value: null },
      blurTex: { value: null },
      mode: { value: 0 },
      amount: { value: 0 },
      phase: { value: 0 },
      sign: { value: 1 },
      flash: { value: new THREE.Vector2() },
      chroma: { value: new THREE.Vector2() },
    },
    vertexShader: VERT,
    fragmentShader: `
      uniform sampler2D baseTex, blurTex;
      uniform int mode;
      uniform float amount, phase, sign;
      uniform vec2 flash, chroma;
      varying vec2 uvOut;
      vec2 clampUv(vec2 p) { return clamp(p, vec2(.001), vec2(.999)); }
      void main() {
        float w = clamp(amount, 0., 1.);
        if (mode == 1) {
          float env = (1. - phase) * (1. - phase) * w;
          vec2 shift = vec2(sin(phase * 38.) * .018 * sign, cos(phase * 51.) * .011) * env;
          vec2 p = clampUv(.5 + (uvOut - .5 + shift) / (1. + .045 * env));
          gl_FragColor = mix(texture2D(baseTex, p), texture2D(blurTex, p), clamp(env * .92, 0., 1.));
          return;
        }
        if (mode == 2) {
          float env = sin(phase * 3.14159265) * w;
          vec4 col = mix(texture2D(baseTex, uvOut), texture2D(blurTex, uvOut), clamp(env * .9, 0., 1.));
          gl_FragColor = vec4(col.rgb * (1. - .38 * env), col.a);
          return;
        }
        if (mode == 4) {
          vec3 col = texture2D(baseTex, uvOut).rgb + flash.x;
          gl_FragColor = vec4(clamp((col - .5) * (1. + flash.y) + .5, 0., 1.), 1.);
          return;
        }
        if (mode == 5) {
          vec3 col = vec3(
            texture2D(baseTex, clampUv(uvOut + chroma)).r,
            texture2D(baseTex, uvOut).g,
            texture2D(baseTex, clampUv(uvOut - chroma)).b);
          gl_FragColor = vec4(col, 1.);
          return;
        }
        if (mode == 6) {
          float pulse = phase < .18 ? (phase / .18) : pow(max(0., 1. - (phase - .18) / .82), 1.8);
          float z = pow(1.095, pulse * w);
          vec2 p = clampUv(.5 + (uvOut - .5) / z);
          vec4 base = texture2D(baseTex, p);
          vec3 crisp = clamp((base.rgb - .5) * (1. + .22 * pulse * w) + .5 + vec3(.04 * pulse * w), 0., 1.);
          gl_FragColor = vec4(crisp, base.a);
          return;
        }
        if (mode == 7) {
          float env = pow(1. - phase, 1.8) * w;
          vec2 d = uvOut - .5;
          float edge = clamp(dot(d, d) * 3.2, 0., 1.);
          vec2 split = (d * .065 + vec2(.008 * sign, .003)) * env * edge;
          vec3 col = vec3(
            texture2D(baseTex, clampUv(uvOut + split)).r,
            texture2D(baseTex, uvOut).g,
            texture2D(baseTex, clampUv(uvOut - split)).b);
          gl_FragColor = vec4(col, 1.);
          return;
        }
        if (mode == 8) {
          float env = pow(1. - phase, 1.5) * w;
          vec2 dir = normalize(vec2(1., .24 * sign)) * (.022 * env);
          vec4 acc = (texture2D(baseTex, clampUv(uvOut - dir * 1.5))
                    + texture2D(baseTex, clampUv(uvOut - dir * 0.5))
                    + texture2D(baseTex, clampUv(uvOut + dir * 0.5))
                    + texture2D(baseTex, clampUv(uvOut + dir * 1.5))) * .25;
          gl_FragColor = vec4(clamp(acc.rgb * (1. + .12 * env), 0., 1.), acc.a);
          return;
        }
        float z = 1. + .16 * pow(1. - phase, 1.35) * w;
        vec2 d = (uvOut - .5) / z;
        vec2 shift = d * (.04 * w * (1. - phase));
        vec4 r = texture2D(baseTex, clampUv(.5 + d + shift));
        vec4 g = texture2D(baseTex, clampUv(.5 + d));
        vec4 b = texture2D(baseTex, clampUv(.5 + d - shift));
        vec3 col = vec3(r.r, g.g, b.b) + vec3(.08, .05, .01) * w * (1. - phase);
        gl_FragColor = vec4(clamp(col, 0., 1.), g.a);
      }`,
  });

  const opticsMaterial = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      baseTex: { value: null },
      blurTex: { value: null },
      blur: { value: 0 },
      exposure: { value: 0 },
      fringe: { value: 0 },
      bulge: { value: 0 },
      sweep: { value: 0 },
      sweepPos: { value: 0.5 },
      uSmear: { value: new THREE.Vector2() },
    },
    vertexShader: VERT,
    fragmentShader: `
      uniform sampler2D baseTex, blurTex;
      uniform float blur, exposure, fringe, bulge, sweep, sweepPos;
      uniform vec2 uSmear;
      varying vec2 uvOut;
      vec2 clampUv(vec2 p) { return clamp(p, vec2(.001), vec2(.999)); }
      vec4 sampleTap(vec2 p, float bMix) {
        vec2 u = clampUv(p);
        return bMix > 0.001 ? mix(texture2D(baseTex, u), texture2D(blurTex, u), bMix) : texture2D(baseTex, u);
      }
      vec4 sampleMix(vec2 p, float bMix) {
        vec4 base = sampleTap(p, bMix);
        if (length(uSmear) > 0.001) {
          vec2 stepUv = uSmear * 0.024;
          base = (sampleTap(p - stepUv * 1.5, bMix)
                + sampleTap(p - stepUv * 0.5, bMix)
                + sampleTap(p + stepUv * 0.5, bMix)
                + sampleTap(p + stepUv * 1.5, bMix)) * 0.25;
        }
        return base;
      }
      void main() {
        vec2 d = uvOut - 0.5;
        float r2 = dot(d, d);
        vec2 warped = 0.5 + d * (1.0 + bulge * r2 * 1.65) / max(0.35, 1.0 + bulge * 0.28);
        float bMix = clamp(blur * 1.15, 0.0, 1.0);
        vec2 shift = (d * 0.032 + vec2(0.009, 0.002)) * fringe;
        vec4 cr = sampleMix(warped + shift, bMix);
        vec4 cg = sampleMix(warped, bMix);
        vec4 cb = sampleMix(warped - shift, bMix);
        vec3 col = vec3(cr.r, cg.g, cb.b);
        if (exposure > 0.001) {
          col = col * (1.0 + exposure * 1.35) + vec3(exposure * exposure * 0.88);
        }
        if (sweep > 0.001) {
          float diag = (warped.x * 0.72 + (1.0 - warped.y) * 0.52);
          float band = exp(-pow((diag - sweepPos * 1.24) * 5.2, 2.0));
          col += vec3(1.0, 0.97, 0.9) * (band * sweep * 0.65);
        }
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), cg.a);
      }`,
  });

  const releaseTargets = () => {
    source?.dispose();
    source = null;
    blurA?.dispose();
    blurA = null;
    blurB?.dispose();
    blurB = null;
    composed?.dispose();
    composed = null;
    downMaterial.uniforms.tex.value = null;
    blurMaterial.uniforms.tex.value = null;
    material.uniforms.baseTex.value = null;
    material.uniforms.blurTex.value = null;
    opticsMaterial.uniforms.baseTex.value = null;
    opticsMaterial.uniforms.blurTex.value = null;
  };

  const ensureSource = (): THREE.FramebufferTexture => {
    renderer.getDrawingBufferSize(size);
    const w = Math.max(1, Math.floor(size.x));
    const h = Math.max(1, Math.floor(size.y));
    if (!source) {
      source = new THREE.FramebufferTexture(w, h);
      source.colorSpace = THREE.NoColorSpace;
      source.minFilter = THREE.LinearFilter;
      source.magFilter = THREE.LinearFilter;
    } else if (source.image.width !== w || source.image.height !== h) {
      source.dispose();
      source.image.width = w;
      source.image.height = h;
      source.needsUpdate = true;
    }
    return source;
  };

  const ensureBlurTargets = () => {
    const w = Math.max(1, Math.round(size.x / 2));
    const h = Math.max(1, Math.round(size.y / 2));
    if (!blurA) blurA = new THREE.WebGLRenderTarget(w, h, targetOpts);
    else if (blurA.width !== w || blurA.height !== h) blurA.setSize(w, h);
    if (!blurB) blurB = new THREE.WebGLRenderTarget(w, h, targetOpts);
    else if (blurB.width !== w || blurB.height !== h) blurB.setSize(w, h);
    return { blurA, blurB };
  };

  const ensureComposed = (): THREE.WebGLRenderTarget => {
    const w = Math.max(1, Math.floor(size.x));
    const h = Math.max(1, Math.floor(size.y));
    if (!composed) composed = new THREE.WebGLRenderTarget(w, h, targetOpts);
    else if (composed.width !== w || composed.height !== h) composed.setSize(w, h);
    return composed;
  };

  const blur = (amount: number, input: THREE.Texture) => {
    const { blurA: bA, blurB: bB } = ensureBlurTargets();
    downMaterial.uniforms.tex.value = input;
    downMaterial.uniforms.texel.value.set(1 / Math.max(1, size.x), 1 / Math.max(1, size.y));
    quad.material = downMaterial;
    renderer.setRenderTarget(bA);
    quad.render(renderer);
    const w = Math.max(1, bA.width),
      h = Math.max(1, bA.height);
    quad.material = blurMaterial;
    for (let i = 0; i < 2; i++) {
      const step = (amount * (1.4 + i * 1.6) + 0.6) / w;
      blurMaterial.uniforms.tex.value = bA.texture;
      blurMaterial.uniforms.offset.value.set(step, 0);
      renderer.setRenderTarget(bB);
      quad.render(renderer);
      blurMaterial.uniforms.tex.value = bB.texture;
      blurMaterial.uniforms.offset.value.set(0, step * (w / h));
      renderer.setRenderTarget(bA);
      quad.render(renderer);
    }
  };

  const drawOptics = (
    target: THREE.WebGLRenderTarget | null,
    opts: CameraOptics,
    src: THREE.FramebufferTexture,
  ) => {
    const u = opticsMaterial.uniforms;
    u.baseTex.value = src;
    u.blurTex.value = blurA?.texture ?? src;
    u.exposure.value = Math.min(1, Math.max(0, opts.exposure));
    u.fringe.value = Math.min(1, Math.max(0, opts.fringe));
    u.bulge.value = Math.min(1, Math.max(-1, opts.bulge));
    u.sweep.value = Math.min(1, Math.max(0, opts.sweep));
    u.sweepPos.value = Math.min(1, Math.max(0, opts.sweepPos));
    u.uSmear.value.set(
      Math.min(1.5, Math.max(-1.5, opts.smearX ?? 0)),
      Math.min(1.5, Math.max(-1.5, opts.smearY ?? 0)),
    );
    quad.material = opticsMaterial;
    renderer.setRenderTarget(target);
    quad.render(renderer);
  };

  const drawVelocity = (
    frame: VelocityFrame,
    mode: number,
    base: THREE.Texture,
    w: number,
    p: number,
  ) => {
    const u = material.uniforms;
    const bi = Number.isFinite(frame.beatIndex) ? (frame.beatIndex as number) : 0;
    u.baseTex.value = base;
    u.mode.value = mode;
    u.amount.value = w;
    u.phase.value = p;
    u.sign.value = bi % 2 ? -1 : 1;
    u.blurTex.value = blurA?.texture ?? base;
    if (mode === 4) {
      const env = (1 - p) * (1 - p) * w;
      u.flash.value.set(0.46 * env, 0.18 * env);
    } else if (mode === 5) {
      const angle = bi * 1.7 + p * 6.2831853,
        radius = 0.012 * Math.sin(p * Math.PI) * w;
      u.chroma.value.set(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    quad.material = material;
    renderer.setRenderTarget(null);
    quad.render(renderer);
  };

  const draw = (frame: VelocityFrame | null, optics?: CameraOptics | null) => {
    const activeFrame = frame && frame.amount > 1e-3 ? frame : null;
    const customFn = activeFrame ? extra?.[activeFrame.effect] : undefined;
    let effOptics: CameraOptics | null | undefined = optics;
    if (activeFrame && customFn) {
      const cw = Math.min(1, Math.max(0, activeFrame.amount));
      const cp = Math.min(1, Math.max(0, activeFrame.phase));
      const cbi = Number.isFinite(activeFrame.beatIndex) ? (activeFrame.beatIndex as number) : 0;
      const patch = customFn({ ...activeFrame, amount: cw, phase: cp, beatIndex: cbi }, optics);
      if (patch) {
        effOptics = {
          blur: (optics?.blur ?? 0) + (patch.blur ?? 0),
          exposure: (optics?.exposure ?? 0) + (patch.exposure ?? 0),
          fringe: (optics?.fringe ?? 0) + (patch.fringe ?? 0),
          bulge: (optics?.bulge ?? 0) + (patch.bulge ?? 0),
          sweep: Math.max(optics?.sweep ?? 0, patch.sweep ?? 0),
          sweepPos: patch.sweepPos ?? optics?.sweepPos ?? 0.5,
          smearX: (optics?.smearX ?? 0) + (patch.smearX ?? 0),
          smearY: (optics?.smearY ?? 0) + (patch.smearY ?? 0),
        };
      }
    }
    const builtinMode = activeFrame && !customFn ? BUILTIN_MODES[activeFrame.effect] : undefined;
    const runVel = builtinMode !== undefined;
    const runOpt = hasOptics(effOptics);
    if (!runVel && !runOpt) {
      releaseTargets();
      return;
    }
    const src = ensureSource();
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    try {
      renderer.setRenderTarget(null);
      renderer.copyFramebufferToTexture(src);
      const w = runVel && activeFrame ? Math.min(1, Math.max(0, activeFrame.amount)) : 0;
      const p = runVel && activeFrame ? Math.min(1, Math.max(0, activeFrame.phase)) : 0;
      const velBlur = runVel && (builtinMode === 1 || builtinMode === 2) ? w : 0;
      const lensBlur = runOpt ? Math.min(1, Math.max(0, effOptics!.blur)) : 0;
      if (runOpt) {
        opticsMaterial.uniforms.blur.value = lensBlur;
        if (lensBlur > 1e-3) blur(lensBlur, src);
      }
      if (runVel && activeFrame) {
        if (runOpt) {
          const comp = ensureComposed();
          drawOptics(comp, effOptics!, src);
          if (velBlur > 1e-3) blur(velBlur, comp.texture);
          drawVelocity(activeFrame, builtinMode, comp.texture, w, p);
        } else {
          if (velBlur > 1e-3) blur(velBlur, src);
          drawVelocity(activeFrame, builtinMode, src, w, p);
        }
      } else {
        drawOptics(null, effOptics!, src);
      }
    } finally {
      renderer.setRenderTarget(null);
      renderer.autoClear = auto;
    }
  };
  draw.effects = [
    ...VELOCITY_EFFECTS,
    ...Object.keys(extra ?? {}).filter((k) => !(k in BUILTIN_MODES)),
  ];
  draw.release = releaseTargets;
  draw.disposeVelocity = () => {
    releaseTargets();
    downMaterial.dispose();
    blurMaterial.dispose();
    material.dispose();
    opticsMaterial.dispose();
    quad.dispose();
  };
  return draw;
}
