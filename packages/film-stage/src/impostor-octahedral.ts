import * as THREE from "three";

import { createCompressedOrFallbackTexture } from "./bc3";
import { addMaterialHook, type MaterialHookHandle } from "./material-hooks";

export type OctahedralImpostorSystem = "depth" | "sphere";
export type OctahedralImpostorPivot = "bounds" | "trunk";

export interface OctahedralImpostorPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

export interface OctahedralImpostorSubject {
  parts: readonly OctahedralImpostorPart[];
}

export interface OctahedralImpostorBakeOptions {
  grid?: number;
  tile?: number;
  supersample?: number;
  padding?: number;
  system?: OctahedralImpostorSystem;
  pivot?: OctahedralImpostorPivot;
  captureCutoff?: number;
  normalStrength?: number;
  occlusion?: number;
  leafMask?: boolean;
  compress?: boolean;
}

export interface OctahedralImpostorAtlas {
  pigment: THREE.Texture;
  details: THREE.Texture;
  target: THREE.WebGLRenderTarget | null;
  center: THREE.Vector3;
  radius: number;
  grid: number;
  tile: number;
  size: number;
  system: OctahedralImpostorSystem;
  colourFormat: "bc3" | "rgba8" | "render-target";
  bytes: number;
  leafMask: boolean;
  dispose: () => void;
}

export interface OctahedralImpostorInstance {
  x: number;
  y: number;
  z: number;
  turn?: number;
  scale?: number;
  scaleX?: number;
  scaleY?: number;
  scaleZ?: number;
  color?: THREE.ColorRepresentation;
}

export interface OctahedralImpostorForestOptions extends OctahedralImpostorBakeOptions {
  name?: string;
  atlas?: OctahedralImpostorAtlas;
  parallaxSteps?: number;
  parallaxScale?: number;
  cutoff?: number;
  softness?: number;
  brightness?: number;
  saturation?: number;
  roughnessBias?: number;
  fade?: number;
  adaptive?: boolean;
  dither?: boolean;
  windStrength?: number;
  windDirection?: number;
  treeHeight?: number;
  envMapIntensity?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface OctahedralImpostorForestHandle {
  mesh: THREE.InstancedMesh;
  atlas: OctahedralImpostorAtlas;
  material: THREE.MeshStandardMaterial;
  customDepthMaterial: THREE.ShaderMaterial;
  customDistanceMaterial: THREE.ShaderMaterial;
  uniforms: Record<string, THREE.IUniform>;
  update: (t: number, windStrength?: number, windDirection?: number) => void;
  setFade: (fade: number) => void;
  setInstanceVisible: (index: number, visible: boolean, tint?: THREE.ColorRepresentation) => void;
  dispose: () => void;
}

export interface CanopySkylightOptions {
  wood?: THREE.BufferGeometry;
  radius?: number;
  density?: number;
  minLight?: number;
  maxLight?: number;
  multiplyExisting?: boolean;
}

const UP = new THREE.Vector3(0, 1, 0);

const OCT_ENCODE_GLSL = `vec2 impOct(vec3 n) {
  n /= max(dot(abs(n), vec3(1.0)), 1e-6);
  if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * mix(vec2(-1.0), vec2(1.0), step(vec2(0.0), n.xy));
  return n.xy * 0.5 + 0.5;
}`;

const OCT_DECODE_GLSL = `vec3 impUnfold(vec2 p) {
  p = p * 2.0 - 1.0;
  vec3 n = vec3(p, 1.0 - abs(p.x) - abs(p.y));
  n.xy -= sign(n.xy) * max(0.0, -n.z);
  return normalize(n);
}`;

const RESOLVE_VERT = `out vec2 vTex;
void main() {
  vTex = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const RESOLVE_FRAG = `${OCT_ENCODE_GLSL}
${OCT_DECODE_GLSL}
in vec2 vTex;
uniform sampler2D uBase;
uniform sampler2D uSurface;
layout(location = 0) out vec4 outBase;
layout(location = 1) out vec4 outSurface;
void main() {
  ivec2 px = ivec2(vTex * vec2(textureSize(uBase, 0)) / float(SS)) * SS;
  outBase = vec4(0.0);
  outSurface = vec4(0.0);
  vec3 n = vec3(0.0);
  for (int i = 0; i < SS; i++) {
    for (int j = 0; j < SS; j++) {
      vec4 c = texelFetch(uBase, px + ivec2(i, j), 0);
      vec4 s = texelFetch(uSurface, px + ivec2(i, j), 0);
      outBase += c;
      outSurface += s;
      n += impUnfold(s.xy) * c.a;
    }
  }
  if (dot(n, n) > 1e-5) outSurface.xy = impOct(n) * outBase.a;
  float inv = 1.0 / float(SS * SS);
  outBase *= inv;
  outSurface *= inv;
}`;

function captureDirection(i: number, j: number, grid: number, system: OctahedralImpostorSystem): THREE.Vector3 {
  let x = (i + j) / (grid - 1) - 1;
  let z = (i - j) / (grid - 1);
  if (system === "sphere") {
    x = (2 * i) / (grid - 1) - 1;
    z = (2 * j) / (grid - 1) - 1;
  }
  const y = 1 - Math.abs(x) - Math.abs(z);
  if (system === "sphere" && y < 0) {
    x += Math.sign(x) * y;
    z += Math.sign(z) * y;
  }
  return new THREE.Vector3(x, system === "sphere" ? y : Math.max(0, y), z).normalize();
}

function createCaptureMaterial(
  geo: THREE.BufferGeometry,
  srcMat: THREE.Material,
  opts: Required<Pick<OctahedralImpostorBakeOptions, "captureCutoff" | "normalStrength" | "occlusion" | "leafMask">>,
  isLeaf: boolean,
): THREE.ShaderMaterial {
  const std = srcMat as THREE.MeshStandardMaterial;
  const hasUv = Boolean(geo.getAttribute("uv"));
  const hasNormal = Boolean(geo.getAttribute("normal"));
  const hasColor = Boolean(geo.getAttribute("color"));
  const hasAlbedo = Boolean(std.map);
  const hasNormals = Boolean(std.normalMap);
  const hasOrm = Boolean(std.aoMap ?? std.roughnessMap);

  const vert = `out vec2 vCapUv;
out vec3 vCapN;
out vec3 vCapTint;
out vec3 vCapPoint;
void main() {
  vCapUv = ${hasUv ? "uv" : "vec2(0.0)"};
  vec3 capN = ${hasNormal ? "normal" : "vec3(0.0, 1.0, 0.0)"};
  vCapN = normalize(transpose(inverse(mat3(modelMatrix))) * capN);
  vCapTint = ${hasColor ? "color.rgb" : "vec3(1.0)"};
  vCapPoint = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

  const frag = `uniform sampler2D uCapAlbedo;
uniform sampler2D uCapNormals;
uniform sampler2D uCapOrm;
uniform vec3 uCapColor;
uniform float uCapRoughness;
uniform float uCapCutoff;
uniform float uCapNormalStrength;
uniform float uCapOcclusion;
uniform bool uCapLeaf;
in vec2 vCapUv;
in vec3 vCapN;
in vec3 vCapTint;
in vec3 vCapPoint;
layout(location = 0) out vec4 baseOut;
layout(location = 1) out vec4 dataOut;
${OCT_ENCODE_GLSL}
void main() {
  vec4 c = ${hasAlbedo ? "texture(uCapAlbedo, vCapUv)" : "vec4(1.0)"};
  if (uCapLeaf && c.a < uCapCutoff) discard;
  vec3 mapN = ${hasNormals ? "texture(uCapNormals, vCapUv).xyz * 2.0 - 1.0" : "vec3(0.0, 0.0, 1.0)"};
  vec2 prop = ${hasOrm ? "texture(uCapOrm, vCapUv).rg" : "vec2(1.0, uCapRoughness)"};
  vec3 n = normalize(vCapN);
  ${
    hasNormals
      ? `vec3 dx = dFdx(vCapPoint);
  vec3 dy = dFdy(vCapPoint);
  vec2 u = dFdx(vCapUv);
  vec2 v = dFdy(vCapUv);
  vec3 tx = cross(dy, n);
  vec3 ty = cross(n, dx);
  vec3 t = tx * u.x + ty * v.x;
  vec3 b = tx * u.y + ty * v.y;
  float inv = inversesqrt(max(1e-9, max(dot(t, t), dot(b, b))));
  n = normalize(n * max(mapN.z, 0.01) + (t * mapN.x + b * mapN.y) * inv * uCapNormalStrength);`
      : ""
  }
  #ifdef USE_REVERSED_DEPTH_BUFFER
    float capDepth = 1.0 - gl_FragCoord.z;
  #else
    float capDepth = gl_FragCoord.z;
  #endif
  vec3 base = clamp(c.rgb * uCapColor * vCapTint, 0.0, 1.0);
  baseOut = vec4(sqrt(base * mix(1.0, prop.r, uCapOcclusion)), 1.0);
  dataOut = vec4(impOct(n), capDepth, ${opts.leafMask ? "uCapLeaf ? 1.0 : 0.0" : "prop.g"});
}`;

  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    vertexColors: hasColor,
    uniforms: {
      uCapAlbedo: { value: std.map ?? null },
      uCapNormals: { value: std.normalMap ?? null },
      uCapOrm: { value: std.aoMap ?? std.roughnessMap ?? null },
      uCapColor: { value: std.color ? std.color.clone() : new THREE.Color(1, 1, 1) },
      uCapRoughness: { value: typeof std.roughness === "number" ? std.roughness : 0.78 },
      uCapCutoff: { value: opts.captureCutoff },
      uCapNormalStrength: { value: opts.normalStrength },
      uCapOcclusion: { value: opts.occlusion },
      uCapLeaf: { value: isLeaf },
    },
    vertexShader: vert,
    fragmentShader: frag,
  });
}

