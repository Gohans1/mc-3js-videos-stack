import * as THREE from "three";

import { lcgRandom } from "./noise";
import {
  disposeGeometryPreservingShared,
  getLazyMorphRecord,
  stripSharedUserData,
} from "./person";
import { attachMaterialShaderHook, stripMaterialShaderHook } from "./skin";

export const furSharedUniforms = {
  uTime: { value: 0 },
  uWind: { value: 1 },
  uPixelScale: { value: 2 / 1920 },
};

export function setFurTime(seconds: number): void {
  furSharedUniforms.uTime.value = seconds;
}

export function setFurWind(strength: number): void {
  furSharedUniforms.uWind.value = strength;
}

export function setFurPixelScale(viewportHeightPx: number): void {
  if (viewportHeightPx > 0) furSharedUniforms.uPixelScale.value = 2 / viewportHeightPx;
}

export type TexturePixelReader = (u: number, v: number, out: THREE.Color) => THREE.Color;

export function readTexturePixels(texture: THREE.Texture | null): TexturePixelReader {
  if (!texture || !texture.image) {
    throw new Error("readTexturePixels: texture has no image to read");
  }
  const img = texture.image as {
    width?: number;
    height?: number;
    data?: Uint8Array | Uint8ClampedArray;
  };
  const width = img.width ?? 0;
  const height = img.height ?? 0;
  if (width <= 0 || height <= 0) {
    throw new Error("readTexturePixels: texture image has zero dimensions");
  }

  let data: Uint8Array | Uint8ClampedArray;
  if (img.data instanceof Uint8Array || img.data instanceof Uint8ClampedArray) {
    data = img.data;
  } else {
    let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
    if (typeof OffscreenCanvas !== "undefined") {
      ctx = new OffscreenCanvas(width, height).getContext("2d", { willReadFrequently: true });
    } else if (typeof document !== "undefined" && typeof document.createElement === "function") {
      const c = document.createElement("canvas");
      c.width = width;
      c.height = height;
      ctx = c.getContext("2d", { willReadFrequently: true });
    }
    if (!ctx) {
      throw new Error("readTexturePixels: no 2D canvas context available to read image");
    }
    ctx.drawImage(texture.image as CanvasImageSource, 0, 0);
    data = ctx.getImageData(0, 0, width, height).data;
  }

  return (u: number, v: number, out: THREE.Color) => {
    const vv = texture.flipY ? 1 - v : v;
    const x = Math.min(width - 1, Math.floor(THREE.MathUtils.euclideanModulo(u, 1) * width));
    const y = Math.min(height - 1, Math.floor(THREE.MathUtils.euclideanModulo(vv, 1) * height));
    const i = (y * width + x) * 4;
    return out.setRGB(
      data[i]! / 255,
      data[i + 1]! / 255,
      data[i + 2]! / 255,
      THREE.SRGBColorSpace,
    );
  };
}

export interface MetricSkin {
  readonly skin: THREE.SkinnedMesh;
  morphed(): Float32Array;
  dispose(): void;
}

