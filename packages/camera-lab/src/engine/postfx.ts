import { mmOf } from "film-kit/lens";
import * as THREE from "three";

const SENSOR_HEIGHT_MM = 20.25;
const ASPECT_16_9 = 16 / 9;

export interface CocParams {
  active: boolean;
  cocScale: number;
  maxRadiusUv: number;
  dofStrength: number;
  pxRadiusInf: number;
}

export const computeCocParams = (
  fovDeg: number,
  focusDist: number,
  fstop: number,
  heightPx: number,
  maxRadiusPx = 18,
): CocParams => {
  if (!(fstop > 0) || !Number.isFinite(fstop) || fstop > 3.5) {
    return { active: false, cocScale: 0, maxRadiusUv: 0, dofStrength: 0, pxRadiusInf: 0 };
  }
  const safeH = Math.max(360, heightPx);
  const mm = mmOf(THREE.MathUtils.clamp(fovDeg, 6, 110), ASPECT_16_9);
  const focus = Math.max(0.25, focusDist);
  const cocInfMm = (mm * mm) / (fstop * Math.max(10, focus * 1000 - mm));
  const pxRadiusInf = ((cocInfMm / SENSOR_HEIGHT_MM) * safeH) * 0.5;
  const active = pxRadiusInf >= 2.2;
  if (!active) {
    return { active: false, cocScale: 0, maxRadiusUv: 0, dofStrength: 0, pxRadiusInf };
  }
  const clampedPx = Math.min(maxRadiusPx, pxRadiusInf);
  const maxRadiusUv = Math.min(0.035, clampedPx / safeH);
  const cocScale = THREE.MathUtils.clamp(pxRadiusInf / 6.0, 0.25, 2.2);
  const dofStrength = THREE.MathUtils.clamp(pxRadiusInf / 12.0, 0.15, 1.0);
  return { active: true, cocScale, maxRadiusUv, dofStrength, pxRadiusInf };
};

const FULLSCREEN_VERT = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const PREPARE_FRAG = `
#include <packing>
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uTexelSize;
uniform vec2 uUvScale;
uniform float uNear;
uniform float uFar;
uniform float uFocusDist;
uniform float uCocScale;
varying vec2 vUv;

float readLinearDepth(vec2 uv) {
  float d = texture2D(tDepth, uv).r;
  return max(0.05, -perspectiveDepthToViewZ(d, uNear, uFar));
}

void main() {
  vec2 baseUv = vUv * uUvScale;
  vec2 h = uTexelSize * 0.5;
  mediump vec3 c = texture2D(tColor, baseUv).rgb;

  float d0 = readLinearDepth(baseUv + vec2(-h.x, -h.y));
  float d1 = readLinearDepth(baseUv + vec2( h.x, -h.y));
  float d2 = readLinearDepth(baseUv + vec2(-h.x,  h.y));
  float d3 = readLinearDepth(baseUv + vec2( h.x,  h.y));
  float minD = min(min(d0, d1), min(d2, d3));

  float coc = clamp((1.0 - uFocusDist / minD) * uCocScale, -1.0, 1.0);
  gl_FragColor = vec4(c, coc * 0.5 + 0.5);
}
`;

const createGatherFrag = (tapCount: number): string => `
precision highp float;
uniform sampler2D tHalf;
uniform float uMaxRadiusUv;
uniform float uInvAspect;
uniform vec2 uUvScale;
varying vec2 vUv;

const int TAPS = ${tapCount};
const float INV_TAPS = 1.0 / float(${tapCount});
const float ANGLE_STEP = 6.2831853 / float(${tapCount});
const mat2 ROT_GA = mat2(-0.737368878, 0.675490294, -0.675490294, -0.737368878);

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

void main() {
  vec2 baseUv = vUv * uUvScale;
  vec2 uvMax = uUvScale - vec2(0.001);
  vec4 center = texture2D(tHalf, baseUv);
  float centerCoc = center.a * 2.0 - 1.0;
  float centerSize = abs(centerCoc);

  float jitter = ign(gl_FragCoord.xy);
  float angleJitter = jitter * ANGLE_STEP;
  vec2 dir = vec2(cos(angleJitter), sin(angleJitter));
  vec2 scale = vec2(uInvAspect, 1.0) * uMaxRadiusUv;

  mediump vec3 acc = center.rgb;
  mediump float totalWeight = 1.0;

  for (int i = 0; i < TAPS; i++) {
    float fi = float(i) + 0.25 + jitter * 0.5;
    float rNorm = sqrt(fi * INV_TAPS);
    vec2 offset = vec2(dir.x * scale.x, dir.y * scale.y) * rNorm;
    vec4 s = texture2D(tHalf, clamp(baseUv + offset, vec2(0.001), uvMax));
    float sampleCoc = s.a * 2.0 - 1.0;
    float sampleSize = abs(sampleCoc);

    if (sampleCoc > centerCoc) {
      sampleSize = min(sampleSize, centerSize * 2.0);
    }

    float discHit = smoothstep(rNorm - 0.16, rNorm + 0.08, sampleSize);
    float lum = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722));
    float highlightGain = 1.0 + smoothstep(0.62, 0.98, lum) * 2.4;
    mediump float w = discHit * highlightGain;
    acc += s.rgb * w;
    totalWeight += w;
    dir = ROT_GA * dir;
  }

  gl_FragColor = vec4(acc / max(totalWeight, 1e-4), center.a);
}
`;