function collectSubjectParts(subject: THREE.Object3D | OctahedralImpostorSubject): {
  parts: {
    geometry: THREE.BufferGeometry;
    material: THREE.Material;
    isLeaf: boolean;
    relMatrix: THREE.Matrix4;
  }[];
} {
  const parts: {
    geometry: THREE.BufferGeometry;
    material: THREE.Material;
    isLeaf: boolean;
    relMatrix: THREE.Matrix4;
  }[] = [];
  if ("parts" in subject) {
    for (const part of subject.parts) {
      const m = part.material as THREE.MeshStandardMaterial;
      const isLeaf = (m.alphaTest ?? 0) > 0 || /leaf|foliage/i.test(m.name);
      parts.push({
        geometry: part.geometry,
        material: part.material,
        isLeaf,
        relMatrix: new THREE.Matrix4(),
      });
    }
    return { parts };
  }
  subject.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(subject.matrixWorld).invert();
  subject.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const m = Array.isArray(obj.material) ? obj.material[0] : obj.material;
    if (!m) return;
    const std = m as THREE.MeshStandardMaterial;
    const isLeaf =
      (std.alphaTest ?? 0) > 0 || /leaf|foliage/i.test(obj.name) || /leaf|foliage/i.test(std.name);
    const relMatrix = new THREE.Matrix4().multiplyMatrices(invRoot, obj.matrixWorld);
    parts.push({ geometry: obj.geometry, material: m, isLeaf, relMatrix });
  });
  return { parts };
}