export function metricSkin(mesh: THREE.SkinnedMesh, person: THREE.Object3D): MetricSkin {
  person.updateMatrixWorld(true);
  mesh.skeleton.update();
  const toPerson = new THREE.Matrix4().copy(person.matrixWorld).invert().multiply(mesh.matrixWorld);
  const from = mesh.geometry;
  const srcPos = from.getAttribute("position");
  const srcNorm = from.getAttribute("normal");
  const count = srcPos.count;
  const at = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const ends = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const;
  const linear: THREE.Matrix3[] = [];

  for (let i = 0; i < count; i++) {
    p.fromBufferAttribute(srcPos, i);
    const origin = mesh.applyBoneTransform(i, p.clone()).applyMatrix4(toPerson);
    origin.toArray(at, i * 3);
    for (let k = 0; k < 3; k++) {
      const e = ends[k]!;
      e.copy(p).setComponent(k, p.getComponent(k) + 1);
      mesh.applyBoneTransform(i, e).applyMatrix4(toPerson).sub(origin);
    }
    const m = new THREE.Matrix3().set(
      ends[0].x,
      ends[1].x,
      ends[2].x,
      ends[0].y,
      ends[1].y,
      ends[2].y,
      ends[0].z,
      ends[1].z,
      ends[2].z,
    );
    linear.push(m);
    if (srcNorm) {
      n.fromBufferAttribute(srcNorm, i).applyMatrix3(m);
      if (n.lengthSq() > 1e-12) n.normalize();
      else n.set(0, 1, 0);
      n.toArray(normals, i * 3);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(at, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  const borrowedAttrs = new Set<THREE.BufferAttribute | THREE.InterleavedBufferAttribute>();
  for (const attrName of ["uv", "skinIndex", "skinWeight"] as const) {
    const attr = from.getAttribute(attrName);
    if (attr) {
      g.setAttribute(attrName, attr);
      borrowedAttrs.add(attr);
    }
  }
  const borrowedIndex = from.getIndex();
  g.setIndex(borrowedIndex);
  if (!srcNorm) g.computeVertexNormals();

  const skin = new THREE.SkinnedMesh(g, mesh.material);
  person.add(skin);
  skin.updateMatrixWorld(true);
  const home = person.matrixWorld.clone();
  skin.bind(
    new THREE.Skeleton(
      mesh.skeleton.bones,
      mesh.skeleton.bones.map((b) => b.matrixWorld.clone().invert().multiply(home)),
    ),
    new THREE.Matrix4(),
  );
  person.remove(skin);

  const lazyMorphs = getLazyMorphRecord(from);
  const morphPosList = from.morphAttributes.position ?? lazyMorphs?.geometry.morphAttributes.position ?? [];
  const shapes = morphPosList.map((a) => {
    const d = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      p.fromBufferAttribute(a, i).applyMatrix3(linear[i]!).toArray(d, i * 3);
    }
    return d;
  });
  const moved = new Float32Array(count * 3);
  let disposed = false;

  return {
    skin,
    morphed() {
      moved.fill(0);
      mesh.morphTargetInfluences?.forEach((w, k) => {
        if (Math.abs(w) < 1e-4) return;
        const d = shapes[k];
        if (!d) return;
        for (let i = 0; i < moved.length; i++) moved[i]! += d[i]! * w;
      });
      return moved;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      skin.skeleton.dispose();
      if (borrowedIndex && g.index === borrowedIndex) {
        g.index = null;
      }
      for (const attrName of ["uv", "skinIndex", "skinWeight"] as const) {
        const cur = g.getAttribute(attrName);
        if (cur && borrowedAttrs.has(cur)) {
          g.deleteAttribute(attrName);
        }
      }
      disposeGeometryPreservingShared(g);
    },
  };
}

export interface Strand {
  root: THREE.Vector3;
  a: THREE.Vector3;
  b: THREE.Vector3;
  c: THREE.Vector3;
  normal: THREE.Vector3;
  width: number;
  from: THREE.Color;
  to: THREE.Color;
  bones: ArrayLike<number>;
  weights: ArrayLike<number>;
  stiff?: number;
}

export class Groom {
  readonly count: number;
  private readonly rand?: () => number;
  private used = 0;
  readonly data: {
    root: Float32Array;
    a: Float32Array;
    b: Float32Array;
    c: Float32Array;
    normal: Int8Array;
    from: Uint8Array;
    to: Uint8Array;
    bones: Uint16Array;
    weights: Uint8Array;
  };

  constructor(capacity: number, next?: () => number) {
    this.count = Math.max(0, Math.floor(capacity));
    this.rand = next;
    this.data = {
      root: new Float32Array(this.count * 4),
      a: new Float32Array(this.count * 4),
      b: new Float32Array(this.count * 4),
      c: new Float32Array(this.count * 4),
      normal: new Int8Array(this.count * 4),
      from: new Uint8Array(this.count * 4),
      to: new Uint8Array(this.count * 4),
      bones: new Uint16Array(this.count * 4),
      weights: new Uint8Array(this.count * 4),
    };
  }

  get full(): boolean {
    return this.used >= this.count;
  }

  get length(): number {
    return this.used;
  }

  add(s: Strand, seed: number): number {
    if (this.full) return -1;
    const slot = this.used++;
    const i = slot * 4;
    const d = this.data;
    d.root.set([s.root.x, s.root.y, s.root.z, seed], i);
    d.a.set([s.a.x, s.a.y, s.a.z, s.width], i);
    d.b.set([s.b.x, s.b.y, s.b.z, s.stiff ?? 0], i);
    d.c.set([s.c.x, s.c.y, s.c.z, s.a.length() + s.b.distanceTo(s.a) + s.c.distanceTo(s.b)], i);
    d.normal.set(
      [
        THREE.MathUtils.clamp(Math.round(s.normal.x * 127), -127, 127),
        THREE.MathUtils.clamp(Math.round(s.normal.y * 127), -127, 127),
        THREE.MathUtils.clamp(Math.round(s.normal.z * 127), -127, 127),
        0,
      ],
      i,
    );
    const byte = (v: number) =>
      THREE.MathUtils.clamp(Math.round(Math.sqrt(Math.max(0, v)) * 255), 0, 255);
    d.from.set([byte(s.from.r), byte(s.from.g), byte(s.from.b), 255], i);
    d.to.set([byte(s.to.r), byte(s.to.g), byte(s.to.b), 255], i);
    let left = 255;
    for (let k = 3; k >= 0; k--) {
      d.bones[i + k] = s.bones[k] ?? 0;
      const wByte = k
        ? THREE.MathUtils.clamp(Math.round((s.weights[k] ?? 0) * 255), 0, left)
        : left;
      d.weights[i + k] = wByte;
      left -= wByte;
    }
    return slot;
  }

  shuffle(next?: () => number, onSwap?: (a: number, b: number) => void): void {
    const rng = next ?? this.rand ?? lcgRandom(1);
    const d = this.data;
    const arrays = [d.root, d.a, d.b, d.c, d.normal, d.from, d.to, d.bones, d.weights] as const;
    for (let i = this.used - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      if (i === j) continue;
      const ia = i * 4;
      const ja = j * 4;
      for (const arr of arrays) {
        for (let k = 0; k < 4; k++) {
          const tmp = arr[ia + k]!;
          arr[ia + k] = arr[ja + k]!;
          arr[ja + k] = tmp;
        }
      }
      onSwap?.(i, j);
    }
  }
}

function buildRibbon(segments: number): { at: Float32Array; index: number[] } {
  const segs = Math.max(1, Math.round(segments));
  const at: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= segs; i++) {
    at.push(-1, i / segs, 0, 1, i / segs, 0);
    if (i < segs) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
  }
  return { at: new Float32Array(at), index };
}

function swapChunk(source: string, from: string, to: string): string {
  if (!source.includes(from)) throw new Error(`fur shader missing chunk "${from}"`);
  return source.replace(from, to);
}

const FUR_VERTEX = `
attribute vec4 aRoot, aA, aB, aC, aNormal, aFrom, aTo;
#ifdef FUR_FOLLOWS
attribute vec3 aMove;
#endif
#ifdef FUR_SNARLS
\${FURY_GLSL_PLACEHOLDER}
#endif
uniform float uTime, uWind, uMinPixels, uPixelScale, uWidth, uLoose, uWet;
uniform vec3 uDrag;
varying vec3 vFurColor, vFurTangent, vFurNormal;
varying vec2 vFur;
vec3 furAt, furTangent, furNormal;
float furWidth;
void growFur(mat4 skin) {
  float u = position.y, v = 1.0 - u;
  vec3 a = aA.xyz, b = aB.xyz, c = aC.xyz;
  vec3 p = 3.0 * v * v * u * a + 3.0 * v * u * u * b + u * u * u * c;
  vec3 t = 3.0 * v * v * a + 6.0 * v * u * (b - a) + 3.0 * u * u * (c - b);
  mat3 turn = mat3(skin);
  vec3 from = aRoot.xyz;
  #ifdef FUR_FOLLOWS
  from += aMove;
  #endif
  vec3 grown = length(aNormal.xyz) > 1e-5 ? normalize(aNormal.xyz) : vec3(0.0, 1.0, 0.0);
  float fold = 1.0;
  #ifdef FUR_SNARLS
  float ridge = furyHeight(from);
  fold = furyShade(ridge);
  from += grown * ridge * uFury;
  grown = furyNormal(aRoot.xyz, grown, ridge);
  #endif
  vec3 root = (skin * vec4(from, 1.0)).xyz;
  vec3 fnRaw = turn * grown;
  furNormal = length(fnRaw) > 1e-5 ? normalize(fnRaw) : vec3(0.0, 1.0, 0.0);
  float reach = aC.w;
  vec3 world = (modelMatrix * vec4(root, 1.0)).xyz;
  float seed = aRoot.w;
  float gust = 0.5 + 0.5 * sin(uTime * 0.9 - dot(world.xz, vec2(1.3, 0.8)) + 1.7 * sin(uTime * 0.37));
  float phase = dot(world, vec3(5.1, 3.7, 6.3)) + seed * 2.1;
  vec3 sway = vec3(0.8, 0.12, 0.45) * (0.35 + 0.9 * gust) + 0.55 * vec3(sin(uTime * 3.1 + phase), 0.5 * sin(uTime * 3.9 + phase * 1.3), cos(uTime * 2.7 + phase));
  float give = uLoose * (1.0 - aB.w) * reach;
  vec3 push = transpose(mat3(modelMatrix)) * (sway * uWind * 0.16 + uDrag + vec3(0.0, -0.5 * uWet, 0.0)) * give;
  vec3 bent = turn * p + push * u * u;
  bent = normalize(bent + furNormal * 1e-5) * min(length(bent), length(turn * p) * 1.02 + 1e-5);
  bent += furNormal * max(0.0, -dot(bent, furNormal)) * 0.9;
  furAt = root + bent;
  furTangent = normalize(turn * t + push * 2.0 * u + furNormal * 1e-5);
  furWidth = aA.w * uWidth * mix(1.0, 0.12, pow(u, 2.2)) * mix(0.75, 1.0, smoothstep(0.0, 0.2, u));
  vec3 tint = mix(aFrom.rgb * aFrom.rgb, aTo.rgb * aTo.rgb, smoothstep(0.05, 0.85, u));
  vFurColor = tint * mix(0.82, 1.18, fract(seed * 7.31)) * mix(1.0, 0.42, uWet) * fold;
  vFur = vec2(u, seed);
}
vec4 spreadFur(vec4 mv) {
  if (aC.w <= 0.0 || aA.w <= 0.0) return vec4(2.0, 2.0, 2.0, 1.0);
  bool flat_ = projectionMatrix[2][3] == 0.0;
  vec3 tRaw = mat3(modelViewMatrix) * furTangent;
  vec3 t = length(tRaw) > 1e-5 ? normalize(tRaw) : vec3(0.0, 1.0, 0.0);
  vec3 eye = flat_ ? vec3(0.0, 0.0, 1.0) : (length(mv.xyz) > 1e-5 ? normalize(-mv.xyz) : vec3(0.0, 0.0, 1.0));
  vec3 side = cross(t, eye);
  side /= max(length(side), 1e-4);
  float one = flat_ ? 0.0 : uMinPixels * -mv.z * uPixelScale / projectionMatrix[1][1];
  float w = max(furWidth, one);
  float keep = aA.w * uWidth / max(max(aA.w * uWidth, one), 1e-6);
  if (fract(aRoot.w * 91.7) > keep * 1.25) w = 0.0;
  mv.xyz += side * position.x * w * 0.5;
  return mv;
}
`;

const FUR_SKIN_IT = `
mat4 furSkin = bindMatrixInverse * (boneMatX * skinWeight.x + boneMatY * skinWeight.y + boneMatZ * skinWeight.z + boneMatW * skinWeight.w) * bindMatrix;
growFur(furSkin);
vec3 transformed = furAt;
`;

const FUR_PLACE_IT = `
vec4 mvPosition = spreadFur(modelViewMatrix * vec4(transformed, 1.0));
gl_Position = projectionMatrix * mvPosition;
`;

const FUR_FRAGMENT_LIGHT = `
varying vec3 vFurColor, vFurTangent, vFurNormal;
varying vec2 vFur;
uniform vec3 uGlow;
uniform float uSheen, uThrough, uRootShade;
#include <lights_physical_pars_fragment>
float furLobe(float tl, float tv, float shift, float power) {
  float s = sqrt(max(0.0, 1.0 - tl * tl)) * sqrt(max(0.0, 1.0 - tv * tv)) - tl * tv + shift * (tl + tv);
  return pow(clamp(s, 0.0, 1.0), power);
}
void furDirect(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  vec3 L = directLight.direction, V = geometryViewDir, T = normalize(vFurTangent);
  float tl = dot(T, L), tv = dot(T, V), nl = dot(geometryNormal, L);
  float around = sqrt(max(0.0, 1.0 - tl * tl));
  float wrap = clamp((nl + 0.35) / 1.35, 0.0, 1.0);
  float depth = mix(uRootShade, 1.0, smoothstep(0.0, 0.7, vFur.x));
  vec3 c = material.diffuseColor;
  reflectedLight.directDiffuse += directLight.color * c * RECIPROCAL_PI * wrap * mix(1.0, around, 0.6) * depth;
  float seen = wrap * depth;
  float shift = (vFur.y - 0.5) * 0.16;
  float white = furLobe(tl, tv, 0.06 + shift, 90.0) * 0.07;
  float amber = furLobe(tl, tv, -0.11 + shift, 18.0) * 0.24;
  vec3 safeC = max(c, vec3(1e-5));
  reflectedLight.directSpecular += min(directLight.color, vec3(8.0)) * seen * uSheen * (vec3(white) + pow(safeC, vec3(0.75)) * amber);
  float back = pow(clamp(dot(-V, L), 0.0, 1.0), 5.0) + 0.14 * clamp(-nl, 0.0, 1.0);
  reflectedLight.directDiffuse += directLight.color * pow(safeC, vec3(0.7)) * back * around * uThrough * smoothstep(0.05, 0.9, vFur.x);
}
#undef RE_Direct
#define RE_Direct furDirect
`;

export interface FurLook {
  segments?: number;
  minPixels?: number;
  sheen?: number;
  through?: number;
  rootShade?: number;
  loose?: number;
  ambient?: number;
  move?: THREE.InstancedBufferAttribute;
  fury?: Fury;
  into?: THREE.Object3D;
}

export interface FurCoatControl {
  readonly uniforms: {
    uMinPixels: { value: number };
    uPixelScale: { value: number };
    uWidth: { value: number };
    uLoose: { value: number };
    uDrag: { value: THREE.Vector3 };
    uWet: { value: number };
    uGlow: { value: THREE.Color };
    uSheen: { value: number };
    uThrough: { value: number };
    uRootShade: { value: number };
    uAmbient: { value: number };
    uFury: { value: number };
  };
  density(fraction: number): void;
  dispose(): void;
}

export type FurCoat = THREE.SkinnedMesh<THREE.InstancedBufferGeometry, THREE.MeshStandardMaterial> & {
  readonly coat: FurCoatControl;
  follow?: (moved: Float32Array) => void;
};

const furAttrOwners = new WeakMap<
  THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  Set<THREE.BufferGeometry>
>();
const furCoatMeta = new WeakMap<FurCoat, { cacheSuffix: string }>();

function retainSharedFurGeometry(
  sourceGeo: THREE.BufferGeometry,
  twinGeo: THREE.BufferGeometry,
): void {
  const retain = (attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | null) => {
    if (!attr) return;
    let owners = furAttrOwners.get(attr);
    if (!owners) {
      owners = new Set([sourceGeo]);
      furAttrOwners.set(attr, owners);
    }
    owners.add(twinGeo);
  };
  retain(sourceGeo.index);
  for (const attr of Object.values(sourceGeo.attributes)) {
    if (attr) retain(attr);
  }
}

function disposeFurGeometry(geo: THREE.BufferGeometry): void {
  const releaseAndCheckKept = (
    attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  ): boolean => {
    const owners = furAttrOwners.get(attr);
    if (!owners) return false;
    owners.delete(geo);
    if (owners.size > 0) return true;
    furAttrOwners.delete(attr);
    return false;
  };
  if (geo.index && releaseAndCheckKept(geo.index)) {
    geo.index = null;
  }
  const disposable: Record<string, THREE.BufferAttribute | THREE.InterleavedBufferAttribute> = {};
  for (const [name, attr] of Object.entries(geo.attributes)) {
    if (attr && !releaseAndCheckKept(attr)) {
      disposable[name] = attr;
    }
  }
  geo.attributes = disposable;
  geo.dispose();
}

function attachFurShaderHooks(
  material: THREE.MeshStandardMaterial,
  depth: THREE.MeshDepthMaterial,
  distance: THREE.MeshDistanceMaterial,
  uniforms: FurCoatControl["uniforms"],
  cacheSuffix: string,
): { detachMain: () => void; depthDetachers: (() => void)[] } {
  const furVertexSource = FUR_VERTEX.replace("${FURY_GLSL_PLACEHOLDER}", FURY_GLSL);
  const detachMain = attachMaterialShaderHook(
    material,
    "real-actor-fur",
    `ra-fur-v1-${cacheSuffix}`,
    (shader) => {
      Object.assign(shader.uniforms, uniforms, {
        uTime: furSharedUniforms.uTime,
        uWind: furSharedUniforms.uWind,
      });
      let s = swapChunk(shader.vertexShader, "#include <common>", `#include <common>\n${furVertexSource}`);
      s = swapChunk(s, "#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);");
      s = swapChunk(
        s,
        "#include <begin_vertex>",
        `${FUR_SKIN_IT}\nvFurTangent = mat3(modelViewMatrix) * furTangent;\nvFurNormal = mat3(modelViewMatrix) * furNormal;`,
      );
      s = swapChunk(s, "#include <skinning_vertex>", "");
      s = swapChunk(s, "#include <project_vertex>", FUR_PLACE_IT);
      shader.vertexShader = s;

      let f = swapChunk(
        shader.fragmentShader,
        "#include <lights_physical_pars_fragment>",
        FUR_FRAGMENT_LIGHT,
      );
      f = swapChunk(f, "#include <common>", "#include <common>\nuniform float uAmbient;");
      f = swapChunk(f, "#include <color_fragment>", "diffuseColor.rgb *= vFurColor;");
      f = swapChunk(
        f,
        "#include <normal_fragment_begin>",
        "vec3 normal = normalize(vFurNormal + 0.25 * normalize(vViewPosition));\nvec3 nonPerturbedNormal = normal;",
      );
      f = swapChunk(f, "#include <normal_fragment_maps>", "");
      f = swapChunk(
        f,
        "#include <aomap_fragment>",
        "float furOpen = mix(uRootShade * 0.6, 1.0, smoothstep(0.0, 0.85, vFur.x)) * uAmbient;\nreflectedLight.indirectDiffuse *= furOpen;\nreflectedLight.indirectSpecular *= furOpen * 0.35;",
      );
      f = swapChunk(f, "#include <emissivemap_fragment>", "totalEmissiveRadiance += uGlow;");
      shader.fragmentShader = f;
    },
  );
  const depthDetachers: (() => void)[] = [];
  for (const m of [depth, distance]) {
    depthDetachers.push(
      attachMaterialShaderHook(m, "real-actor-fur-depth", `ra-fur-depth-v1-${cacheSuffix}`, (shader) => {
        Object.assign(shader.uniforms, uniforms, {
          uTime: furSharedUniforms.uTime,
          uWind: furSharedUniforms.uWind,
        });
        let s = swapChunk(shader.vertexShader, "#include <common>", `#include <common>\n${furVertexSource}`);
        s = swapChunk(s, "#include <begin_vertex>", FUR_SKIN_IT);
        s = swapChunk(s, "#include <skinning_vertex>", "");
        s = swapChunk(s, "#include <project_vertex>", FUR_PLACE_IT);
        shader.vertexShader = s;
      }),
    );
  }
  return { detachMain, depthDetachers };
}

export function createFurCoat(
  groom: Groom,
  body: THREE.SkinnedMesh,
  name: string,
  look: FurLook = {},
): FurCoat {
  const { at, index } = buildRibbon(look.segments ?? 5);
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(at, 3));
  g.setIndex(index);
  const d = groom.data;
  const trimCount = groom.length * 4;
  const each = (array: THREE.TypedArray, normalized = false) => {
    const trimmed =
      groom.length < groom.count
        ? (array as Float32Array | Int8Array | Uint8Array | Uint16Array).slice(0, trimCount)
        : array;
    return new THREE.InstancedBufferAttribute(trimmed, 4, normalized);
  };
  g.setAttribute("aRoot", each(d.root));
  g.setAttribute("aA", each(d.a));
  g.setAttribute("aB", each(d.b));
  g.setAttribute("aC", each(d.c));
  g.setAttribute("aNormal", each(d.normal, true));
  g.setAttribute("aFrom", each(d.from, true));
  g.setAttribute("aTo", each(d.to, true));
  g.setAttribute("skinIndex", each(d.bones));
  g.setAttribute("skinWeight", each(d.weights, true));
  if (look.move) g.setAttribute("aMove", look.move);
  g.instanceCount = groom.length;

  const uniforms: FurCoatControl["uniforms"] = {
    uMinPixels: { value: look.minPixels ?? 1 },
    uPixelScale: furSharedUniforms.uPixelScale,
    uWidth: { value: 1 },
    uLoose: { value: look.loose ?? 1 },
    uDrag: { value: new THREE.Vector3() },
    uWet: { value: 0 },
    uGlow: { value: new THREE.Color(0, 0, 0) },
    uSheen: { value: look.sheen ?? 1 },
    uThrough: { value: look.through ?? 0.5 },
    uRootShade: { value: look.rootShade ?? 0.35 },
    uAmbient: { value: look.ambient ?? 1 },
    uFury: look.fury?.snarl ?? { value: 0 },
  };

  const cacheSuffix = [
    look.move ? "follows" : "static",
    look.fury ? "snarls" : "",
  ]
    .filter(Boolean)
    .join("-");
  const material = new THREE.MeshStandardMaterial({
    name,
    roughness: 0.75,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  const distance = new THREE.MeshDistanceMaterial({ side: THREE.DoubleSide });
  const { detachMain, depthDetachers } = attachFurShaderHooks(
    material,
    depth,
    distance,
    uniforms,
    cacheSuffix,
  );
  if (look.move || look.fury) {
    const extraDefines: Record<string, string> = {
      ...(look.move ? { FUR_FOLLOWS: "" } : {}),
      ...(look.fury ? { FUR_SNARLS: "" } : {}),
    };
    for (const m of [material, depth, distance]) {
      m.defines = { ...m.defines, ...extraDefines };
    }
  }

  const mesh = new THREE.SkinnedMesh<THREE.InstancedBufferGeometry, THREE.MeshStandardMaterial>(
    g,
    material,
  );
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.customDepthMaterial = depth;
  mesh.customDistanceMaterial = distance;
  mesh.position.copy(body.position);
  mesh.quaternion.copy(body.quaternion);
  mesh.scale.copy(body.scale);
  mesh.bind(body.skeleton, body.bindMatrix);
  const host = look.into ?? body.parent;
  if (host) host.add(mesh);

  let disposed = false;
  const result = Object.assign(mesh, {
    coat: {
      uniforms,
      density(fraction: number) {
        g.instanceCount = Math.round(groom.length * THREE.MathUtils.clamp(fraction, 0, 1));
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        detachMain();
        for (const d of depthDetachers) d();
        mesh.removeFromParent();
        if (mesh.customDepthMaterial === depth) {
          mesh.customDepthMaterial = undefined as unknown as THREE.Material;
        }
        if (mesh.customDistanceMaterial === distance) {
          mesh.customDistanceMaterial = undefined as unknown as THREE.Material;
        }
        disposeFurGeometry(g);
        material.dispose();
        depth.dispose();
        distance.dispose();
      },
    },
  });
  furCoatMeta.set(result, { cacheSuffix });
  return result;
}

export function cloneFurCoat(
  source: FurCoat,
  twinMesh: THREE.SkinnedMesh,
  opts: { share?: number; tone?: THREE.ColorRepresentation } = {},
): FurCoat {
  const full = source.geometry;
  const thin = new THREE.InstancedBufferGeometry();
  for (const [key, value] of Object.entries(full.attributes)) thin.setAttribute(key, value);
  thin.setIndex(full.getIndex());
  retainSharedFurGeometry(full, thin);
  const initialCount = Math.round(full.instanceCount * THREE.MathUtils.clamp(opts.share ?? 1, 0, 1));
  thin.instanceCount = initialCount;

  const srcU = source.coat.uniforms;
  const twinUniforms: FurCoatControl["uniforms"] = {
    uMinPixels: { value: srcU.uMinPixels.value },
    uPixelScale: furSharedUniforms.uPixelScale,
    uWidth: { value: srcU.uWidth.value },
    uLoose: { value: srcU.uLoose.value },
    uDrag: { value: srcU.uDrag.value.clone() },
    uWet: { value: srcU.uWet.value },
    uGlow: { value: srcU.uGlow.value.clone() },
    uSheen: { value: srcU.uSheen.value },
    uThrough: { value: srcU.uThrough.value },
    uRootShade: { value: srcU.uRootShade.value },
    uAmbient: { value: srcU.uAmbient.value },
    uFury: { value: srcU.uFury.value },
  };

  const cacheSuffix = furCoatMeta.get(source)?.cacheSuffix ?? "static";
  const material = source.material.clone();
  stripSharedUserData(material);
  if (opts.tone !== undefined) material.color.multiply(new THREE.Color(opts.tone));
  stripMaterialShaderHook(material, "real-actor-fur");
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  const distance = new THREE.MeshDistanceMaterial({ side: THREE.DoubleSide });
  const { detachMain, depthDetachers } = attachFurShaderHooks(
    material,
    depth,
    distance,
    twinUniforms,
    cacheSuffix,
  );
  if (source.material.defines) {
    const copiedDefines = { ...source.material.defines };
    material.defines = { ...copiedDefines };
    depth.defines = { ...copiedDefines };
    distance.defines = { ...copiedDefines };
  }

  twinMesh.geometry = thin;
  twinMesh.material = material;
  twinMesh.customDepthMaterial = depth;
  twinMesh.customDistanceMaterial = distance;

  let disposed = false;
  const twinCoat = Object.assign(
    twinMesh as THREE.SkinnedMesh<THREE.InstancedBufferGeometry, THREE.MeshStandardMaterial>,
    {
      coat: {
        uniforms: twinUniforms,
        density(fraction: number) {
          thin.instanceCount = Math.round(initialCount * THREE.MathUtils.clamp(fraction, 0, 1));
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          detachMain();
          for (const d of depthDetachers) d();
          twinMesh.removeFromParent();
          if (twinMesh.customDepthMaterial === depth) {
            twinMesh.customDepthMaterial = undefined as unknown as THREE.Material;
          }
          if (twinMesh.customDistanceMaterial === distance) {
            twinMesh.customDistanceMaterial = undefined as unknown as THREE.Material;
          }
          disposeFurGeometry(thin);
          material.dispose();
          depth.dispose();
          distance.dispose();
        },
      },
      follow: undefined,
    },
  );
  furCoatMeta.set(twinCoat, { cacheSuffix });
  return twinCoat;
}

export interface FurSkinSample {
  at: THREE.Vector3;
  normal: THREE.Vector3;
  color: THREE.Color;
  u: number;
  v: number;
}

export interface FurTuft {
  length: number;
  flow: THREE.Vector3;
  lift: number;
  width: number;
  root?: number;
  tip?: number;
  stiff?: number;
  tint?: THREE.Color;
  stray?: number;
  hang?: number;
}

export interface FurCoatSpec extends FurLook {
  name: string;
  count: number;
  seed: number;
  density?: (at: THREE.Vector3) => number;
  where?: THREE.Texture;
  tries?: number;
  follows?: boolean;
  tuft: (skin: FurSkinSample, out: FurTuft) => boolean;
}

export function scatterFurCoat(body: THREE.SkinnedMesh, spec: FurCoatSpec): FurCoat {
  const g = body.geometry;
  const pos = g.getAttribute("position");
  const nor = g.getAttribute("normal");
  const uv = g.getAttribute("uv");
  const bones = g.getAttribute("skinIndex");
  const weights = g.getAttribute("skinWeight");
  const index = g.getIndex();
  const faceCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);
  const mat = (Array.isArray(body.material) ? body.material[0] : body.material) as
    | THREE.MeshStandardMaterial
    | undefined;
  const fallbackColor = mat?.color ? mat.color.clone() : new THREE.Color(1, 1, 1);
  let pixel: TexturePixelReader = (_u, _v, out) => out.copy(fallbackColor);
  if (mat?.map?.image) {
    try {
      pixel = readTexturePixels(mat.map);
    } catch {
      pixel = (_u, _v, out) => out.copy(fallbackColor);
    }
  }
  const where = spec.where?.image ? readTexturePixels(spec.where) : undefined;
  const grown = new THREE.Color();
  const next = lcgRandom(spec.seed);

  const sum = new Float64Array(faceCount);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const mid = new THREE.Vector3();
  let total = 0;
  for (let f = 0; f < faceCount; f++) {
    const i0 = index ? index.getX(f * 3) : f * 3;
    const i1 = index ? index.getX(f * 3 + 1) : f * 3 + 1;
    const i2 = index ? index.getX(f * 3 + 2) : f * 3 + 2;
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    const area = ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() * 0.5;
    mid.copy(a).add(b).add(c).divideScalar(3);
    total += area * (spec.density?.(mid) ?? 1);
    sum[f] = total;
  }

  const groom = new Groom(spec.count, next);
  const skin: FurSkinSample = {
    at: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    color: new THREE.Color(),
    u: 0,
    v: 0,
  };
  const tuft: FurTuft = {
    length: 0.01,
    flow: new THREE.Vector3(),
    lift: 0.3,
    width: 0.0006,
  };
  const along = new THREE.Vector3();
  const side = new THREE.Vector3();
  const strand: Strand = {
    root: new THREE.Vector3(),
    a: new THREE.Vector3(),
    b: new THREE.Vector3(),
    c: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    width: 0,
    from: new THREE.Color(),
    to: new THREE.Color(),
    bones: [0, 0, 0, 0],
    weights: [1, 0, 0, 0],
    stiff: 0,
  };
  const hold = new Map<number, number>();
  const corners = spec.follows
    ? { ids: new Uint32Array(spec.count * 3), weights: new Float32Array(spec.count * 3) }
    : undefined;

  if (total > 0 && faceCount > 0) {
    const maxTries = spec.count * (spec.tries ?? 4);
    for (let tries = 0; tries < maxTries && !groom.full; tries++) {
      const want = next() * total;
      let lo = 0;
      let hi = faceCount - 1;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (sum[m]! < want) lo = m + 1;
        else hi = m;
      }
      const ids: [number, number, number] = index
        ? [index.getX(lo * 3), index.getX(lo * 3 + 1), index.getX(lo * 3 + 2)]
        : [lo * 3, lo * 3 + 1, lo * 3 + 2];
      let r = Math.sqrt(next());
      const q = next();
      const w: [number, number, number] = [1 - r, r * (1 - q), r * q];
      skin.at.set(0, 0, 0);
      skin.normal.set(0, 0, 0);
      let u = 0;
      let v = 0;
      hold.clear();
      for (let k = 0; k < 3; k++) {
        const id = ids[k]!;
        const wk = w[k]!;
        skin.at.addScaledVector(a.fromBufferAttribute(pos, id), wk);
        if (nor) skin.normal.addScaledVector(a.fromBufferAttribute(nor, id), wk);
        if (uv) {
          u += uv.getX(id) * wk;
          v += uv.getY(id) * wk;
        }
        if (bones && weights) {
          for (let j = 0; j < 4; j++) {
            const bone = bones.getComponent(id, j);
            hold.set(bone, (hold.get(bone) ?? 0) + weights.getComponent(id, j) * wk);
          }
        }
      }
      if (where && where(u, v, grown).r < next()) continue;
      if (skin.normal.lengthSq() > 1e-12) skin.normal.normalize();
      else skin.normal.set(0, 1, 0);
      skin.u = u;
      skin.v = v;
      pixel(u, v, skin.color);
      tuft.lift = 0.3;
      tuft.root = 0.55;
      tuft.tip = 1.25;
      tuft.stiff = 0;
      tuft.tint = undefined;
      tuft.stray = 0.7;
      tuft.hang = 0;
      if (!spec.tuft(skin, tuft)) continue;
      const n = skin.normal;
      along.copy(tuft.flow).addScaledVector(n, -tuft.flow.dot(n));
      if (along.lengthSq() < 1e-8) continue;
      along.normalize();
      side.crossVectors(n, along);
      const stray = (next() - 0.5) * (tuft.stray ?? 0.7);
      along.addScaledVector(side, stray).normalize();
      const size = tuft.length * (0.65 + 0.6 * next());
      const lift = tuft.lift * (0.6 + 0.8 * next());
      const curl = (next() - 0.5) * 0.5;
      strand.root.copy(skin.at).addScaledVector(n, -0.0006);
      strand.a
        .copy(n)
        .multiplyScalar(lift * 0.5)
        .addScaledVector(along, 0.22)
        .multiplyScalar(size);
      strand.b
        .copy(n)
        .multiplyScalar(lift * 0.85)
        .addScaledVector(along, 0.62)
        .addScaledVector(side, curl * 0.15)
        .multiplyScalar(size);
      strand.c
        .copy(n)
        .multiplyScalar(lift * 0.8)
        .addScaledVector(along, 1)
        .addScaledVector(side, curl * 0.4)
        .multiplyScalar(size);
      if (tuft.hang) {
        const free = Math.max(0.45, n.y * 0.6 + lift);
        strand.b.y -= tuft.hang * size * 0.3 * free;
        strand.c.y -= tuft.hang * size * free;
        strand.c.setLength(size);
      }
      strand.normal.copy(n);
      strand.width = tuft.width * (0.75 + 0.5 * next());
      strand.from.copy(tuft.tint ?? skin.color).multiplyScalar(tuft.root);
      strand.to.copy(tuft.tint ?? skin.color).multiplyScalar(tuft.tip);
      strand.stiff = tuft.stiff;
      const best = [...hold].sort((x, y) => y[1] - x[1]).slice(0, 4);
      const weightSum = best.reduce((acc, x) => acc + x[1], 0);
      const outBones = strand.bones as number[];
      const outWeights = strand.weights as number[];
      if (weightSum > 1e-8) {
        for (let k = 0; k < 4; k++) {
          outBones[k] = best[k]?.[0] ?? 0;
          outWeights[k] = (best[k]?.[1] ?? 0) / weightSum;
        }
      } else {
        outBones[0] = 0;
        outBones[1] = 0;
        outBones[2] = 0;
        outBones[3] = 0;
        outWeights[0] = 1;
        outWeights[1] = 0;
        outWeights[2] = 0;
        outWeights[3] = 0;
      }
      const slot = groom.add(strand, next());
      if (corners && slot >= 0) {
        corners.ids.set(ids, slot * 3);
        corners.weights.set(w, slot * 3);
      }
    }
  }

  if (spec.count > 0 && groom.length === 0) {
    const box = new THREE.Box3().setFromBufferAttribute(pos as THREE.BufferAttribute);
    const span = (axis: "x" | "y" | "z") =>
      `${axis} ${box.min[axis].toFixed(3)}..${box.max[axis].toFixed(3)}`;
    throw new Error(
      `fur coat "${spec.name}" accepted 0 of ${spec.count} tufts: density, where, tuft or a flow along the normal turned every one away. ` +
        `tuft() saw positions in mesh units, ${span("x")}, ${span("y")}, ${span("z")}; for metres pass metricSkin(mesh, person).skin`,
    );
  }

  groom.shuffle(
    next,
    corners
      ? (i, j) => {
          const ia = i * 3;
          const ja = j * 3;
          for (let k = 0; k < 3; k++) {
            const tid = corners.ids[ia + k]!;
            corners.ids[ia + k] = corners.ids[ja + k]!;
            corners.ids[ja + k] = tid;
            const tw = corners.weights[ia + k]!;
            corners.weights[ia + k] = corners.weights[ja + k]!;
            corners.weights[ja + k] = tw;
          }
        }
      : undefined,
  );

  if (!corners) return createFurCoat(groom, body, spec.name, spec);
  const activeFloats = groom.length * 3;
  const trimmedIds = groom.length < spec.count ? corners.ids.slice(0, activeFloats) : corners.ids;
  const trimmedWeights =
    groom.length < spec.count ? corners.weights.slice(0, activeFloats) : corners.weights;
  const move = new THREE.InstancedBufferAttribute(new Float32Array(activeFloats), 3);
  move.setUsage(THREE.DynamicDrawUsage);
  const coat = createFurCoat(groom, body, spec.name, { ...spec, move });
  coat.follow = (moved: Float32Array) => {
    const out = move.array as Float32Array;
    for (let i = 0; i < activeFloats; i += 3) {
      const id0 = trimmedIds[i]! * 3;
      const id1 = trimmedIds[i + 1]! * 3;
      const id2 = trimmedIds[i + 2]! * 3;
      const w0 = trimmedWeights[i]!;
      const w1 = trimmedWeights[i + 1]!;
      const w2 = trimmedWeights[i + 2]!;
      out[i] = moved[id0]! * w0 + moved[id1]! * w1 + moved[id2]! * w2;
      out[i + 1] = moved[id0 + 1]! * w0 + moved[id1 + 1]! * w1 + moved[id2 + 1]! * w2;
      out[i + 2] = moved[id0 + 2]! * w0 + moved[id1 + 2]! * w1 + moved[id2 + 2]! * w2;
    }
    move.needsUpdate = true;
  };
  return coat;
}