const COMPOSITE_FRAG = `
#include <packing>
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform sampler2D tBokeh;
uniform vec2 uUvScale;
uniform float uNear;
uniform float uFar;
uniform float uFocusDist;
uniform float uCocScale;
uniform float uCutFlash;
uniform vec2 uBlurVec;
uniform float uSkyDomeActive;
varying vec2 vUv;

void main() {
  vec2 baseUv = vUv * uUvScale;
  vec2 uvMax = uUvScale - vec2(0.001);
  vec3 sharp = texture2D(tColor, baseUv).rgb;
  float blurLen = length(uBlurVec);
  if (blurLen > 0.001) {
    vec2 dir = uBlurVec * 0.12;
    vec3 smeared = vec3(0.0);
    for (int i = -2; i <= 2; i++) {
      vec2 suv = clamp(baseUv + dir * (float(i) * 0.25), vec2(0.001), uvMax);
      smeared += texture2D(tColor, suv).rgb;
    }
    sharp = mix(sharp, smeared * 0.2, clamp(blurLen * 2.5, 0.0, 0.85));
  }
  vec4 bokeh = texture2D(tBokeh, baseUv);
  float rawDepth = texture2D(tDepth, baseUv).r;
  float depth = max(0.05, -perspectiveDepthToViewZ(rawDepth, uNear, uFar));
  float centerCoc = clamp((1.0 - uFocusDist / depth) * uCocScale, -1.0, 1.0);
  float bokehCoc = bokeh.a * 2.0 - 1.0;
  float fgBleed = max(0.0, -bokehCoc) * 0.75;
  float cocAmt = max(abs(centerCoc), fgBleed);
  float blend = smoothstep(0.04, 0.34, cocAmt);

  vec3 color = mix(sharp, bokeh.rgb, blend);
  color = mix(color, vec3(1.0, 0.99, 0.95), clamp(uCutFlash, 0.0, 1.0) * 0.48);

  gl_FragColor = vec4(color, 1.0);
  if (uSkyDomeActive > 0.5 || rawDepth < 0.99999) {
    #include <tonemapping_fragment>
  }
  #include <colorspace_fragment>
}
`;

const WHIP_PAN_FRAG = `
precision highp float;
uniform sampler2D tColor;
uniform sampler2D tDepth;
uniform vec2 uUvScale;
uniform vec2 uWhipDir;
uniform vec2 uCaOffset;
uniform float uCutFlash;
uniform float uSkyDomeActive;
varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 baseUv = vUv * uUvScale;
  vec2 uvMax = uUvScale - vec2(0.001);
  float jitter = hash12(gl_FragCoord.xy) - 0.5;

  mediump vec3 acc = vec3(0.0);
  for (int i = 0; i < 11; i++) {
    float t = ((float(i) + jitter) * 0.1) - 0.5;
    vec2 uv = clamp(baseUv + uWhipDir * t, vec2(0.001), uvMax);
    float r = texture2D(tColor, clamp(uv + uCaOffset, vec2(0.001), uvMax)).r;
    float g = texture2D(tColor, uv).g;
    float b = texture2D(tColor, clamp(uv - uCaOffset, vec2(0.001), uvMax)).b;
    acc += vec3(r, g, b);
  }

  vec3 color = acc * (1.0 / 11.0);
  color = mix(color, vec3(1.0, 0.99, 0.95), clamp(uCutFlash, 0.0, 1.0) * 0.48);

  float rawDepth = texture2D(tDepth, baseUv).r;
  gl_FragColor = vec4(color, 1.0);
  if (uSkyDomeActive > 0.5 || rawDepth < 0.99999) {
    #include <tonemapping_fragment>
  }
  #include <colorspace_fragment>
}
`;