export function bakeOctahedralImpostorAtlas(
  renderer: THREE.WebGLRenderer,
  subject: THREE.Object3D | OctahedralImpostorSubject,
  opts: OctahedralImpostorBakeOptions = {},
): OctahedralImpostorAtlas {
  const grid = Math.min(13, Math.max(3, Math.round(opts.grid ?? 5)));
  const tile = Math.min(1024, Math.max(32, Math.round(opts.tile ?? 192)));
  const supersample = Math.min(4, Math.max(1, Math.round(opts.supersample ?? 2)));
  const padding = Math.min(12, Math.max(1, Math.round(opts.padding ?? 2)));
  const system: OctahedralImpostorSystem = opts.system === "sphere" ? "sphere" : "depth";
  const pivot: OctahedralImpostorPivot = opts.pivot === "trunk" ? "trunk" : "bounds";
  const leafMask = Boolean(opts.leafMask);
  const captureCutoff = Math.min(0.99, Math.max(0.01, opts.captureCutoff ?? 0.43));
  const normalStrength = Math.min(2, Math.max(0, opts.normalStrength ?? 1));
  const occlusion = Math.min(1, Math.max(0, opts.occlusion ?? 0.55));
  const size = grid * tile;

  const maxTex = renderer.capabilities?.maxTextureSize ?? 4096;
  if (size > maxTex || tile * supersample > maxTex) {
    throw new RangeError(`Impostor atlas exceeds renderer maxTextureSize (${maxTex})`);
  }

  const { parts } = collectSubjectParts(subject);
  if (parts.length === 0) {
    throw new Error("bakeOctahedralImpostorAtlas: subject contains no renderable parts");
  }

  const box = new THREE.Box3();
  const pos = new THREE.Vector3();
  for (const part of parts) {
    const attr = part.geometry.getAttribute("position");
    if (!attr) continue;
    for (let i = 0; i < attr.count; i++) {
      box.expandByPoint(pos.fromBufferAttribute(attr, i).applyMatrix4(part.relMatrix));
    }
  }
  const center = box.isEmpty() ? new THREE.Vector3(0, 1, 0) : box.getCenter(new THREE.Vector3());
  if (pivot === "trunk") center.set(0, center.y, 0);

  let maxSq = 0;
  for (const part of parts) {
    const attr = part.geometry.getAttribute("position");
    if (!attr) continue;
    for (let i = 0; i < attr.count; i++) {
      pos.fromBufferAttribute(attr, i).applyMatrix4(part.relMatrix);
      maxSq = Math.max(maxSq, center.distanceToSquared(pos));
    }
  }
  const radius = (Math.max(0.25, Math.sqrt(maxSq)) * tile) / Math.max(1, tile - 2 * padding);

  const captureScene = new THREE.Scene();
  const captureMats: THREE.ShaderMaterial[] = [];
  for (const part of parts) {
    const mat = createCaptureMaterial(
      part.geometry,
      part.material,
      { captureCutoff, normalStrength, occlusion, leafMask },
      part.isLeaf,
    );
    captureMats.push(mat);
    const mesh = new THREE.Mesh(part.geometry, mat);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(part.relMatrix);
    mesh.matrixWorld.copy(part.relMatrix);
    mesh.frustumCulled = false;
    captureScene.add(mesh);
  }

  const camera = new THREE.OrthographicCamera(-radius, radius, radius, -radius, radius, 3 * radius);
  const temp = new THREE.WebGLRenderTarget(tile * supersample, tile * supersample, {
    count: 2,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  const target = new THREE.WebGLRenderTarget(size, size, {
    count: 2,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
  const resolveMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    defines: { SS: supersample },
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uBase: { value: temp.textures[0] },
      uSurface: { value: temp.textures[1] },
    },
    vertexShader: RESOLVE_VERT,
    fragmentShader: RESOLVE_FRAG,
  });
  const resolveGeo = new THREE.PlaneGeometry(2, 2);
  const resolveMesh = new THREE.Mesh(resolveGeo, resolveMat);
  resolveMesh.frustumCulled = false;

  const oldTarget = renderer.getRenderTarget();
  const oldFace = renderer.getActiveCubeFace?.() ?? 0;
  const oldLevel = renderer.getActiveMipmapLevel?.() ?? 0;
  const oldAutoClear = renderer.autoClear;
  const oldClearColor = renderer.getClearColor(new THREE.Color());
  const oldClearAlpha = renderer.getClearAlpha();
  const oldXr = renderer.xr?.enabled ?? false;

  let captureOk = false;
  try {
    if (renderer.xr) renderer.xr.enabled = false;
    renderer.autoClear = false;
    renderer.setClearColor(0, 0);
    const views = grid * grid;
    for (let cursor = 0; cursor < views; cursor++) {
      const i = cursor % grid;
      const j = Math.floor(cursor / grid);
      const d = captureDirection(i, j, grid, system);
      camera.position.copy(center).addScaledVector(d, 2 * radius);
      camera.up.copy(Math.abs(d.y) > 0.99999 ? new THREE.Vector3(0, 0, -Math.sign(d.y)) : UP);
      camera.lookAt(center);
      camera.updateMatrixWorld(true);

      renderer.setRenderTarget(temp);
      renderer.clear();
      renderer.render(captureScene, camera);

      target.viewport.set(i * tile, j * tile, tile, tile);
      renderer.setRenderTarget(target);
      renderer.render(resolveMesh, camera);
    }
    target.viewport.set(0, 0, size, size);
    captureOk = true;
  } finally {
    if (typeof renderer.setRenderTarget === "function") {
      if (oldTarget && oldFace !== undefined && oldLevel !== undefined) {
        renderer.setRenderTarget(oldTarget, oldFace, oldLevel);
      } else {
        renderer.setRenderTarget(oldTarget);
      }
    }
    renderer.autoClear = oldAutoClear;
    renderer.setClearColor(oldClearColor, oldClearAlpha);
    if (renderer.xr) renderer.xr.enabled = oldXr;
    for (const m of captureMats) m.dispose();
    resolveGeo.dispose();
    resolveMat.dispose();
    temp.dispose();
    if (!captureOk) target.dispose();
  }

  const canReadback =
    opts.compress !== false && typeof renderer.readRenderTargetPixels === "function";
  if (canReadback) {
    const rawBytes = size * size * 4;
    const colourRGBA = new Uint8Array(rawBytes);
    const surfaceRGBA = new Uint8Array(rawBytes);
    let pigment: THREE.CompressedTexture | THREE.DataTexture | null = null;
    let details: THREE.DataTexture | null = null;
    try {
      renderer.readRenderTargetPixels(target, 0, 0, size, size, colourRGBA, 0, 0);
      renderer.readRenderTargetPixels(target, 0, 0, size, size, surfaceRGBA, 0, 1);

      pigment = createCompressedOrFallbackTexture(colourRGBA, size, size, renderer, {
        premultiplied: true,
        flipY: false,
      });
      details = new THREE.DataTexture(
        surfaceRGBA,
        size,
        size,
        THREE.RGBAFormat,
        THREE.UnsignedByteType,
      );
      details.minFilter = THREE.LinearFilter;
      details.magFilter = THREE.LinearFilter;
      details.generateMipmaps = false;
      details.flipY = false;
      details.needsUpdate = true;
      details.userData = { ...details.userData, owned: true };
      target.dispose();

      const useBC3 = pigment instanceof THREE.CompressedTexture;
      const colourBytes =
        pigment instanceof THREE.CompressedTexture
          ? pigment.mipmaps[0]!.data.byteLength
          : colourRGBA.byteLength;
      const finalPigment = pigment;
      const finalDetails = details;
      let disposed = false;
      return {
        pigment: finalPigment,
        details: finalDetails,
        target: null,
        center,
        radius,
        grid,
        tile,
        size,
        system,
        colourFormat: useBC3 ? "bc3" : "rgba8",
        bytes: colourBytes + surfaceRGBA.byteLength,
        leafMask,
        dispose() {
          if (disposed) return;
          disposed = true;
          finalPigment.dispose();
          finalDetails.dispose();
        },
      };
    } catch {
      pigment?.dispose();
      details?.dispose();
    }
  }

  let disposed = false;
  return {
    pigment: target.textures[0]!,
    details: target.textures[1]!,
    target,
    center,
    radius,
    grid,
    tile,
    size,
    system,
    colourFormat: "render-target",
    bytes: size * size * 8,
    leafMask,
    dispose() {
      if (disposed) return;
      disposed = true;
      target.dispose();
    },
  };
}

const IMPOSTOR_SHARED_GLSL = `uniform float uImpGrid, uImpTile, uImpRadius;
uniform vec3 uImpCenter;
uniform float uTime, uWindStrength, uTreeHeight;
uniform vec2 uWindDir;
varying vec3 vImpPoint;
flat varying vec3 vImpTowardEye;
flat varying vec3 vImpLocalEye;
flat varying mat3 vImpRotation;
flat varying vec3 vImpEyeCenter;
flat varying float vImpExtent;
flat varying vec3 vImpTint;
#ifdef ADAPTIVE_VIEW
  flat varying float vImpDetail;
#endif
mat3 impBasis(vec3 d) {
  vec3 right = abs(d.y) > 0.99999 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), d));
  return mat3(right, cross(d, right), d);
}
vec2 impComputeWindLean(mat4 m) {
  if (uWindStrength <= 0.0) return vec2(0.0);
  vec3 rootW = m[3].xyz;
  float ph = dot(rootW.xz, vec2(0.21, 0.33));
  float gust = sin(uTime * 1.72 + ph) + 0.42 * sin(uTime * 2.45 + ph * 1.7);
  float sway = uWindStrength * min(1.0, uTreeHeight * 0.55) * (0.084 + 0.112 * gust);
  vec2 wX = m[0].xz;
  vec2 wZ = m[2].xz;
  float det2 = wX.x * wZ.y - wX.y * wZ.x;
  vec2 localWind = uWindDir;
  if (abs(det2) > 1e-6) {
    localWind = normalize(vec2(dot(uWindDir, vec2(wZ.y, -wZ.x)), dot(uWindDir, vec2(-wX.y, wX.x)))) * sign(det2);
  }
  return localWind * sway;
}`;

const IMPOSTOR_FRAG_SAMPLING_GLSL = `${OCT_DECODE_GLSL}
uniform mat4 projectionMatrix;
uniform sampler2D uImpPigment, uImpDetails;
uniform float uImpParallaxScale, uImpCutoff, uImpSoftness, uImpBrightness, uImpSaturation, uImpRoughnessBias, uImpFade;
vec2 impCoord(vec2 id, vec2 xy) {
  vec2 uv = xy * 0.5 + 0.5;
  return (id + clamp(uv, vec2(0.5 / uImpTile), vec2(1.0 - 0.5 / uImpTile))) / uImpGrid;
}
float impBayer2(vec2 p) {
  vec2 i = mod(floor(p), 2.0);
  return 2.0 * i.x + 3.0 * i.y - 4.0 * i.x * i.y;
}
struct ImpSample {
  vec3 colorSum;
  vec3 normalSum;
  float depthSum;
  float coverage;
  float roughSum;
};
void impTap(vec2 id, float weight, vec3 ray, inout ImpSample acc) {
  if (weight < 0.001) return;
  #ifdef OCT_VIEW
    vec3 d = impUnfold(id / (uImpGrid - 1.0)).xzy;
  #else
    vec2 k = id / (uImpGrid - 1.0);
    vec2 h = vec2(k.x + k.y - 1.0, k.x - k.y);
    vec3 d = normalize(vec3(h.x, max(0.0, 1.0 - abs(h.x) - abs(h.y)), h.y));
  #endif
  mat3 frame = transpose(impBasis(d));
  vec3 q = frame * vImpPoint;
  vec3 v = frame * ray;
  vec2 uv = impCoord(id, q.xy);
  vec4 c = texture2D(uImpPigment, uv);
  vec4 s = texture2D(uImpDetails, uv);
  float denom = max(0.35, v.z);
  #if PARALLAX_STEPS > 0
    #ifdef ADAPTIVE_VIEW
      if (vImpDetail > 0.0) {
    #endif
    vec2 probe = q.xy;
    for (int stepIndex = 0; stepIndex < PARALLAX_STEPS; stepIndex++) {
      float z = c.a > 0.06 ? 1.0 - 2.0 * s.b / c.a : 0.0;
      vec2 next = q.xy + v.xy * (uImpParallaxScale * (z - q.z) / denom);
      if (stepIndex > 0) {
        if (length(next - probe) * uImpTile < 0.5) break;
        next = mix(probe, next, 0.65);
      }
      probe = next;
      vec2 corrected = impCoord(id, next);
      vec4 cc = texture2D(uImpPigment, corrected);
      vec4 ss = texture2D(uImpDetails, corrected);
      if (cc.a <= 0.05) {
        #ifdef ADAPTIVE_VIEW
          if (stepIndex == 0) weight *= 1.0 - 0.28 * vImpDetail;
        #else
          if (stepIndex == 0) weight *= 0.72;
        #endif
        break;
      }
      #ifdef ADAPTIVE_VIEW
        c = mix(c, cc, vImpDetail);
        s = mix(s, ss, vImpDetail);
      #else
        c = cc;
        s = ss;
      #endif
    }
    #ifdef ADAPTIVE_VIEW
      }
    #endif
  #endif
  if (c.a < 0.004) return;
  s /= c.a;
  float w = c.a * weight;
  acc.normalSum += impUnfold(s.rg) * w;
  acc.depthSum += clamp((1.0 - 2.0 * s.b - q.z) / denom, -1.0, 1.0) * w;
  vec3 albedo = c.rgb / c.a;
  #ifdef TG_LEAF_MASK
    float leaves = clamp(s.a, 0.0, 1.0);
    acc.colorSum += albedo * albedo * w * mix(vec3(1.0), vImpTint, leaves);
    s.a = mix(0.88, 0.62, leaves);
  #else
    acc.colorSum += albedo * albedo * w * vImpTint;
  #endif
  acc.roughSum += s.a * w;
  acc.coverage += w;
}
ImpSample impEvaluate() {
  ImpSample acc = ImpSample(vec3(0.0), vec3(0.0), 0.0, 0.0, 0.0);
  #ifdef OCT_VIEW
    vec3 d = vImpTowardEye / max(dot(abs(vImpTowardEye), vec3(1.0)), 1e-6);
    vec2 fOct = d.xz;
    if (d.y < 0.0) fOct = (1.0 - abs(fOct.yx)) * mix(vec2(-1.0), vec2(1.0), step(vec2(0.0), fOct));
    vec2 p = clamp(0.5 + 0.5 * fOct, 0.0, 1.0) * (uImpGrid - 1.0);
  #else
    vec3 d = normalize(vec3(vImpTowardEye.x, max(0.0, vImpTowardEye.y), vImpTowardEye.z) + vec3(0.0, 1e-5, 0.0));
    d /= dot(abs(d), vec3(1.0));
    vec2 p = (0.5 + 0.5 * vec2(d.x + d.z, d.x - d.z)) * (uImpGrid - 1.0);
  #endif
  bool isOrtho = projectionMatrix[3][3] > 0.5;
  vec3 ray = isOrtho ? vImpTowardEye : normalize(vImpLocalEye - vImpPoint * vImpExtent);
  #ifdef ADAPTIVE_VIEW
    if (vImpDetail <= 0.0) {
      impTap(floor(p + 0.5), 1.0, ray, acc);
    } else {
  #endif
  vec2 a = min(floor(p), vec2(uImpGrid - 2.0));
  vec2 f = clamp(p - a, 0.0, 1.0);
  #ifdef ADAPTIVE_VIEW
    f = mix(floor(f + 0.5), f, vImpDetail);
  #endif
  impTap(a, 1.0 - max(f.x, f.y), ray, acc);
  impTap(a + (f.x > f.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0)), abs(f.x - f.y), ray, acc);
  impTap(a + 1.0, min(f.x, f.y), ray, acc);
  #ifdef ADAPTIVE_VIEW
    }
  #endif
  float threshold = uImpCutoff;
  #ifdef DITHER_VIEW
    vec2 pixel = floor(gl_FragCoord.xy);
    float rank = 4.0 * impBayer2(pixel) + impBayer2(floor(pixel * 0.5));
    threshold = clamp(uImpCutoff + uImpSoftness * ((rank + 0.5) / 16.0 - 0.5), 0.005, 0.995);
  #endif
  if (acc.coverage < 0.004 || acc.coverage < threshold) discard;
  if (uImpFade < 1.0) {
    vec2 fp = floor(gl_FragCoord.xy);
    float frank = 4.0 * impBayer2(fp) + impBayer2(floor(fp * 0.5));
    if ((frank + 0.5) / 16.0 > uImpFade) discard;
  }
  vec3 hit = vImpEyeCenter + vImpExtent * vImpRotation * (vImpPoint + ray * (acc.depthSum / acc.coverage));
  vec4 impClip = projectionMatrix * vec4(hit, 1.0);
  #ifdef USE_REVERSED_DEPTH_BUFFER
    gl_FragDepth = clamp(impClip.z / impClip.w, 0.0, 1.0);
  #else
    gl_FragDepth = clamp(0.5 + 0.5 * impClip.z / impClip.w, 0.0, 1.0);
  #endif
  return acc;
}`;

const SHADOW_VERT = `#include <common>
${IMPOSTOR_SHARED_GLSL}
void main() {
  vImpTint = vec3(1.0);
  #ifdef USE_INSTANCING_COLOR
    vImpTint = instanceColor;
    if (vImpTint.r < 0.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }
  #endif
  mat4 impWorld = modelMatrix;
  mat4 mv = modelViewMatrix;
  #ifdef USE_INSTANCING
    impWorld = impWorld * instanceMatrix;
    mv = mv * instanceMatrix;
  #endif
  vec2 impLean = impComputeWindLean(impWorld);
  mv[1] += mv[0] * impLean.x + mv[2] * impLean.y;
  vImpEyeCenter = (mv * vec4(uImpCenter, 1.0)).xyz;
  float impScale = max(length(mv[0].xyz), 1e-6);
  vImpExtent = impScale * uImpRadius;
  vImpRotation = mat3(mv) / impScale;
  bool impOrtho = projectionMatrix[3][3] > 0.5;
  vImpLocalEye = inverse(vImpRotation) * (impOrtho ? vec3(0.0, 0.0, 1.0) : -vImpEyeCenter);
  vImpTowardEye = normalize(vImpLocalEye);
  #ifdef ADAPTIVE_VIEW
    float impSize = uImpRadius * max(impScale, max(length(mv[1].xyz), length(mv[2].xyz)));
    float impFrac = impSize * projectionMatrix[1][1] / (impOrtho ? 1.0 : max(0.001, length(vImpEyeCenter)));
    vImpDetail = smoothstep(0.055, 0.115, impFrac);
  #endif
  float impZoom = impOrtho ? 1.0 : inversesqrt(max(0.5, 1.0 - vImpExtent * vImpExtent / max(dot(vImpEyeCenter, vImpEyeCenter), 1e-6)));
  vImpPoint = impBasis(vImpTowardEye) * vec3(position.xy * impZoom / uImpRadius, 0.0);
  gl_Position = projectionMatrix * vec4(vImpEyeCenter + vImpRotation * vImpPoint * vImpExtent, 1.0);
}`;

const DEPTH_FRAG = `#include <common>
#include <packing>
${IMPOSTOR_SHARED_GLSL}
${IMPOSTOR_FRAG_SAMPLING_GLSL}
void main() {
  impEvaluate();
  #if DEPTH_PACKING == 3201
    gl_FragColor = packDepthToRGBA(gl_FragDepth);
  #else
    gl_FragColor = vec4(vec3(gl_FragDepth), 1.0);
  #endif
}`;

const DISTANCE_FRAG = `#include <common>
#include <packing>
${IMPOSTOR_SHARED_GLSL}
${IMPOSTOR_FRAG_SAMPLING_GLSL}
void main() {
  impEvaluate();
  gl_FragColor = packDepthToRGBA(gl_FragDepth);
}`;

function isImpostorAtlas(
  input: THREE.Object3D | OctahedralImpostorSubject | OctahedralImpostorAtlas,
): input is OctahedralImpostorAtlas {
  return (
    typeof input === "object" &&
    input !== null &&
    "pigment" in input &&
    "details" in input &&
    "center" in input &&
    "radius" in input
  );
}

export function buildOctahedralImpostorForest(
  renderer: THREE.WebGLRenderer,
  subjectOrAtlas: THREE.Object3D | OctahedralImpostorSubject | OctahedralImpostorAtlas,
  instances: readonly OctahedralImpostorInstance[] | readonly THREE.Matrix4[] | Float32Array,
  opts: OctahedralImpostorForestOptions = {},
): OctahedralImpostorForestHandle {
  const ownsAtlas = !opts.atlas && !isImpostorAtlas(subjectOrAtlas);
  const atlas =
    opts.atlas ??
    (isImpostorAtlas(subjectOrAtlas)
      ? subjectOrAtlas
      : bakeOctahedralImpostorAtlas(renderer, subjectOrAtlas, opts));

  const count =
    instances instanceof Float32Array ? Math.floor(instances.length / 16) : instances.length;
  const capacity = Math.max(1, count);

  const geometry = new THREE.PlaneGeometry(2 * atlas.radius, 2 * atlas.radius);
  geometry.boundingSphere = new THREE.Sphere(atlas.center.clone(), atlas.radius * 1.08);
  geometry.boundingBox = geometry.boundingSphere.getBoundingBox(new THREE.Box3());

  const parallaxSteps = Math.min(6, Math.max(0, Math.round(opts.parallaxSteps ?? 1)));
  const adaptive = opts.adaptive ?? true;
  const dither = opts.dither ?? false;

  const defines: Record<string, number> = {
    PARALLAX_STEPS: parallaxSteps,
  };
  if (atlas.system === "sphere") defines.OCT_VIEW = 1;
  if (adaptive) defines.ADAPTIVE_VIEW = 1;
  if (atlas.leafMask) defines.TG_LEAF_MASK = 1;
  if (dither) defines.DITHER_VIEW = 1;

  const windDirRad = opts.windDirection ?? 0;
  const uniforms: Record<string, THREE.IUniform> = {
    uImpPigment: { value: atlas.pigment },
    uImpDetails: { value: atlas.details },
    uImpCenter: { value: atlas.center },
    uImpRadius: { value: atlas.radius },
    uImpGrid: { value: atlas.grid },
    uImpTile: { value: atlas.tile },
    uImpParallaxScale: { value: opts.parallaxScale ?? 1.0 },
    uImpCutoff: { value: opts.cutoff ?? 0.39 },
    uImpSoftness: { value: opts.softness ?? 0.22 },
    uImpBrightness: { value: opts.brightness ?? 1.0 },
    uImpSaturation: { value: opts.saturation ?? 1.0 },
    uImpRoughnessBias: { value: opts.roughnessBias ?? 0.0 },
    uImpFade: { value: opts.fade ?? 1.0 },
    uTime: { value: 0 },
    uWindStrength: { value: Math.max(0, opts.windStrength ?? 0.35) },
    uWindDir: { value: new THREE.Vector2(Math.cos(windDirRad), Math.sin(windDirRad)) },
    uTreeHeight: { value: Math.max(0.5, opts.treeHeight ?? atlas.center.y + atlas.radius) },
  };

  const material = new THREE.MeshStandardMaterial({
    name: `${opts.name ?? "octahedral-impostor"}-material`,
    roughness: 0.78,
    metalness: 0,
    envMapIntensity: opts.envMapIntensity ?? 1.0,
    side: THREE.FrontSide,
    shadowSide: THREE.DoubleSide,
  });
  material.defines = { ...material.defines, ...defines };

  const hookHandle: MaterialHookHandle = addMaterialHook(material, {
    id: "octahedral-impostor-pbr",
    key: `film-stage-oct-imp-${atlas.system}-${atlas.grid}-${atlas.tile}-${parallaxSteps}-${adaptive}-${atlas.leafMask}-${dither}`,
    uniforms,
    onBeforeCompile(shader) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${IMPOSTOR_SHARED_GLSL}`)
        .replace(
          "#include <project_vertex>",
          `vImpTint = vec3(1.0);
#ifdef USE_INSTANCING_COLOR
  vImpTint = instanceColor;
  if (vImpTint.r < 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
#endif
mat4 impWorld = modelMatrix;
mat4 impMv = modelViewMatrix;
#ifdef USE_INSTANCING
  impWorld = impWorld * instanceMatrix;
  impMv = impMv * instanceMatrix;
#endif
vec2 impLean = impComputeWindLean(impWorld);
impMv[1] += impMv[0] * impLean.x + impMv[2] * impLean.y;
vImpEyeCenter = (impMv * vec4(uImpCenter, 1.0)).xyz;
float impScale = max(length(impMv[0].xyz), 1e-6);
vImpExtent = impScale * uImpRadius;
vImpRotation = mat3(impMv) / impScale;
vImpLocalEye = inverse(vImpRotation) * (isOrthographic ? vec3(0.0, 0.0, 1.0) : -vImpEyeCenter);
vImpTowardEye = normalize(vImpLocalEye);
#ifdef ADAPTIVE_VIEW
  float impSize = uImpRadius * max(impScale, max(length(impMv[1].xyz), length(impMv[2].xyz)));
  float impFrac = impSize * projectionMatrix[1][1] / (isOrthographic ? 1.0 : max(0.001, length(vImpEyeCenter)));
  vImpDetail = smoothstep(0.055, 0.115, impFrac);
#endif
float impZoom = isOrthographic ? 1.0 : inversesqrt(max(0.5, 1.0 - vImpExtent * vImpExtent / max(dot(vImpEyeCenter, vImpEyeCenter), 1e-6)));
vImpPoint = impBasis(vImpTowardEye) * vec3(position.xy * impZoom / uImpRadius, 0.0);
vec4 mvPosition = vec4(vImpEyeCenter + vImpRotation * vImpPoint * vImpExtent, 1.0);
gl_Position = projectionMatrix * mvPosition;`,
        )
        .replace(
          "#include <worldpos_vertex>",
          `#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
  mat4 impWm = modelMatrix;
  #ifdef USE_INSTANCING
    impWm = impWm * instanceMatrix;
  #endif
  impWm[1] += impWm[0] * impLean.x + impWm[2] * impLean.y;
  vec3 impWorldCenter = (impWm * vec4(uImpCenter, 1.0)).xyz;
  float impWScale = max(length(impWm[0].xyz), 1e-6);
  mat3 impWRot = mat3(impWm) / impWScale;
  vec4 worldPosition = vec4(impWorldCenter + impWRot * vImpPoint * (impWScale * uImpRadius), 1.0);
#endif`,
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>\n${IMPOSTOR_SHARED_GLSL}\n${IMPOSTOR_FRAG_SAMPLING_GLSL}`,
        )
        .replace(
          "#include <map_fragment>",
          `ImpSample imp = impEvaluate();
vec3 impBase = imp.colorSum / imp.coverage;
float impGrey = dot(impBase, vec3(0.2126, 0.7152, 0.0722));
impBase = max(vec3(0.0), mix(vec3(impGrey), impBase, uImpSaturation)) * uImpBrightness;
diffuseColor = vec4(impBase, 1.0);`,
        )
        .replace("#include <color_fragment>", "")
        .replace(
          "#include <roughnessmap_fragment>",
          `float roughnessFactor = clamp(imp.roughSum / imp.coverage + uImpRoughnessBias, 0.12, 1.0);`,
        )
        .replace(
          "#include <normal_fragment_begin>",
          `#include <normal_fragment_begin>
normal = normalize(vImpRotation * imp.normalSum);
nonPerturbedNormal = normal;`,
        );
    },
  });

  const shadowDefines = { ...defines, DEPTH_ONLY: 1 };
  const customDepthMaterial = new THREE.ShaderMaterial({
    name: `${opts.name ?? "octahedral-impostor"}-depth`,
    uniforms,
    defines: { ...shadowDefines, DEPTH_PACKING: THREE.RGBADepthPacking },
    side: THREE.DoubleSide,
    vertexShader: SHADOW_VERT,
    fragmentShader: DEPTH_FRAG,
  });

  const customDistanceMaterial = new THREE.ShaderMaterial({
    name: `${opts.name ?? "octahedral-impostor"}-distance`,
    uniforms,
    defines: { ...shadowDefines },
    side: THREE.DoubleSide,
    vertexShader: SHADOW_VERT,
    fragmentShader: DISTANCE_FRAG,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = opts.name ?? "octahedral-impostor-forest";
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  mesh.customDepthMaterial = customDepthMaterial;
  mesh.customDistanceMaterial = customDistanceMaterial;
  mesh.count = count;

  if (instances instanceof Float32Array) {
    mesh.instanceMatrix.array.set(instances.subarray(0, count * 16));
    mesh.instanceMatrix.needsUpdate = true;
  } else {
    const dummy = new THREE.Object3D();
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      const item = instances[i]!;
      if (item instanceof THREE.Matrix4) {
        mesh.setMatrixAt(i, item);
        mesh.setColorAt(i, c.setHex(0xffffff));
      } else {
        dummy.position.set(item.x, item.y, item.z);
        dummy.rotation.set(0, item.turn ?? 0, 0);
        const s = item.scale ?? 1;
        dummy.scale.set(item.scaleX ?? s, item.scaleY ?? s, item.scaleZ ?? s);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        c.set(item.color ?? 0xffffff);
        mesh.setColorAt(i, c);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  let disposed = false;
  return {
    mesh,
    atlas,
    material,
    customDepthMaterial,
    customDistanceMaterial,
    uniforms,
    update(t, windStrength, windDirection) {
      if (disposed) return;
      uniforms.uTime!.value = Number.isFinite(t) ? t : 0;
      if (windStrength !== undefined && Number.isFinite(windStrength)) {
        uniforms.uWindStrength!.value = Math.max(0, windStrength);
      }
      if (windDirection !== undefined && Number.isFinite(windDirection)) {
        (uniforms.uWindDir!.value as THREE.Vector2).set(
          Math.cos(windDirection),
          Math.sin(windDirection),
        );
      }
    },
    setFade(fade) {
      if (!Number.isFinite(fade)) throw new RangeError("Invalid impostor fade");
      uniforms.uImpFade!.value = THREE.MathUtils.clamp(fade, 0, 1);
    },
    setInstanceVisible(index, visible, tint = 0xffffff) {
      if (index < 0 || index >= count) return;
      const c = visible ? new THREE.Color(tint) : new THREE.Color(-1, 0, 0);
      mesh.setColorAt(index, c);
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.removeFromParent();
      mesh.dispose();
      hookHandle.dispose();
      geometry.dispose();
      material.dispose();
      customDepthMaterial.dispose();
      customDistanceMaterial.dispose();
      if (ownsAtlas) atlas.dispose();
    },
  };
}

function skylightSweep(
  density: Float32Array,
  light: Float32Array,
  X: number,
  Y: number,
  Z: number,
  extinction: number,
): void {
  const plane = X * Z;
  const column = new Float32Array(plane * 2);
  let total = 0;
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      if (Math.abs(dx) + Math.abs(dz) > 2) continue;
      const distance = Math.hypot(dx, 1, dz);
      const weight = 1 / distance;
      total += weight;
      column.fill(0);
      for (let y = Y - 1; y >= 0; y--) {
        const top = ((y + 1) % 2) * plane;
        const here = (y % 2) * plane;
        for (let z = 0, j = 0; z < Z; z++) {
          for (let x = 0; x < X; x++, j++) {
            const i = y * plane + j;
            const clear = x + dx < 0 || z + dz < 0 || x + dx >= X || z + dz >= Z;
            const above = clear ? 0 : column[top + j + dx + X * dz]!;
            const opticalDepth = density[i]! * distance * extinction;
            column[here + j] = above + opticalDepth;
            light[i]! += weight * Math.exp(-above - 0.5 * opticalDepth);
          }
        }
      }
    }
  }
  for (let i = 0; i < light.length; i++) light[i]! /= total;
}

export function bakeCanopySkylightVertexColors(
  geo: THREE.BufferGeometry,
  opts: CanopySkylightOptions = {},
): THREE.BufferGeometry {
  const posAttr = geo.getAttribute("position");
  if (!posAttr || posAttr.count === 0) return geo;

  const vCount = posAttr.count;
  const crown = new Float32Array(vCount * 3);
  for (let i = 0; i < vCount; i++) {
    crown[i * 3] = posAttr.getX(i);
    crown[i * 3 + 1] = posAttr.getY(i);
    crown[i * 3 + 2] = posAttr.getZ(i);
  }

  const box = new THREE.Box3().setFromBufferAttribute(posAttr as THREE.BufferAttribute);
  const woodPos = opts.wood?.getAttribute("position");
  if (woodPos && woodPos.count > 0) {
    box.union(new THREE.Box3().setFromBufferAttribute(woodPos as THREE.BufferAttribute));
  }

  const minLight = opts.minLight ?? 0;
  const maxLight = opts.maxLight ?? 1;
  const densityParam = opts.density ?? 0.54;
  const radiusParam = Math.min(0.25, Math.max(0.015, opts.radius ?? 0.032));

  const colors = new Float32Array(vCount * 3);
  const existingColor = opts.multiplyExisting ? geo.getAttribute("color") : null;

  if (densityParam <= 0) {
    for (let i = 0; i < vCount; i++) {
      const k = maxLight;
      colors[i * 3] = existingColor ? existingColor.getX(i) * k : k;
      colors[i * 3 + 1] = existingColor ? existingColor.getY(i) * k : k;
      colors[i * 3 + 2] = existingColor ? existingColor.getZ(i) * k : k;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return geo;
  }

  const { min, max } = box;
  const span = Math.max(0.01, max.x - min.x, max.y - min.y, max.z - min.z);
  const s = 1 / (span * radiusParam * 0.55);
  const X = Math.min(192, Math.ceil(s * (max.x - min.x)) + 10);
  const Y = Math.min(192, Math.ceil(s * (max.y - min.y)) + 10);
  const Z = Math.min(192, Math.ceil(s * (max.z - min.z)) + 10);
  const scaleX = (X - 10) / Math.max(1e-5, max.x - min.x);
  const scaleY = (Y - 10) / Math.max(1e-5, max.y - min.y);
  const scaleZ = (Z - 10) / Math.max(1e-5, max.z - min.z);
  const effS = Math.min(s, scaleX, scaleY, scaleZ);

  const plane = X * Z;
  const total = plane * Y;
  let density = new Float32Array(total);
  let tmp = new Float32Array(total);
  const u = (v: number): number => (v - min.x) * effS + 4.5;
  const v = (t: number): number => (t - min.y) * effS + 4.5;
  const w = (z: number): number => (z - min.z) * effS + 4.5;

  for (let i = 0; i < crown.length; i += 3) {
    const ix = Math.max(0, Math.min(X - 1, Math.round(u(crown[i]!))));
    const iy = Math.max(0, Math.min(Y - 1, Math.round(v(crown[i + 1]!))));
    const iz = Math.max(0, Math.min(Z - 1, Math.round(w(crown[i + 2]!))));
    density[ix + iy * plane + iz * X]!++;
  }
  for (let i = 0; i < total; i++) density[i] = Math.sqrt(density[i]!);

  for (const step of [1, X, plane]) {
    for (let i = 2 * step; i < total - 2 * step; i++) {
      tmp[i] =
        (density[i - 2 * step]! +
          4 * density[i - step]! +
          6 * density[i]! +
          4 * density[i + step]! +
          density[i + 2 * step]!) /
        16;
    }
    const swap = density;
    density = tmp;
    tmp = swap;
    tmp.fill(0);
  }

  let average = 0;
  for (let i = 0; i < crown.length; i += 3) {
    const ix = Math.max(0, Math.min(X - 1, Math.round(u(crown[i]!))));
    const iy = Math.max(0, Math.min(Y - 1, Math.round(v(crown[i + 1]!))));
    const iz = Math.max(0, Math.min(Z - 1, Math.round(w(crown[i + 2]!))));
    average += density[ix + iy * plane + iz * X]!;
  }
  average = (3 * average) / Math.max(3, crown.length) || 1;

  const light = tmp;
  skylightSweep(density, light, X, Y, Z, densityParam / average);

  const sampleLight = (a: number, b: number, c: number): number => {
    if (a < 0 || b < 0 || c < 0 || a >= X - 1 || b >= Y - 1 || c >= Z - 1) return 1;
    const x = a | 0;
    const y = b | 0;
    const z = c | 0;
    const i = x + y * plane + z * X;
    const r = a - x;
    const t = b - y;
    const q = c - z;
    const j = i + plane;
    return (
      ((light[i]! * (1 - r) + light[i + 1]! * r) * (1 - q) +
        (light[i + X]! * (1 - r) + light[i + X + 1]! * r) * q) *
        (1 - t) +
      ((light[j]! * (1 - r) + light[j + 1]! * r) * (1 - q) +
        (light[j + X]! * (1 - r) + light[j + X + 1]! * r) * q) *
        t
    );
  };

  for (let i = 0; i < vCount; i++) {
    const raw = Math.min(1, Math.max(0, sampleLight(u(crown[i * 3]!), v(crown[i * 3 + 1]!), w(crown[i * 3 + 2]!))));
    const k = minLight + (maxLight - minLight) * raw;
    colors[i * 3] = existingColor ? existingColor.getX(i) * k : k;
    colors[i * 3 + 1] = existingColor ? existingColor.getY(i) * k : k;
    colors[i * 3 + 2] = existingColor ? existingColor.getZ(i) * k : k;
  }

  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geo;
}