export interface HairCardLock {
  spine: THREE.Vector3[];
  across: THREE.Vector3;
  rootUv: THREE.Vector2;
  bones: number[];
  weights: number[];
}

export function extractHairCardLocks(
  mesh: THREE.SkinnedMesh,
  rows = 3,
  along: (uv: THREE.Vector2) => number = (uv) => uv.y,
): HairCardLock[] {
  const g = mesh.geometry;
  const pos = g.getAttribute("position");
  const uv = g.getAttribute("uv");
  const bones = g.getAttribute("skinIndex");
  const weights = g.getAttribute("skinWeight");
  const index = g.getIndex();
  if (!pos || !uv) return [];

  const parent = Int32Array.from({ length: pos.count }, (_, i) => i);
  const top = (i: number) => {
    let cur = i;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]!]!;
      cur = parent[cur]!;
    }
    return cur;
  };

  const seen = new Map<string, number>();
  for (let i = 0; i < pos.count; i++) {
    const key = `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)}`;
    const other = seen.get(key);
    if (other === undefined) seen.set(key, i);
    else parent[top(i)] = top(other);
  }
  const triCount = index ? index.count : pos.count;
  for (let i = 0; i + 2 < triCount; i += 3) {
    const i0 = index ? index.getX(i) : i;
    const i1 = index ? index.getX(i + 1) : i + 1;
    const i2 = index ? index.getX(i + 2) : i + 2;
    const a = top(i0);
    parent[top(i1)] = a;
    parent[top(i2)] = top(a);
  }

  const groups = new Map<number, number[]>();
  for (let i = 0; i < pos.count; i++) {
    const t = top(i);
    let bucket = groups.get(t);
    if (!bucket) {
      bucket = [];
      groups.set(t, bucket);
    }
    bucket.push(i);
  }

  const out: HairCardLock[] = [];
  const spot = new THREE.Vector2();
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i);
  for (const ids of groups.values()) {
    if (ids.length < rows * 2) continue;
    const ranks = ids.map((i) => ({
      i,
      s: along(spot.set(uv.getX(i), uv.getY(i))),
      u: uv.getX(i),
      v: uv.getY(i),
    }));
    ranks.sort((a, b) => a.s - b.s);
    const lines: (typeof ranks)[] = [];
    for (const r of ranks) {
      const line = lines.at(-1);
      if (line && Math.abs(line[0]!.s - r.s) < 0.012) line.push(r);
      else lines.push([r]);
    }
    if (lines.length < 2) continue;
    const spine = lines.map((l) =>
      l.reduce((acc, r) => acc.add(at(r.i)), new THREE.Vector3()).divideScalar(l.length),
    );
    const midLine = [...lines[Math.floor(lines.length / 2)]!].sort((a, b) => a.u - b.u);
    const rootIdx = lines[0]![0]!.i;
    out.push({
      spine,
      across: at(midLine.at(-1)!.i).sub(at(midLine[0]!.i)),
      rootUv: new THREE.Vector2(lines[0]![0]!.u, lines[0]![0]!.v),
      bones: bones ? [0, 1, 2, 3].map((k) => bones.getComponent(rootIdx, k)) : [0, 0, 0, 0],
      weights: weights ? [0, 1, 2, 3].map((k) => weights.getComponent(rootIdx, k)) : [1, 0, 0, 0],
    });
  }
  return out;
}

