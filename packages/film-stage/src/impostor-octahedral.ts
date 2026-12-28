import {
  attribute,
  cameraProjectionMatrix,
  dFdx,
  dFdy,
  float,
  modelViewMatrix,
  modelViewProjection,
  modelWorldMatrix,
  normalWorldGeometry,
  positionGeometry,
  positionWorld,
  referenceAttribute,
  screenCoordinate,
  texture,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { createCompressedOrFallbackTexture } from "./bc3";
import { addMaterialHook, type NodeOf } from "./material-hooks";
import type { FilmRenderer } from "./renderer";
import { wgslLibrary } from "./wgsl-library";
import { WgslMaterial, wgslSurface } from "./wgsl-material";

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
  target: THREE.RenderTarget | null;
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
  uniforms: Record<string, { value: any }>;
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

const octahedral = wgslLibrary(`
fn impOct(direction: vec3f) -> vec2f {
  let n = direction / max(dot(abs(direction), vec3f(1.0)), 1e-6);
  let folded = (1.0 - abs(n.yx)) * select(vec2f(-1.0), vec2f(1.0), n.xy >= vec2f(0.0));
  return select(n.xy, folded, n.z < 0.0) * 0.5 + 0.5;
}
fn impUnfold(at: vec2f) -> vec3f {
  let p = at * 2.0 - 1.0;
  let z = 1.0 - abs(p.x) - abs(p.y);
  return normalize(vec3f(p - sign(p) * max(0.0, -z), z));
}
fn impBasis(d: vec3f) -> mat3x3f {
  var right = vec3f(1.0, 0.0, 0.0);
  if (abs(d.y) <= 0.99999) { right = normalize(cross(vec3f(0.0, 1.0, 0.0), d)); }
  return mat3x3f(right, cross(d, right), d);
}
fn impWindLean(place: mat4x4f, time: f32, strength: f32, treeHeight: f32, windDir: vec2f) -> vec2f {
  if (strength <= 0.0) { return vec2f(0.0); }
  let phase = dot(place[3].xz, vec2f(0.21, 0.33));
  let gust = sin(time * 1.72 + phase) + 0.42 * sin(time * 2.45 + phase * 1.7);
  let sway = strength * min(1.0, treeHeight * 0.55) * (0.084 + 0.112 * gust);
  let x = place[0].xz;
  let z = place[2].xz;
  let det = x.x * z.y - x.y * z.x;
  if (abs(det) <= 1e-6) { return windDir * sway; }
  let local = vec2f(dot(windDir, vec2f(z.y, -z.x)), dot(windDir, vec2f(-x.y, x.x)));
  return normalize(local) * sign(det) * sway;
}
fn impLeant(place: mat4x4f, lean: vec2f) -> mat4x4f {
  return mat4x4f(place[0], place[1] + place[0] * lean.x + place[2] * lean.y, place[2], place[3]);
}
fn impLocalEye(view: mat4x4f, center: vec3f, projection: mat4x4f) -> vec3f {
  let size = max(length(view[0].xyz), 1e-6);
  let a = view[0].xyz / size;
  let b = view[1].xyz / size;
  let c = view[2].xyz / size;
  let eye = select(-center, vec3f(0.0, 0.0, 1.0), projection[3][3] > 0.5);
  return vec3f(dot(cross(b, c), eye), dot(cross(c, a), eye), dot(cross(a, b), eye)) / dot(a, cross(b, c));
}
fn impPoint(toEye: vec3f, corner: vec2f, center: vec3f, extent: f32, projection: mat4x4f) -> vec3f {
  var zoom = 1.0;
  if (projection[3][3] <= 0.5) {
    zoom = inverseSqrt(max(0.5, 1.0 - extent * extent / max(dot(center, center), 1e-6)));
  }
  return impBasis(toEye) * vec3f(corner * zoom, 0.0);
}
fn impDetail(view: mat4x4f, center: vec3f, radius: f32, projection: mat4x4f) -> f32 {
  let size = radius * max(length(view[0].xyz), max(length(view[1].xyz), length(view[2].xyz)));
  let away = select(max(0.001, length(center)), 1.0, projection[3][3] > 0.5);
  return smoothstep(0.055, 0.115, size * projection[1][1] / away);
}
`);

const resolveShader = (samples: number) => ({
  name: "impostorResolve",
  result: "mat4x4f" as const,
  uses: [octahedral],
  body: `
  let corner = vec2i(at * vec2f(textureDimensions(uBase)) / ${samples}.0) * ${samples};
  var base = vec4f(0.0);
  var surface = vec4f(0.0);
  var n = vec3f(0.0);
  for (var i = 0; i < ${samples}; i++) {
    for (var j = 0; j < ${samples}; j++) {
      let c = textureLoad(uBase, corner + vec2i(i, j), 0);
      let s = textureLoad(uSurface, corner + vec2i(i, j), 0) * c.a;
      base += c;
      surface += s;
      n += impUnfold(s.xy) * c.a;
    }
  }
  if (dot(n, n) > 1e-5) { surface = vec4f(impOct(n) * base.a, surface.zw); }
  return mat4x4f(base, surface, vec4f(0.0), vec4f(0.0)) * (1.0 / ${samples ** 2}.0);
`,
});

const bothTargets = (columns: { element(index: number): THREE.Node }) => [
  columns.element(0),
  columns.element(1),
];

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

const captureShader = {
  name: "impostorCapture",
  result: "mat4x4f" as const,
  uses: [octahedral],
  body: `
  if (shot.a < uCutoff) { discard; }
  let facing = normalize(face);
  let tangent = cross(dy, facing) * du.x + cross(facing, dx) * dv.x;
  let bitangent = cross(dy, facing) * du.y + cross(facing, dx) * dv.y;
  let size = inverseSqrt(max(1e-9, max(dot(tangent, tangent), dot(bitangent, bitangent))));
  let bent = (tangent * bump.x + bitangent * bump.y) * size * uNormalStrength;
  let n = normalize(facing * max(bump.z, 0.01) + bent);
  let base = clamp(shot.rgb * uTint * shade, vec3f(0.0), vec3f(1.0));
  return mat4x4f(
    vec4f(sqrt(base * mix(1.0, worn.r, uOcclusion)), 1.0),
    vec4f(impOct(n), far, select(worn.g, uLeaf, uLeaf >= 0.0)),
    vec4f(0.0),
    vec4f(0.0),
  );
`,
};

function createCaptureMaterial(
  geo: THREE.BufferGeometry,
  srcMat: THREE.Material,
  opts: Required<Pick<OctahedralImpostorBakeOptions, "captureCutoff" | "normalStrength" | "occlusion" | "leafMask">>,
  isLeaf: boolean,
): WgslMaterial {
  const { map, normalMap, aoMap, roughnessMap, color, roughness } =
    srcMat as THREE.MeshStandardMaterial;
  const worn = aoMap ?? roughnessMap;
  const at = geo.hasAttribute("uv") ? uv() : vec2(0);
  const read = (image: THREE.Texture) => vec4(texture(image, at));
  return new WgslMaterial({
    ...captureShader,
    uniforms: {
      uTint: { value: color?.clone() ?? new THREE.Color(1, 1, 1) },
      uCutoff: { value: isLeaf ? opts.captureCutoff : 0 },
      uNormalStrength: { value: opts.normalStrength },
      uOcclusion: { value: opts.occlusion },
      uLeaf: { value: opts.leafMask ? Number(isLeaf) : -1 },
    },
    inputs: () => ({
      shot: map ? read(map) : vec4(1),
      bump: normalMap ? read(normalMap).xyz.mul(2).sub(1) : vec3(0, 0, 1),
      worn: worn ? read(worn).xy : vec2(1, typeof roughness === "number" ? roughness : 0.78),
      face: geo.hasAttribute("normal") ? normalWorldGeometry : vec3(0, 1, 0),
      shade: geo.hasAttribute("color") ? vec4(attribute("color", "vec3")).rgb : vec3(1),
      dx: dFdx(positionWorld),
      dy: dFdy(positionWorld).negate(),
      du: dFdx(at),
      dv: dFdy(at).negate(),
      far: varying(modelViewProjection.z),
    }),
    outputs: bothTargets,
    settings: { side: THREE.DoubleSide },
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

export async function bakeOctahedralImpostorAtlas(
  renderer: FilmRenderer,
  subject: THREE.Object3D | OctahedralImpostorSubject,
  opts: OctahedralImpostorBakeOptions = {},
): Promise<OctahedralImpostorAtlas> {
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

  const maxTex = renderer.device.limits.maxTextureDimension2D;
  if (size > maxTex || tile * supersample > maxTex) {
    throw new RangeError(`Impostor atlas exceeds the largest texture of this GPU (${maxTex})`);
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
  const captureMats: THREE.Material[] = [];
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
  const temp = new THREE.RenderTarget(tile * supersample, tile * supersample, {
    count: 2,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  const target = new THREE.RenderTarget(size, size, {
    count: 2,
    depthBuffer: false,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
  });
  const resolveMat = new WgslMaterial({
    ...resolveShader(supersample),
    uniforms: { uBase: { value: temp.textures[0]! }, uSurface: { value: temp.textures[1]! } },
    inputs: () => ({ at: varying(positionGeometry.xy.mul(0.5).add(0.5)) }),
    outputs: bothTargets,
    settings: { depthTest: false, depthWrite: false },
  });
  const resolve = new THREE.QuadMesh(resolveMat);

  const oldTarget = renderer.getRenderTarget();
  const oldAutoClear = renderer.autoClear;
  const oldClearColor = renderer.getClearColor(new THREE.Color());
  const oldClearAlpha = renderer.getClearAlpha();

  let captureOk = false;
  try {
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
      resolve.render(renderer);
    }
    target.viewport.set(0, 0, size, size);
    captureOk = true;
  } finally {
    renderer.setRenderTarget(oldTarget);
    renderer.autoClear = oldAutoClear;
    renderer.setClearColor(oldClearColor, oldClearAlpha);
    for (const m of captureMats) m.dispose();
    resolveMat.dispose();
    temp.dispose();
    if (!captureOk) target.dispose();
  }

  if (opts.compress !== false) {
    const [colourRGBA, surfaceRGBA] = (await Promise.all(
      [0, 1].map((index) => renderer.readRenderTargetPixelsAsync(target, 0, 0, size, size, index)),
    )) as [Uint8Array, Uint8Array];
    target.dispose();
    const pigment = createCompressedOrFallbackTexture(colourRGBA, size, size, renderer, {
      premultiplied: true,
      flipY: false,
    });
    const details = new THREE.DataTexture(surfaceRGBA, size, size);
    details.minFilter = THREE.LinearFilter;
    details.magFilter = THREE.LinearFilter;
    details.needsUpdate = true;
    details.userData.owned = true;
    const mip = pigment instanceof THREE.CompressedTexture ? pigment.mipmaps[0]! : null;
    let disposed = false;
    return {
      pigment,
      details,
      target: null,
      center,
      radius,
      grid,
      tile,
      size,
      system,
      colourFormat: mip ? "bc3" : "rgba8",
      bytes: (mip?.data ?? colourRGBA).byteLength + surfaceRGBA.byteLength,
      leafMask,
      dispose() {
        if (disposed) return;
        disposed = true;
        pigment.dispose();
        details.dispose();
      },
    };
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

interface ImpostorVariant {
  steps: number;
  sphere: boolean;
  adaptive: boolean;
  leafMask: boolean;
  dither: boolean;
}

const impostorShader = ({ steps, sphere, adaptive, leafMask, dither }: ImpostorVariant) => ({
  name: "octahedralImpostor",
  uses: [octahedral],
  functions: `
const IMP_STEPS = ${steps};
const IMP_SPHERE = ${sphere};
const IMP_ADAPTIVE = ${adaptive};
const IMP_LEAVES = ${leafMask};
const IMP_DITHER = ${dither};
var<private> impColor: vec3f;
var<private> impNormal: vec3f;
var<private> impDepth: f32;
var<private> impRough: f32;
var<private> impCoverage: f32;
fn impCoord(id: vec2f, xy: vec2f) -> vec2f {
  let edge = 0.5 / uImpTile;
  return (id + clamp(xy * 0.5 + 0.5, vec2f(edge), vec2f(1.0 - edge))) / uImpGrid;
}
fn impBayer2(p: vec2f) -> f32 {
  let i = floor(p) - 2.0 * floor(floor(p) * 0.5);
  return 2.0 * i.x + 3.0 * i.y - 4.0 * i.x * i.y;
}
fn impRank(pixel: vec2f) -> f32 {
  return (4.0 * impBayer2(pixel) + impBayer2(floor(pixel * 0.5)) + 0.5) / 16.0;
}
fn impView(id: vec2f) -> vec3f {
  let k = id / (uImpGrid - 1.0);
  if (IMP_SPHERE) { return impUnfold(k).xzy; }
  let h = vec2f(k.x + k.y - 1.0, k.x - k.y);
  return normalize(vec3f(h.x, max(0.0, 1.0 - abs(h.x) - abs(h.y)), h.y));
}
fn impTap(id: vec2f, share: f32, ray: vec3f) {
  if (share < 0.001) { return; }
  var weight = share;
  let frame = transpose(impBasis(impView(id)));
  let q = frame * vImpPoint;
  let v = frame * ray;
  let first = impCoord(id, q.xy);
  var c = textureSampleLevel(uImpPigment, uImpPigmentSampler, first, 0.0);
  var s = textureSampleLevel(uImpDetails, uImpDetailsSampler, first, 0.0);
  let away = max(0.35, v.z);
  if (vImpDetail > 0.0) {
    var probe = q.xy;
    for (var tap = 0; tap < IMP_STEPS; tap++) {
      var z = 0.0;
      if (c.a > 0.06) { z = 1.0 - 2.0 * s.b / c.a; }
      var next = q.xy + v.xy * (uImpParallaxScale * (z - q.z) / away);
      if (tap > 0) {
        if (length(next - probe) * uImpTile < 0.5) { break; }
        next = mix(probe, next, 0.65);
      }
      probe = next;
      let at = impCoord(id, next);
      let cc = textureSampleLevel(uImpPigment, uImpPigmentSampler, at, 0.0);
      let ss = textureSampleLevel(uImpDetails, uImpDetailsSampler, at, 0.0);
      if (cc.a <= 0.05) {
        if (tap == 0) { weight *= 1.0 - 0.28 * vImpDetail; }
        break;
      }
      c = mix(c, cc, vImpDetail);
      s = mix(s, ss, vImpDetail);
    }
  }
  if (c.a < 0.004) { return; }
  s /= c.a;
  let w = c.a * weight;
  impNormal += impUnfold(s.rg) * w;
  impDepth += clamp((1.0 - 2.0 * s.b - q.z) / away, -1.0, 1.0) * w;
  let albedo = c.rgb / c.a;
  var tint = vImpTint;
  var rough = s.a;
  if (IMP_LEAVES) {
    let leaves = clamp(s.a, 0.0, 1.0);
    tint = mix(vec3f(1.0), vImpTint, leaves);
    rough = mix(0.88, 0.62, leaves);
  }
  impColor += albedo * albedo * w * tint;
  impRough += rough * w;
  impCoverage += w;
}
fn impGridAt() -> vec2f {
  var d = vImpTowardEye;
  if (IMP_SPHERE) {
    d /= max(dot(abs(d), vec3f(1.0)), 1e-6);
    let folded = (1.0 - abs(d.zx)) * select(vec2f(-1.0), vec2f(1.0), d.xz >= vec2f(0.0));
    return clamp(0.5 + 0.5 * select(d.xz, folded, d.y < 0.0), vec2f(0.0), vec2f(1.0)) * (uImpGrid - 1.0);
  }
  d = normalize(vec3f(d.x, max(0.0, d.y), d.z) + vec3f(0.0, 1e-5, 0.0));
  d /= dot(abs(d), vec3f(1.0));
  return (0.5 + 0.5 * vec2f(d.x + d.z, d.x - d.z)) * (uImpGrid - 1.0);
}
`,
  body: `
  let p = impGridAt();
  var ray = vImpTowardEye;
  if (projection[3][3] <= 0.5) { ray = normalize(vImpLocalEye - vImpPoint * vImpExtent); }
  if (IMP_ADAPTIVE && vImpDetail <= 0.0) {
    impTap(floor(p + 0.5), 1.0, ray);
  } else {
    let a = min(floor(p), vec2f(uImpGrid - 2.0));
    var f = clamp(p - a, vec2f(0.0), vec2f(1.0));
    f = mix(floor(f + 0.5), f, vImpDetail);
    impTap(a, 1.0 - max(f.x, f.y), ray);
    impTap(a + select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), f.x > f.y), abs(f.x - f.y), ray);
    impTap(a + 1.0, min(f.x, f.y), ray);
  }
  let rank = impRank(floor(pixel));
  var threshold = uImpCutoff;
  if (IMP_DITHER) { threshold = clamp(uImpCutoff + uImpSoftness * (rank - 0.5), 0.005, 0.995); }
  if (impCoverage < 0.004 || impCoverage < threshold) { discard; }
  if (uImpFade < 1.0 && rank > uImpFade) { discard; }
  let rotation = mat3x3f(vImpRight, vImpUp, vImpFront);
  let hit = vImpEyeCenter + vImpExtent * rotation * (vImpPoint + ray * (impDepth / impCoverage));
  let clip = projection * vec4f(hit, 1.0);
  let base = impColor / impCoverage;
  let grey = vec3f(dot(base, vec3f(0.2126, 0.7152, 0.0722)));
  return mat3x3f(
    max(vec3f(0.0), mix(grey, base, uImpSaturation)) * uImpBrightness,
    normalize(rotation * impNormal),
    vec3f(
      clamp(impRough / impCoverage + uImpRoughnessBias, 0.12, 1.0),
      clamp(clip.z / clip.w, 0.0, 1.0),
      impCoverage,
    ),
  );
`,
});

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

export async function buildOctahedralImpostorForest(
  renderer: FilmRenderer,
  subjectOrAtlas: THREE.Object3D | OctahedralImpostorSubject | OctahedralImpostorAtlas,
  instances: readonly OctahedralImpostorInstance[] | readonly THREE.Matrix4[] | Float32Array,
  opts: OctahedralImpostorForestOptions = {},
): Promise<OctahedralImpostorForestHandle> {
  const ownsAtlas = !opts.atlas && !isImpostorAtlas(subjectOrAtlas);
  const atlas =
    opts.atlas ??
    (isImpostorAtlas(subjectOrAtlas)
      ? subjectOrAtlas
      : await bakeOctahedralImpostorAtlas(renderer, subjectOrAtlas, opts));

  const count =
    instances instanceof Float32Array ? Math.floor(instances.length / 16) : instances.length;
  const capacity = Math.max(1, count);

  const geometry = new THREE.PlaneGeometry(2 * atlas.radius, 2 * atlas.radius);
  geometry.boundingSphere = new THREE.Sphere(atlas.center.clone(), atlas.radius * 1.08);
  geometry.boundingBox = geometry.boundingSphere.getBoundingBox(new THREE.Box3());

  const parallaxSteps = Math.min(6, Math.max(0, Math.round(opts.parallaxSteps ?? 1)));
  const adaptive = opts.adaptive ?? true;
  const dither = opts.dither ?? false;

  const shader = impostorShader({
    steps: parallaxSteps,
    sphere: atlas.system === "sphere",
    adaptive,
    leafMask: atlas.leafMask,
    dither,
  });

  const windDirRad = opts.windDirection ?? 0;
  const uniforms: Record<string, { value: any }> = {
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

  const hookHandle = addMaterialHook(material, {
    id: "octahedral-impostor-pbr",
    key: `film-stage-oct-imp-${atlas.system}-${atlas.grid}-${atlas.tile}-${parallaxSteps}-${adaptive}-${atlas.leafMask}-${dither}`,
    uniforms,
    nodes(u, { instanceMatrix }) {
      const projection = cameraProjectionMatrix;
      const tint = referenceAttribute("instanceColor", "vec3") as unknown as NodeOf<"vec3">;
      const lean = octahedral.impWindLean(
        modelWorldMatrix.mul(instanceMatrix),
        u.uTime,
        u.uWindStrength,
        u.uTreeHeight,
        u.uWindDir,
      );
      const leant = octahedral.impLeant(instanceMatrix, lean);
      const view = modelViewMatrix.mul(leant);
      const eyeCenter = view.mul(vec4(u.uImpCenter, 1)).xyz;
      const scale = view.element(0).xyz.length().max(1e-6);
      const extent = scale.mul(u.uImpRadius);
      const localEye = octahedral.impLocalEye(view, eyeCenter, projection);
      const towardEye = localEye.normalize();
      const corner = positionGeometry.xy.div(u.uImpRadius);
      const point = octahedral.impPoint(towardEye, corner, eyeCenter, extent, projection);
      const sample = wgslSurface(shader, {
        ...u,
        projection,
        pixel: screenCoordinate.xy,
        vImpTint: varying(tint),
        vImpPoint: varying(point),
        vImpTowardEye: varying(towardEye),
        vImpLocalEye: varying(localEye),
        vImpRight: varying(view.element(0).xyz.div(scale)),
        vImpUp: varying(view.element(1).xyz.div(scale)),
        vImpFront: varying(view.element(2).xyz.div(scale)),
        vImpEyeCenter: varying(eyeCenter),
        vImpExtent: varying(extent),
        vImpDetail: adaptive
          ? varying(octahedral.impDetail(view, eyeCenter, u.uImpRadius, projection))
          : float(1),
      });
      return {
        positionPlaced: () => {
          const shown = tint.x.greaterThanEqual(0).select(u.uImpRadius, 0);
          return leant.mul(vec4(u.uImpCenter.add(point.mul(shown)), 1)).xyz;
        },
        depth: () => sample()[2].y,
        color: () => vec4(sample()[0], 1),
        roughness: () => sample()[2].x,
        normal: () => sample()[1],
      };
    },
  });

  const mesh = new THREE.InstancedMesh(geometry, material, capacity);
  mesh.name = opts.name ?? "octahedral-impostor-forest";
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  mesh.count = count;

  if (instances instanceof Float32Array) {
    mesh.instanceMatrix.array.set(instances.subarray(0, count * 16));
    mesh.instanceMatrix.needsUpdate = true;
    const white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < count; i++) mesh.setColorAt(i, white);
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