const CUT_FLASH_FRAG = `
precision mediump float;
uniform float uCutFlash;
void main() {
  gl_FragColor = vec4(1.0, 0.99, 0.95, clamp(uCutFlash, 0.0, 1.0) * 0.48);
}
`;

export class PostFxPipeline {
  private readonly fsGeo: THREE.BufferGeometry;
  private readonly fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly fsMesh: THREE.Mesh;
  private readonly fsScene = new THREE.Scene();

  private readonly prepareMat: THREE.ShaderMaterial;
  private readonly gatherMat: THREE.ShaderMaterial;
  private readonly compositeMat: THREE.ShaderMaterial;
  private readonly whipMat: THREE.ShaderMaterial;
  private readonly flashMat: THREE.ShaderMaterial;

  private sceneRT: THREE.WebGLRenderTarget | null = null;
  private halfRT_A: THREE.WebGLRenderTarget | null = null;
  private halfRT_B: THREE.WebGLRenderTarget | null = null;
  private rtWidth = 0;
  private rtHeight = 0;
  private rtType: THREE.TextureDataType = THREE.UnsignedByteType;
  private readonly uvScale = new THREE.Vector2(1, 1);
  private readonly halfUvScale = new THREE.Vector2(1, 1);

  constructor(isMobile: boolean) {
    this.fsGeo = new THREE.BufferGeometry();
    this.fsGeo.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    this.fsGeo.setAttribute(
      "uv",
      new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2),
    );