export interface HairCardsToStrandsOptions extends FurLook {
  name?: string;
  count?: number;
  seed?: number;
  rows?: number;
  along?: (uv: THREE.Vector2) => number;
  color?: THREE.ColorRepresentation;
  tipColor?: THREE.ColorRepresentation;
  width?: number;
  spread?: number;
  wander?: number;
  puff?: number;
  center?: THREE.Vector3;
  hideCards?: boolean;
}

export function hairCardsToStrands(
  cards: THREE.SkinnedMesh | readonly THREE.SkinnedMesh[],
  opts: HairCardsToStrandsOptions = {},
): FurCoat {
  const list = Array.isArray(cards) ? cards : [cards];
  if (!list.length) {
    throw new Error("hairCardsToStrands: expected at least one SkinnedMesh");
  }
  const primary = list[0]!;
  const rows = opts.rows ?? 3;
  const along = opts.along ?? ((uv: THREE.Vector2) => uv.y);
  const locks = list.flatMap((m) => extractHairCardLocks(m, rows, along));
  const count = opts.count ?? Math.max(1024, locks.length * 48);
  const next = lcgRandom(opts.seed ?? 1337);
  const groom = new Groom(count, next);

  const bounds = new THREE.Box3();
  for (const lock of locks) {
    for (const pt of lock.spine) bounds.expandByPoint(pt);
  }
  const domeCenter = opts.center
    ? opts.center.clone()
    : bounds.isEmpty()
      ? new THREE.Vector3()
      : bounds.getCenter(new THREE.Vector3());

  const srcMat = (Array.isArray(primary.material) ? primary.material[0] : primary.material) as
    | THREE.MeshStandardMaterial
    | undefined;
  let pixel: TexturePixelReader | null = null;
  if (opts.color === undefined && srcMat?.map?.image) {
    try {
      pixel = readTexturePixels(srcMat.map);
    } catch {
      pixel = null;
    }
  }
  const baseColor = new THREE.Color(opts.color ?? srcMat?.color ?? 0x2b211a);
  const tipTint = opts.tipColor !== undefined ? new THREE.Color(opts.tipColor) : null;
  const strandWidth = opts.width ?? 0.00075;
  const spreadScale = opts.spread ?? 1.25;
  const wanderScale = opts.wander ?? 0.008;
  const puffScale = opts.puff ?? 0.012;

  const out = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const tint = new THREE.Color();
  const pts = [
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
    new THREE.Vector3(),
  ] as const;
  const strand: Strand = {
    root: new THREE.Vector3(),
    a: new THREE.Vector3(),
    b: new THREE.Vector3(),
    c: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    width: strandWidth,
    from: new THREE.Color(),
    to: new THREE.Color(),
    bones: [0, 0, 0, 0],
    weights: [1, 0, 0, 0],
    stiff: 0.25,
  };

  if (locks.length > 0) {
    const per = Math.max(1, Math.ceil(count / locks.length));
    for (const lock of locks) {
      const root = lock.spine[0]!;
      out.subVectors(root, domeCenter);
      if (out.lengthSq() > 1e-12) out.normalize();
      else out.set(0, 1, 0);

      const sampleSpine = (s: number, target: THREE.Vector3) => {
        const f = s * (lock.spine.length - 1);
        const i = Math.min(lock.spine.length - 2, Math.floor(f));
        return target.lerpVectors(lock.spine[i]!, lock.spine[i + 1]!, f - i);
      };

      if (pixel) pixel(lock.rootUv.x, lock.rootUv.y, tint);
      else tint.copy(baseColor);

      for (let j = 0; j < per && !groom.full; j++) {
        const across = (next() - 0.5) * spreadScale;
        const r = next();
        const loose = next() < 0.12 ? 2.2 : 1;
        const longScale = 0.78 + 0.36 * next();
        axis.copy(lock.across);
        for (let k = 0; k < 4; k++) {
          const s = k / 3;
          const q = pts[k]!;
          sampleSpine(s, q).sub(root).multiplyScalar(longScale);
          const pinch = 1 - 0.45 * s * s;
          q.addScaledVector(axis, across * pinch);
          q.addScaledVector(out, puffScale * Math.sin(s * Math.PI) + 0.006 * loose * s * (r - 0.5));
          const wAmt = wanderScale * s * loose;
          q.x += (next() - 0.5) * wAmt;
          q.y += (next() - 0.5) * wAmt;
          q.z += (next() - 0.5) * wAmt;
        }
        const [p0, p1, p2, p3] = pts;
        strand.root.copy(root).add(p0);
        p1.sub(p0);
        p2.sub(p0);
        p3.sub(p0);
        strand.a
          .copy(p1)
          .multiplyScalar(3)
          .addScaledVector(p2, -1.5)
          .addScaledVector(p3, 1 / 3);
        strand.b
          .copy(p1)
          .multiplyScalar(-1.5)
          .addScaledVector(p2, 3)
          .addScaledVector(p3, -5 / 6);
        strand.c.copy(p3);
        dir.copy(p3);
        if (dir.lengthSq() > 1e-12) dir.normalize();
        else dir.set(0, -1, 0);
        strand.normal.copy(out).addScaledVector(dir, 0.25).normalize();
        strand.width = strandWidth * (0.72 + 0.56 * next());
        const shade = 0.75 + 0.5 * r;
        strand.from.copy(tint).multiplyScalar(0.6 * shade);
        strand.to.copy(tipTint ?? tint).multiplyScalar(1.18 * shade);
        strand.bones = lock.bones;
        strand.weights = lock.weights;
        groom.add(strand, next());
      }
    }
  }

  groom.shuffle(next);

  if (opts.hideCards ?? true) {
    for (const m of list) m.visible = false;
  }

  return createFurCoat(groom, primary, opts.name ?? "Hair strands", {
    segments: opts.segments ?? 7,
    minPixels: opts.minPixels ?? 0.9,
    sheen: opts.sheen ?? 0.65,
    through: opts.through ?? 0.4,
    rootShade: opts.rootShade ?? 0.35,
    loose: opts.loose ?? 0.65,
    ambient: opts.ambient,
    into: opts.into,
  });
}

