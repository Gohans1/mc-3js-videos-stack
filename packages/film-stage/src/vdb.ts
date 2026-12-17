import * as THREE from "three";
// @ts-expect-error: three-vdb-loader ships ESM without TypeScript declarations
import { VDBLoader } from "three-vdb-loader";
// @ts-expect-error: three-vdb-loader/sequence ships ESM without TypeScript declarations
import { VDBSequenceLoader } from "three-vdb-loader/sequence";

export type VdbVec3 = readonly [number, number, number] | THREE.Vector3;

export interface VdbGridInfo {
  readonly name: string;
  readonly type: string;
  readonly metadata: Record<string, unknown>;
  readonly transform: THREE.Matrix4;
  readonly background: number | readonly number[];
  readonly bbox: THREE.Box3;
  readonly valueRange: THREE.Vector2;
  readonly voxelsPerTexel: number;
  readonly texture: THREE.Data3DTexture | null;
}

export interface VdbSequenceManifest {
  fps?: number;
  frames: string[];
  bbox?: [number, number, number, number, number, number];
  valueRange?: Record<string, [number, number]>;
}

interface RawVdbSequence {
  frameCount: number;
  fps: number;
  loop: boolean;
  current: number;
  wanted: number;
  grids: VdbGridInfo[];
  bbox: THREE.Box3;
  cache: Map<number, unknown[]>;
  pending: Map<number, Promise<unknown[]>>;
  options: Record<string, unknown>;
  manifest: VdbSequenceManifest;
  loader: { cacheSize: number; lookahead: number };
  seek: (index: number) => void;
  show: (index: number) => void;
  trim?: () => void;
  fetched: (index: number) => Promise<ArrayBuffer>;
  decode: (
    index: number,
    options: Record<string, unknown>,
    ranges?: Record<string, [number, number]> | null,
  ) => Promise<unknown[]>;
  dispose: () => void;
}

export type VdbSource = string | ArrayBuffer | ArrayBufferView | VdbSequenceManifest;

export interface VdbVolumeOptions {
  densityGrid?: string;
  emissionGrid?: string;
  gridNames?: readonly string[];
  maxResolution?: number;
  textureType?: typeof THREE.HalfFloatType | typeof THREE.FloatType | typeof THREE.UnsignedByteType;
  densityScale?: number;
  extinction?: number;
  scatteringAlbedo?: THREE.ColorRepresentation;
  emissionScale?: number;
  emissionColor?: THREE.ColorRepresentation;
  blackbody?: boolean;
  minTempK?: number;
  maxTempK?: number;
  henyeyG?: number;
  steps?: number;
  lightSteps?: number;
  sunDir?: VdbVec3;
  sunColor?: THREE.ColorRepresentation;
  sunIntensity?: number;
  ambientColor?: THREE.ColorRepresentation;
  fps?: number;
  loop?: boolean;
  triggerAt?: number;
  scale?: number;
  drift?: VdbVec3;
  pulse?: number;
  workerLimit?: number;
  cacheSize?: number;
  preloadAll?: boolean;
}