    this.prepareMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: PREPARE_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        uTexelSize: { value: new THREE.Vector2(1 / 640, 1 / 360) },
        uUvScale: { value: this.uvScale },
        uNear: { value: 0.1 },
        uFar: { value: 120 },
        uFocusDist: { value: 3.6 },
        uCocScale: { value: 1.0 },
      },
    });

    this.gatherMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: createGatherFrag(isMobile ? 16 : 24),
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tHalf: { value: null },
        uMaxRadiusUv: { value: 0.02 },
        uInvAspect: { value: 9 / 16 },
        uUvScale: { value: this.halfUvScale },
      },
    });

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        tBokeh: { value: null },
        uUvScale: { value: this.uvScale },
        uNear: { value: 0.1 },
        uFar: { value: 120 },
        uFocusDist: { value: 3.6 },
        uCocScale: { value: 1.0 },
        uCutFlash: { value: 0 },
        uBlurVec: { value: new THREE.Vector2(0, 0) },
        uSkyDomeActive: { value: 0 },
      },
    });

    this.whipMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: WHIP_PAN_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tColor: { value: null },
        tDepth: { value: null },
        uUvScale: { value: this.uvScale },
        uWhipDir: { value: new THREE.Vector2(0, 0) },
        uCaOffset: { value: new THREE.Vector2(0, 0) },
        uCutFlash: { value: 0 },
        uSkyDomeActive: { value: 0 },
      },
    });

    this.flashMat = new THREE.ShaderMaterial({
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: CUT_FLASH_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uCutFlash: { value: 0 },
      },
    });

    this.fsMesh = new THREE.Mesh(this.fsGeo, this.compositeMat);
    this.fsMesh.frustumCulled = false;
    this.fsScene.add(this.fsMesh);
  }

  private ensureTargets(
    renderer: THREE.WebGLRenderer,
    w: number,
    h: number,
  ): { renderW: number; renderH: number; halfRenderW: number; halfRenderH: number } {
    const safeW = Math.max(2, Math.round(w));
    const safeH = Math.max(2, Math.round(h));
    const supportsHalfFloat =
      renderer.capabilities.isWebGL2 &&
      (renderer.extensions.has("EXT_color_buffer_half_float") ||
        renderer.extensions.has("EXT_color_buffer_float"));
    const sceneTexType: THREE.TextureDataType = supportsHalfFloat
      ? THREE.HalfFloatType
      : THREE.UnsignedByteType;

    const canReuse =
      this.sceneRT !== null &&
      this.rtType === sceneTexType &&
      this.rtWidth >= safeW &&
      this.rtHeight >= safeH &&
      this.rtWidth - safeW <= 4 &&
      this.rtHeight - safeH <= 4;

    if (!canReuse) {
      this.disposeTargets();
      this.rtWidth = safeW;
      this.rtHeight = safeH;
      this.rtType = sceneTexType;

      const sceneRT = new THREE.WebGLRenderTarget(safeW, safeH, {
        type: sceneTexType,
        format: THREE.RGBAFormat,
        stencilBuffer: false,
        depthBuffer: true,
        samples: 0,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      const depthTex = new THREE.DepthTexture(safeW, safeH, THREE.UnsignedIntType);
      depthTex.format = THREE.DepthFormat;
      depthTex.minFilter = THREE.NearestFilter;
      depthTex.magFilter = THREE.NearestFilter;
      sceneRT.depthTexture = depthTex;
      this.sceneRT = sceneRT;

      const halfW = Math.max(1, Math.floor(safeW * 0.5));
      const halfH = Math.max(1, Math.floor(safeH * 0.5));

      this.halfRT_A = new THREE.WebGLRenderTarget(halfW, halfH, {
        type: sceneTexType,
        format: THREE.RGBAFormat,
        stencilBuffer: false,
        depthBuffer: false,
        samples: 0,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
      this.halfRT_B = new THREE.WebGLRenderTarget(halfW, halfH, {
        type: sceneTexType,
        format: THREE.RGBAFormat,
        stencilBuffer: false,
        depthBuffer: false,
        samples: 0,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    }

    const halfRenderW = Math.max(1, Math.floor(safeW * 0.5));
    const halfRenderH = Math.max(1, Math.floor(safeH * 0.5));
    this.uvScale.set(safeW / this.rtWidth, safeH / this.rtHeight);
    this.halfUvScale.set(
      halfRenderW / Math.max(1, this.halfRT_A!.width),
      halfRenderH / Math.max(1, this.halfRT_A!.height),
    );
    return { renderW: safeW, renderH: safeH, halfRenderW, halfRenderH };
  }

  private disposeTargets(): void {
    if (this.sceneRT) {
      this.sceneRT.depthTexture?.dispose();
      this.sceneRT.dispose();
      this.sceneRT = null;
    }
    this.halfRT_A?.dispose();
    this.halfRT_A = null;
    this.halfRT_B?.dispose();
    this.halfRT_B = null;
    this.rtWidth = 0;
    this.rtHeight = 0;
    this.prepareMat.uniforms.tColor.value = null;
    this.prepareMat.uniforms.tDepth.value = null;
    this.gatherMat.uniforms.tHalf.value = null;
    this.compositeMat.uniforms.tColor.value = null;
    this.compositeMat.uniforms.tDepth.value = null;
    this.compositeMat.uniforms.tBokeh.value = null;
    this.whipMat.uniforms.tColor.value = null;
    this.whipMat.uniforms.tDepth.value = null;
  }

  releaseTargets(): void {
    this.disposeTargets();
  }

  passes(): { mesh: THREE.Mesh; onscreen: boolean }[] {
    const pass = (material: THREE.Material, onscreen: boolean) => ({
      mesh: new THREE.Mesh(this.fsGeo, material),
      onscreen,
    });
    return [
      pass(this.prepareMat, false),
      pass(this.gatherMat, false),
      pass(this.compositeMat, true),
      pass(this.whipMat, true),
      pass(this.flashMat, true),
    ];
  }

  renderViewport(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    vx: number,
    vy: number,
    vw: number,
    vh: number,
    focusDist: number,
    fstop: number,
    motionBlurX: number,
    motionBlurY: number,
    cutFlash: number,
    dpr = 1,
    skyDomeActive = false,
  ): void {
    const blurLen = Math.hypot(motionBlurX, motionBlurY);
    const coc = computeCocParams(camera.fov, focusDist, fstop, vh);

    if (!coc.active && blurLen <= 0.001) {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(true);
      renderer.setViewport(vx, vy, vw, vh);
      renderer.setScissor(vx, vy, vw, vh);
      renderer.clearDepth();
      renderer.render(scene, camera);

      if (cutFlash > 0.001) {
        this.flashMat.uniforms.uCutFlash.value = cutFlash;
        this.fsMesh.material = this.flashMat;
        renderer.render(this.fsScene, this.fsCam);
      }
      return;
    }

    const { renderW, renderH, halfRenderW, halfRenderH } = this.ensureTargets(
      renderer,
      vw * dpr,
      vh * dpr,
    );
    const sceneRT = this.sceneRT!;
    const halfA = this.halfRT_A!;
    const halfB = this.halfRT_B!;

    renderer.setScissorTest(false);
    renderer.setRenderTarget(sceneRT);
    renderer.setViewport(0, 0, renderW, renderH);
    renderer.clearDepth();
    renderer.render(scene, camera);

    if (coc.active) {
      this.prepareMat.uniforms.tColor.value = sceneRT.texture;
      this.prepareMat.uniforms.tDepth.value = sceneRT.depthTexture;
      this.prepareMat.uniforms.uTexelSize.value.set(1 / this.rtWidth, 1 / this.rtHeight);
      this.prepareMat.uniforms.uNear.value = camera.near;
      this.prepareMat.uniforms.uFar.value = camera.far;
      this.prepareMat.uniforms.uFocusDist.value = focusDist;
      this.prepareMat.uniforms.uCocScale.value = coc.cocScale;
      this.fsMesh.material = this.prepareMat;

      renderer.setRenderTarget(halfA);
      renderer.setViewport(0, 0, halfRenderW, halfRenderH);
      renderer.render(this.fsScene, this.fsCam);

      this.gatherMat.uniforms.tHalf.value = halfA.texture;
      this.gatherMat.uniforms.uMaxRadiusUv.value = coc.maxRadiusUv;
      this.gatherMat.uniforms.uInvAspect.value = renderH / Math.max(1, renderW);
      this.fsMesh.material = this.gatherMat;

      renderer.setRenderTarget(halfB);
      renderer.setViewport(0, 0, halfRenderW, halfRenderH);
      renderer.render(this.fsScene, this.fsCam);

      this.compositeMat.uniforms.tColor.value = sceneRT.texture;
      this.compositeMat.uniforms.tDepth.value = sceneRT.depthTexture;
      this.compositeMat.uniforms.tBokeh.value = halfB.texture;
      this.compositeMat.uniforms.uNear.value = camera.near;
      this.compositeMat.uniforms.uFar.value = camera.far;
      this.compositeMat.uniforms.uFocusDist.value = focusDist;
      this.compositeMat.uniforms.uCocScale.value = coc.cocScale;
      this.compositeMat.uniforms.uCutFlash.value = cutFlash;
      this.compositeMat.uniforms.uBlurVec.value.set(motionBlurX, motionBlurY);
      this.compositeMat.uniforms.uSkyDomeActive.value = skyDomeActive ? 1 : 0;
      this.fsMesh.material = this.compositeMat;
    } else {
      const caMag = 0.008 * Math.min(1, blurLen);
      const caScale = blurLen > 1e-4 ? caMag / blurLen : 0;
      this.whipMat.uniforms.tColor.value = sceneRT.texture;
      this.whipMat.uniforms.tDepth.value = sceneRT.depthTexture;
      this.whipMat.uniforms.uWhipDir.value.set(motionBlurX * 0.14, motionBlurY * 0.14);
      this.whipMat.uniforms.uCaOffset.value.set(
        blurLen > 1e-4 ? motionBlurX * caScale : caMag,
        blurLen > 1e-4 ? motionBlurY * caScale : 0,
      );
      this.whipMat.uniforms.uCutFlash.value = cutFlash;
      this.whipMat.uniforms.uSkyDomeActive.value = skyDomeActive ? 1 : 0;
      this.fsMesh.material = this.whipMat;
    }

    renderer.setRenderTarget(null);
    renderer.setScissorTest(true);
    renderer.setViewport(vx, vy, vw, vh);
    renderer.setScissor(vx, vy, vw, vh);
    renderer.render(this.fsScene, this.fsCam);
  }

  dispose(): void {
    this.disposeTargets();
    this.fsGeo.dispose();
    this.prepareMat.dispose();
    this.gatherMat.dispose();
    this.compositeMat.dispose();
    this.whipMat.dispose();
    this.flashMat.dispose();
  }
}