export const FURY_GLSL = `
uniform float uFury;
float furyFold(float phase) {
  float s = 0.5 + 0.5 * sin(phase);
  return 1.0 - 2.0 * pow(1.0 - s, 1.8);
}
float furyHeight(vec3 p) {
  vec3 q = p - vec3(-0.012, 1.07, 1.23);
  float d = length(vec3(q.x * 0.82, q.y, q.z * 0.92));
  float wander = 0.0038 * sin(p.x * 74.0 + p.y * 41.0) + 0.0027 * sin(p.z * 97.0 - p.x * 118.0 + 1.3) + 0.0016 * sin(p.x * 233.0 + p.z * 181.0);
  float snout = smoothstep(0.032, 0.058, d) * (1.0 - smoothstep(0.125, 0.168, d)) * smoothstep(-0.036, 0.004, q.y);
  float folds = furyFold((d + wander) * 6.2832 / 0.0175) * snout;
  float off = abs(q.x);
  float brow = smoothstep(1.175, 1.2, p.y) * (1.0 - smoothstep(1.25, 1.285, p.y)) * (1.0 - smoothstep(0.03, 0.062, off)) * smoothstep(0.93, 0.98, p.z);
  float frown = furyFold((off + 0.5 * wander) * 6.2832 / 0.019 + 1.6) * brow;
  return 0.0042 * folds * (0.7 + 0.3 * sin(p.x * 61.0 + p.y * 83.0 + p.z * 47.0)) + 0.0032 * frown;
}
vec3 furyNormal(vec3 p, vec3 n, float h) {
  const float e = 0.0012;
  vec3 slope = vec3(furyHeight(p + vec3(e, 0.0, 0.0)), furyHeight(p + vec3(0.0, e, 0.0)), furyHeight(p + vec3(0.0, 0.0, e))) - h;
  slope /= e;
  return normalize(n - uFury * (slope - n * dot(slope, n)));
}
float furyShade(float h) { return mix(1.0, 0.24, uFury * (1.0 - smoothstep(-0.0038, 0.0005, h))); }
`;