export interface VdbVolumeHandle {
  mesh: THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
  material: THREE.ShaderMaterial;
  readonly grids: readonly VdbGridInfo[];
  readonly isLoaded: boolean;
  ready: () => Promise<VdbVolumeHandle>;
  at: (t: number) => void;
  seekAsync: (t: number) => Promise<void>;
  update: (t: number) => void;
  setDensityScale: (v: number) => void;
  setExtinction: (v: number) => void;
  setEmission: (scale: number, color?: THREE.ColorRepresentation) => void;
  setSun: (dir: VdbVec3, color?: THREE.ColorRepresentation, intensity?: number) => void;
  dispose: () => void;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const DISPOSED_SENTINEL = Symbol("vdb-disposed");
const finiteOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback;
const positiveOr = (v: number | undefined, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fallback;

function toVec3(input: VdbVec3 | undefined, fallback: readonly [number, number, number]): THREE.Vector3 {
  if (input instanceof THREE.Vector3) {
    return new THREE.Vector3(
      finiteOr(input.x, fallback[0]),
      finiteOr(input.y, fallback[1]),
      finiteOr(input.z, fallback[2]),
    );
  }
  if (input) {
    return new THREE.Vector3(
      finiteOr(input[0], fallback[0]),
      finiteOr(input[1], fallback[1]),
      finiteOr(input[2], fallback[2]),
    );
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

function createPlaceholderVolume3D(): THREE.Data3DTexture {
  const data = new Uint8Array([0]);
  const tex = new THREE.Data3DTexture(data, 1, 1, 1);
  tex.format = THREE.RedFormat;
  tex.type = THREE.UnsignedByteType;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

const VDB_VERTEX = `
uniform vec3 uSunDir;
out vec3 vLocalPos;
out vec3 vLocalCam;
out vec3 vSunLocal;

void main() {
  mat4 invModel = inverse(modelMatrix);
  vLocalPos = position;
  vLocalCam = (invModel * vec4(cameraPosition, 1.0)).xyz;
  vSunLocal = (invModel * vec4(uSunDir, 0.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const VDB_FRAGMENT = `
precision highp float;
precision highp sampler3D;

uniform sampler3D uDensityMap;
uniform sampler3D uEmissionMap;
uniform float uHasDensity;
uniform float uHasEmission;
uniform vec2 uDensityRange;
uniform vec2 uEmissionRange;
uniform float uDensityIsByte;
uniform float uEmissionIsByte;
uniform float uDensityScale;
uniform float uExtinction;
uniform vec3 uAlbedo;
uniform float uEmissionScale;
uniform vec3 uEmissionColor;
uniform float uBlackbody;
uniform float uMinTempK;
uniform float uMaxTempK;
uniform float uHenyeyG;
uniform int uSteps;
uniform int uLightSteps;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uSunIntensity;
uniform vec3 uAmbientColor;
uniform vec3 uDriftOffset;
uniform float uTime;
uniform float uPulseGain;

in vec3 vLocalPos;
in vec3 vLocalCam;
in vec3 vSunLocal;
out vec4 fragColor;

const float PI = 3.14159265359;

uint pcgHash(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

float hash12(vec2 p, float t) {
  uvec3 q = uvec3(ivec3(floor(p.x), floor(p.y), floor(t)));
  return float(pcgHash(q.x + pcgHash(q.y + pcgHash(q.z))) >> 8u) * (1.0 / 16777216.0);
}

vec2 intersectUnitBox(vec3 ro, vec3 rd) {
  vec3 invRd = 1.0 / (rd + vec3(equal(rd, vec3(0.0))) * 1e-7);
  vec3 t0 = (-0.5 - ro) * invRd;
  vec3 t1 = (0.5 - ro) * invRd;
  vec3 tMin = min(t0, t1);
  vec3 tMax = max(t0, t1);
  float tNear = max(max(tMin.x, tMin.y), tMin.z);
  float tFar = min(min(tMax.x, tMax.y), tMax.z);
  return vec2(max(tNear, 0.0), tFar);
}

float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(1.0 + g2 - 2.0 * g * cosTheta, 1e-4);
  return (1.0 - g2) / (4.0 * PI * pow(denom, 1.5));
}

vec3 blackbodyLinear(float kelvin) {
  float T = clamp(kelvin, 1000.0, 6500.0);
  float u = (0.860117757 + 1.54118254e-4 * T + 1.28641212e-7 * T * T)
          / (1.0 + 8.42420235e-4 * T + 7.08145163e-7 * T * T);
  float v = (0.317398726 + 4.22806245e-5 * T + 4.20481691e-8 * T * T)
          / (1.0 - 2.89741816e-5 * T + 1.61456053e-7 * T * T);
  float denom = max(2.0 * u - 8.0 * v + 4.0, 1e-5);
  float x = 3.0 * u / denom;
  float y = max(2.0 * v / denom, 1e-5);
  vec3 xyz = vec3(x / y, 1.0, (1.0 - x - y) / y);
  vec3 rgb = xyz * mat3(
    3.2406, -1.5372, -0.4986,
    -0.9689, 1.8758, 0.0415,
    0.0557, -0.2040, 1.0570
  );
  rgb = max(rgb, vec3(0.0));
  return rgb / max(max(rgb.r, rgb.g), max(rgb.b, 1e-6));
}

float sampleDensity(vec3 uvw) {
  if (uHasDensity < 0.5) return 0.0;
  vec3 p = uvw + uDriftOffset;
  if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 0.0;
  float raw = texture(uDensityMap, p).r;
  float val = uDensityIsByte > 0.5 ? mix(uDensityRange.x, uDensityRange.y, raw) : raw;
  return max(0.0, val) * uDensityScale * uPulseGain;
}

float sampleEmission(vec3 uvw) {
  if (uHasEmission < 0.5) return 0.0;
  vec3 p = uvw + uDriftOffset;
  if (any(lessThan(p, vec3(0.0))) || any(greaterThan(p, vec3(1.0)))) return 0.0;
  float raw = texture(uEmissionMap, p).r;
  float val = uEmissionIsByte > 0.5 ? mix(uEmissionRange.x, uEmissionRange.y, raw) : raw;
  return max(0.0, val) * uPulseGain;
}

void main() {
  if (uHasDensity < 0.5 && uHasEmission < 0.5) discard;
  vec3 ro = vLocalCam;
  vec3 rawRd = vLocalPos - vLocalCam;
  float rdLen = length(rawRd);
  if (rdLen < 1e-6) discard;
  vec3 rd = rawRd / rdLen;
  vec2 hit = intersectUnitBox(ro, rd);
  if (hit.y <= hit.x) discard;

  int steps = clamp(uSteps, 8, 96);
  int lSteps = clamp(uLightSteps, 1, 12);
  float ds = (hit.y - hit.x) / float(steps);
  float jitter = hash12(gl_FragCoord.xy, floor(uTime * 24.0));
  float t = hit.x + jitter * ds;

  float sunLen = length(vSunLocal);
  vec3 sunLocal = sunLen > 1e-6 ? vSunLocal / sunLen : vec3(0.0, 1.0, 0.0);
  float cosTheta = dot(rd, sunLocal);
  float phase = 0.65 * hgPhase(cosTheta, clamp(uHenyeyG, -0.8, 0.9))
              + 0.35 * hgPhase(cosTheta, -0.25);

  vec3 accum = vec3(0.0);
  float transmittance = 1.0;

  for (int i = 0; i < 96; i++) {
    if (i >= steps || transmittance < 0.015) break;
    vec3 p = ro + rd * t;
    vec3 uvw = p + 0.5;
    float dens = sampleDensity(uvw);
    float emVal = sampleEmission(uvw);

    if (dens > 1e-4 || emVal > 1e-4) {
      float sigmaT = dens * uExtinction;
      float stepTrans = exp(-sigmaT * ds);

      vec3 inScatter = vec3(0.0);
      if (dens > 1e-4) {
        float lightTau = 0.0;
        float lStepLen = 0.55 / float(lSteps);
        for (int li = 0; li < 12; li++) {
          if (li >= lSteps) break;
          vec3 lp = uvw + sunLocal * (float(li) + 0.5) * lStepLen;
          lightTau += sampleDensity(lp) * uExtinction * lStepLen;
        }
        float sunTrans = exp(-lightTau);
        vec3 direct = uSunColor * uSunIntensity * sunTrans * phase;
        vec3 amb = uAmbientColor * mix(0.45, 1.0, clamp(uvw.y, 0.0, 1.0));
        inScatter = uAlbedo * (direct + amb) * dens;
      }

      vec3 emit = vec3(0.0);
      if (emVal > 1e-4 && uEmissionScale > 0.0) {
        float normE = clamp((emVal - uEmissionRange.x) / max(uEmissionRange.y - uEmissionRange.x, 1e-4), 0.0, 1.0);
        vec3 eCol = uBlackbody > 0.5
          ? blackbodyLinear(mix(uMinTempK, uMaxTempK, normE))
          : uEmissionColor;
        emit = eCol * emVal * uEmissionScale;
      }

      vec3 source = inScatter + emit;
      if (sigmaT > 1e-5) {
        accum += transmittance * source * (1.0 - stepTrans) / sigmaT;
      } else {
        accum += transmittance * source * ds;
      }
      transmittance *= stepTrans;
    }
    t += ds;
  }

  float alpha = clamp(1.0 - transmittance, 0.0, 1.0);
  if (alpha < 0.002 && length(accum) < 0.002) discard;
  fragColor = vec4(max(accum, vec3(0.0)), alpha);
}
`;

function isArrayBufferLike(source: VdbSource): source is ArrayBuffer | ArrayBufferView {
  return source instanceof ArrayBuffer || ArrayBuffer.isView(source);
}

function isSequenceSource(source: VdbSource): source is string | VdbSequenceManifest {
  if (typeof source === "string") return /\.json(?:\?.*)?$/i.test(source);
  return typeof source === "object" && !isArrayBufferLike(source) && Array.isArray(source.frames);
}

function toArrayBuffer(view: ArrayBuffer | ArrayBufferView): ArrayBuffer {
  if (view instanceof ArrayBuffer) return view;
  const copy = new Uint8Array(view.byteLength);
  copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  return copy.buffer;
}

export function createVdbVolume(
  urlOrBuffer: VdbSource,
  opts: VdbVolumeOptions = {},
): VdbVolumeHandle {
  const placeholderTex = createPlaceholderVolume3D();
  const textureType = opts.textureType ?? THREE.HalfFloatType;
  const isByteTex = textureType === THREE.UnsignedByteType ? 1 : 0;
  const sunDir = toVec3(opts.sunDir, [0.45, 0.8, 0.35]).normalize();
  const drift = toVec3(opts.drift, [0, 0, 0]);
  const triggerAt = finiteOr(opts.triggerAt, 0);
  const pulse = clamp(finiteOr(opts.pulse, 0), 0, 1);
  const userScale = positiveOr(opts.scale, 1);

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.ShaderMaterial({
    name: "vdb-volume",
    glslVersion: THREE.GLSL3,
    uniforms: {
      uDensityMap: { value: placeholderTex },
      uEmissionMap: { value: placeholderTex },
      uHasDensity: { value: 0 },
      uHasEmission: { value: 0 },
      uDensityRange: { value: new THREE.Vector2(0, 1) },
      uEmissionRange: { value: new THREE.Vector2(0, 1) },
      uDensityIsByte: { value: isByteTex },
      uEmissionIsByte: { value: isByteTex },
      uDensityScale: { value: Math.max(0, finiteOr(opts.densityScale, 1.5)) },
      uExtinction: { value: Math.max(0, finiteOr(opts.extinction, 2.2)) },
      uAlbedo: { value: new THREE.Color(opts.scatteringAlbedo ?? "#d8dde4") },
      uEmissionScale: { value: Math.max(0, finiteOr(opts.emissionScale, 2.0)) },
      uEmissionColor: { value: new THREE.Color(opts.emissionColor ?? "#ff8833") },
      uBlackbody: { value: opts.blackbody === false ? 0 : 1 },
      uMinTempK: { value: clamp(finiteOr(opts.minTempK, 1200), 1000, 4000) },
      uMaxTempK: { value: clamp(finiteOr(opts.maxTempK, 5400), 2000, 6500) },
      uHenyeyG: { value: clamp(finiteOr(opts.henyeyG, 0.42), -0.8, 0.9) },
      uSteps: { value: clamp(Math.round(positiveOr(opts.steps, 48)), 8, 96) },
      uLightSteps: { value: clamp(Math.round(positiveOr(opts.lightSteps, 6)), 1, 12) },
      uSunDir: { value: sunDir },
      uSunColor: { value: new THREE.Color(opts.sunColor ?? "#fff4df") },
      uSunIntensity: { value: Math.max(0, finiteOr(opts.sunIntensity, 2.8)) },
      uAmbientColor: { value: new THREE.Color(opts.ambientColor ?? "#6d7d96") },
      uDriftOffset: { value: new THREE.Vector3(0, 0, 0) },
      uTime: { value: 0 },
      uPulseGain: { value: 1 },
    },
    vertexShader: VDB_VERTEX,
    fragmentShader: VDB_FRAGMENT,
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.BackSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "vdb-volume";

  let grids: VdbGridInfo[] = [];
  let sequence: RawVdbSequence | null = null;
  let loaded = false;
  let disposed = false;

  const pickGrid = (
    list: readonly VdbGridInfo[],
    preferred: string | undefined,
    fallbacks: readonly string[],
  ): VdbGridInfo | null => {
    if (preferred) {
      const exact = list.find((g) => g.name === preferred && g.texture !== null);
      if (exact) return exact;
    }
    for (let i = 0; i < fallbacks.length; i++) {
      const match = list.find(
        (g) => g.name.toLowerCase() === fallbacks[i] && g.texture !== null,
      );
      if (match) return match;
    }
    return null;
  };

const DENSITY_GRID_CANDIDATES = ["density", "smoke", "fog", "sdf"] as const;
const EMISSION_GRID_CANDIDATES = ["temperature", "flames", "flame", "heat", "emission"] as const;

  const resolveBoundGrids = (list: readonly VdbGridInfo[]) => {
    const emisGrid = pickGrid(list, opts.emissionGrid, EMISSION_GRID_CANDIDATES);
    const densGrid =
      pickGrid(list, opts.densityGrid, DENSITY_GRID_CANDIDATES) ??
      list.find((g) => g.texture !== null && g !== emisGrid) ??
      null;
    return { densGrid, emisGrid };
  };

  const applyGrids = (nextGrids: VdbGridInfo[]): void => {
    if (disposed) {
      for (let i = 0; i < nextGrids.length; i++) nextGrids[i].texture?.dispose();
      return;
    }
    grids = nextGrids;
    const { densGrid, emisGrid } = resolveBoundGrids(grids);
    material.uniforms.uHasDensity.value = 0;
    material.uniforms.uHasEmission.value = 0;

    if (densGrid?.texture) {
      material.uniforms.uDensityMap.value = densGrid.texture;
      material.uniforms.uHasDensity.value = 1;
      material.uniforms.uDensityRange.value.copy(densGrid.valueRange);
    }
    if (emisGrid?.texture && emisGrid !== densGrid) {
      material.uniforms.uEmissionMap.value = emisGrid.texture;
      material.uniforms.uHasEmission.value = 1;
      material.uniforms.uEmissionRange.value.copy(emisGrid.valueRange);
    }

    const refGrid = densGrid ?? emisGrid;
    if (refGrid && !refGrid.bbox.isEmpty()) {
      const worldBox = refGrid.bbox.clone().applyMatrix4(refGrid.transform);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      worldBox.getSize(size);
      worldBox.getCenter(center);
      mesh.scale.set(
        Math.max(size.x, 0.05) * userScale,
        Math.max(size.y, 0.05) * userScale,
        Math.max(size.z, 0.05) * userScale,
      );
      mesh.position.copy(center).multiplyScalar(userScale);
    }
    loaded = true;
  };

  const configureLoader = <T extends {
    setTextureType: (t: number) => T;
    setGridNames: (n: string[] | null) => T;
    setMaxResolution: (r: number | null) => T;
  }>(
    loader: T,
  ): T => {
    loader.setTextureType(textureType);
    if (opts.gridNames && opts.gridNames.length > 0) {
      loader.setGridNames([...opts.gridNames]);
    }
    if (opts.maxResolution !== undefined && Number.isFinite(opts.maxResolution) && opts.maxResolution >= 1) {
      loader.setMaxResolution(Math.round(opts.maxResolution));
    }
    return loader;
  };

  const resolveFrameIndex = (localT: number, seq: RawVdbSequence): number => {
    const fps = positiveOr(opts.fps, seq.fps || 24);
    const loop = opts.loop ?? seq.loop;
    let frameIdx = Math.floor(localT * fps);
    if (loop) {
      frameIdx = ((frameIdx % seq.frameCount) + seq.frameCount) % seq.frameCount;
    } else {
      frameIdx = clamp(frameIdx, 0, seq.frameCount - 1);
    }
    return frameIdx;
  };

  const syncSequenceRanges = (): void => {
    const { densGrid, emisGrid } = resolveBoundGrids(grids);
    if (densGrid) material.uniforms.uDensityRange.value.copy(densGrid.valueRange);
    if (emisGrid && emisGrid !== densGrid) {
      material.uniforms.uEmissionRange.value.copy(emisGrid.valueRange);
    }
  };

  let resolveDisposed!: () => void;
  const disposedPromise = new Promise<typeof DISPOSED_SENTINEL>((resolve) => {
    resolveDisposed = () => resolve(DISPOSED_SENTINEL);
  });
  const inFlightFrames = new Map<number, Promise<void>>();

  const raceDisposed = <T>(promise: Promise<T>): Promise<T | typeof DISPOSED_SENTINEL> => {
    if (disposed) {
      promise.catch(() => {});
      return Promise.resolve(DISPOSED_SENTINEL);
    }
    const guarded: Promise<T | typeof DISPOSED_SENTINEL> = promise.then(
      (value): T => value,
      (err): typeof DISPOSED_SENTINEL => {
        if (disposed) return DISPOSED_SENTINEL;
        throw err;
      },
    );
    return Promise.race([guarded, disposedPromise]);
  };

  const loadSequenceFrame = (
    seq: RawVdbSequence,
    frameIdx: number,
    trimAfter: boolean,
  ): Promise<void> => {
    if (disposed || frameIdx < 0 || frameIdx >= seq.frameCount || seq.cache.has(frameIdx)) {
      return Promise.resolve();
    }
    const existing = inFlightFrames.get(frameIdx);
    if (existing) return existing;

    let settled = false;
    let task!: Promise<void>;
    task = (async () => {
      try {
        const fetchedRes = await raceDisposed(seq.fetched(frameIdx));
        if (disposed || fetchedRes === DISPOSED_SENTINEL) return;
        const inFlight = seq.pending.get(frameIdx);
        const decoded = await raceDisposed(
          inFlight ?? seq.decode(frameIdx, seq.options, seq.manifest.valueRange ?? {}),
        );
        if (disposed || decoded === DISPOSED_SENTINEL) return;
        seq.cache.set(frameIdx, decoded);
        if (trimAfter) seq.trim?.();
      } finally {
        settled = true;
        if (inFlightFrames.get(frameIdx) === task) {
          inFlightFrames.delete(frameIdx);
        }
      }
    })();
    if (!settled && !disposed) {
      inFlightFrames.set(frameIdx, task);
    }
    return task;
  };

  const ensureSequenceFrame = async (seq: RawVdbSequence, frameIdx: number): Promise<void> => {
    if (disposed || frameIdx < 0 || frameIdx >= seq.frameCount) return;
    seq.wanted = frameIdx;
    if (!seq.cache.has(frameIdx)) {
      await loadSequenceFrame(seq, frameIdx, true);
      if (disposed) return;
    }
    seq.show(frameIdx);
    syncSequenceRanges();
  };

  const at = (t: number): void => {
    if (disposed) return;
    const time = Number.isFinite(t) ? t : 0;
    const localT = time - triggerAt;
    material.uniforms.uTime.value = time;

    if (sequence && sequence.frameCount > 0) {
      const frameIdx = resolveFrameIndex(localT, sequence);
      sequence.seek(frameIdx);
      syncSequenceRanges();
    } else {
      material.uniforms.uDriftOffset.value.set(
        drift.x * localT,
        drift.y * localT,
        drift.z * localT,
      );
    }
    material.uniforms.uPulseGain.value = pulse > 0 ? 1 + pulse * 0.25 * Math.sin(localT * 3.14159) : 1;
  };

  const seekAsync = async (t: number): Promise<void> => {
    await readyPromise;
    if (disposed) return;
    const time = Number.isFinite(t) ? t : 0;
    const localT = time - triggerAt;
    at(time);
    if (sequence && sequence.frameCount > 0) {
      const frameIdx = resolveFrameIndex(localT, sequence);
      if (sequence.current !== frameIdx) {
        await ensureSequenceFrame(sequence, frameIdx);
      }
    }
  };

  const setDensityScale = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.uDensityScale.value = Math.max(0, v);
  };

  const setExtinction = (v: number): void => {
    if (!Number.isFinite(v)) return;
    material.uniforms.uExtinction.value = Math.max(0, v);
  };

  const setEmission = (scale: number, color?: THREE.ColorRepresentation): void => {
    if (Number.isFinite(scale)) material.uniforms.uEmissionScale.value = Math.max(0, scale);
    if (color !== undefined) material.uniforms.uEmissionColor.value.set(color);
  };

  const setSun = (
    dir: VdbVec3,
    color?: THREE.ColorRepresentation,
    intensity?: number,
  ): void => {
    const v = toVec3(dir, [0.45, 0.8, 0.35]);
    if (v.lengthSq() > 1e-10) material.uniforms.uSunDir.value.copy(v).normalize();
    if (color !== undefined) material.uniforms.uSunColor.value.set(color);
    if (intensity !== undefined && Number.isFinite(intensity)) {
      material.uniforms.uSunIntensity.value = Math.max(0, intensity);
    }
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    resolveDisposed();
    inFlightFrames.clear();
    mesh.removeFromParent();
    geometry.dispose();
    material.dispose();
    placeholderTex.dispose();
    if (sequence) {
      sequence.dispose();
      sequence = null;
    } else {
      for (let i = 0; i < grids.length; i++) grids[i].texture?.dispose();
    }
    grids = [];
  };

  const handle: VdbVolumeHandle = {
    mesh,
    material,
    get grids() {
      return grids;
    },
    get isLoaded() {
      return loaded;
    },
    ready: () => readyPromise,
    at,
    seekAsync,
    update: at,
    setDensityScale,
    setExtinction,
    setEmission,
    setSun,
    dispose,
  };

  let readyPromise: Promise<VdbVolumeHandle>;
  if (isArrayBufferLike(urlOrBuffer)) {
    try {
      const loader = configureLoader(new VDBLoader());
      const parsed = loader.parse(toArrayBuffer(urlOrBuffer)) as VdbGridInfo[];
      applyGrids(parsed);
    } catch (err) {
      dispose();
      throw err;
    }
    readyPromise = Promise.resolve(handle);
  } else if (isSequenceSource(urlOrBuffer)) {
    const seqLoader = configureLoader(new VDBSequenceLoader());
    if (opts.workerLimit !== undefined && Number.isFinite(opts.workerLimit)) {
      seqLoader.setWorkerLimit(Math.max(0, Math.round(opts.workerLimit)));
    }
    const targetCache =
      opts.cacheSize !== undefined && Number.isFinite(opts.cacheSize)
        ? Math.max(1, Math.round(opts.cacheSize))
        : 64;
    seqLoader.setCacheSize(targetCache);
    seqLoader.setLookahead(0);
    const seqInput =
      typeof urlOrBuffer === "string"
        ? urlOrBuffer
        : {
            ...urlOrBuffer,
            frames: [...urlOrBuffer.frames],
          };
    const rawSeqLoad = seqLoader.loadAsync(seqInput) as Promise<RawVdbSequence>;
    rawSeqLoad.then(
      (seq) => {
        if (disposed && sequence !== seq) seq.dispose();
      },
      () => {},
    );
    readyPromise = raceDisposed(rawSeqLoad)
      .then(async (seq) => {
        if (disposed || seq === DISPOSED_SENTINEL) {
          if (seq !== DISPOSED_SENTINEL && sequence !== seq) seq.dispose();
          return handle;
        }
        sequence = seq;
        applyGrids(seq.grids);
        const shouldPreload =
          opts.preloadAll === true || (opts.preloadAll !== false && seq.frameCount <= targetCache);
        const safeLookahead = Math.max(0, Math.min(shouldPreload ? seq.frameCount - 1 : 8, seq.frameCount - 1));
        seq.loader.lookahead = safeLookahead;
        if (shouldPreload && seq.frameCount > 1) {
          seq.loader.cacheSize = Math.max(seq.loader.cacheSize, seq.frameCount);
          for (let i = 0; i < seq.frameCount; i++) {
            if (disposed) return handle;
            if (!seq.cache.has(i)) {
              await loadSequenceFrame(seq, i, false);
              if (disposed) return handle;
            }
          }
          seq.show(0);
          syncSequenceRanges();
        }
        return handle;
      })
      .catch((err) => {
        dispose();
        throw err;
      });
  } else {
    const loader = configureLoader(new VDBLoader());
    const rawLoad = loader.loadAsync(urlOrBuffer) as Promise<VdbGridInfo[]>;
    rawLoad.then(
      (parsed) => {
        if (disposed && !loaded) {
          for (let i = 0; i < parsed.length; i++) parsed[i].texture?.dispose();
        }
      },
      () => {},
    );
    readyPromise = raceDisposed(rawLoad)
      .then((parsed) => {
        if (disposed || parsed === DISPOSED_SENTINEL) {
          return handle;
        }
        applyGrids(parsed);
        return handle;
      })
      .catch((err) => {
        dispose();
        throw err;
      });
  }

  return handle;
}