export const SHEATHE = `
uniform float uSheath;
vec3 sheathe(vec3 p) {
  float tooth = step(p.y, 0.972) * step(0.903, p.y) * step(1.085, p.z) * step(abs(p.x + 0.016), 0.095);
  p.y = mix(p.y, 0.972 - 0.1 * (0.972 - p.y), tooth * uSheath);
  return p;
}
`;

export interface Fury {
  snarl: { value: number };
  sheath: { value: number };
}

export function calmFace(): Fury {
  return { snarl: { value: 0 }, sheath: { value: 1 } };
}

export function wrinkle(material: THREE.Material, fury: Fury): () => void {
  return attachMaterialShaderHook(material, "real-actor-fury", "ra-fury-v1", (shader) => {
    Object.assign(shader.uniforms, { uFury: fury.snarl, uSheath: fury.sheath });
    let v = swapChunk(
      shader.vertexShader,
      "#include <common>",
      `#include <common>\n${FURY_GLSL}${SHEATHE}\nvarying float vFury;`,
    );
    v = swapChunk(
      v,
      "#include <beginnormal_vertex>",
      "#include <beginnormal_vertex>\nfloat furyH = furyHeight(position);\nvFury = furyShade(furyH);\nobjectNormal = furyNormal(position, objectNormal, furyH);",
    );
    shader.vertexShader = swapChunk(
      v,
      "#include <begin_vertex>",
      "#include <begin_vertex>\ntransformed = sheathe(transformed) + normal * furyH * uFury;",
    );
    const f = swapChunk(
      shader.fragmentShader,
      "#include <common>",
      "#include <common>\nvarying float vFury;",
    );
    shader.fragmentShader = swapChunk(
      f,
      "#include <color_fragment>",
      "#include <color_fragment>\ndiffuseColor.rgb *= vFury;",
    );
  });
}

export function wrinkledShadow(mesh: THREE.Mesh, fury: Fury): () => void {
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  const distance = new THREE.MeshDistanceMaterial();
  mesh.customDepthMaterial = depth;
  mesh.customDistanceMaterial = distance;
  const detachers: (() => void)[] = [];
  for (const m of [depth, distance]) {
    detachers.push(
      attachMaterialShaderHook(m, "real-actor-fury-depth", "ra-fury-depth-v1", (shader) => {
        Object.assign(shader.uniforms, { uFury: fury.snarl, uSheath: fury.sheath });
        const v = swapChunk(
          shader.vertexShader,
          "#include <common>",
          `#include <common>\n${FURY_GLSL}${SHEATHE}`,
        );
        shader.vertexShader = swapChunk(
          v,
          "#include <begin_vertex>",
          "#include <begin_vertex>\ntransformed = sheathe(transformed) + normal * (furyHeight(position) * uFury - 0.002);",
        );
      }),
    );
  }
  return () => {
    for (const d of detachers) d();
    if (mesh.customDepthMaterial === depth) mesh.customDepthMaterial = undefined as unknown as THREE.Material;
    if (mesh.customDistanceMaterial === distance) mesh.customDistanceMaterial = undefined as unknown as THREE.Material;
    depth.dispose();
    distance.dispose();
  };
}

export const FUR_SNARLS: Readonly<Record<string, readonly [x: number, y: number, z: number]>> = {
  lip_upper: [0.005, 0.03, -0.014],
  mouth_corner: [0.016, 0.034, -0.046],
  cheek: [0.015, 0.044, -0.002],
  nostril: [0.008, 0.011, -0.002],
  brow_inner: [-0.009, -0.034, 0.021],
  brow_outer: [0.003, 0.012, 0.008],
};

export interface FuryRigTarget {
  readonly bones?: ReadonlyMap<string, THREE.Bone>;
  nudge(name: string, by: THREE.Vector3): void;
  twist(name: string, axis: THREE.Vector3, angle: number): void;
}

const _furyPull = new THREE.Vector3();
const _furyAlong = new THREE.Vector3(0, 0, 1);

export function bareTeeth(
  rig: FuryRigTarget,
  k: number,
  sheath = 1 - k,
): void {
  const has = (name: string) => !rig.bones || rig.bones.has(name);
  for (const [side, out] of [
    ["L", 1],
    ["R", -1],
  ] as const) {
    for (const [bone, [x, y, z]] of Object.entries(FUR_SNARLS)) {
      const target = `${bone}.${side}`;
      if (has(target)) rig.nudge(target, _furyPull.set(x * out, y, z).multiplyScalar(k));
    }
    if (has(`lip_upper.${side}`)) {
      rig.nudge(`lip_upper.${side}`, _furyPull.set(0, -0.026 * sheath, 0));
    }
    if (has(`eyelid_upper.${side}`)) {
      rig.twist(`eyelid_upper.${side}`, _furyAlong, 0.3 * out * k);
    }
  }
  if (has("muzzle_snarl")) {
    rig.nudge("muzzle_snarl", _furyPull.set(0, 0.044, -0.026).multiplyScalar(k));
  }
  if (has("lip_lower")) {
    rig.nudge("lip_lower", _furyPull.set(0, -0.014, -0.004).multiplyScalar(k));
  }
}
