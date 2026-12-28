import * as TSL from "three/tsl";
import * as THREE from "three/webgpu";

import { getMaterialHookUniforms, listMaterialHookIds } from "./material-hooks";
import type { FilmRenderer } from "./renderer";

declare const GPUTextureUsage: Record<"COPY_DST" | "COPY_SRC" | "RENDER_ATTACHMENT", number>;
declare const GPUBufferUsage: Record<"COPY_DST" | "MAP_READ", number>;
declare const GPUMapMode: Record<"READ", number>;

export class BakeUnreadable extends Error {}

const unreadable = (what: string): never => {
  throw new BakeUnreadable(what);
};

const rotate = (x: number, bits: number) => (x << bits) | (x >>> (32 - bits));
const mixLane = (lane: number, word: number) =>
  Math.imul(rotate((lane + Math.imul(word, 0x85ebca77)) | 0, 13), 0x9e3779b1);
const avalanche = (x: number) => {
  let h = x ^ (x >>> 16);
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};

function createHash128() {
  const lanes = new Int32Array([0x24234428, 0x85ebca77 | 0, 0x165667b1, 0x61c8864f]);
  let count = 0;
  const float = new Float64Array(1);
  const halves = new Int32Array(float.buffer);
  const word = (value: number) => {
    lanes[count & 3] = mixLane(lanes[count & 3]!, value);
    count++;
  };
  const words = (source: Int32Array) => {
    let i = 0;
    while (count & 3 && i < source.length) word(source[i++]!);
    let [a, b, c, d] = lanes as unknown as [number, number, number, number];
    const whole = i + ((source.length - i) & ~3);
    count += whole - i;
    for (; i < whole; i += 4) {
      a = mixLane(a, source[i]!);
      b = mixLane(b, source[i + 1]!);
      c = mixLane(c, source[i + 2]!);
      d = mixLane(d, source[i + 3]!);
    }
    lanes.set([a, b, c, d]);
    while (i < source.length) word(source[i++]!);
  };
  const num = (value: number) => {
    float[0] = value;
    word(halves[0]!);
    word(halves[1]!);
  };
  const str = (value: string) => {
    word(value.length);
    for (let i = 0; i < value.length; i += 2)
      word(value.charCodeAt(i) | (value.charCodeAt(i + 1) << 16));
  };
  const bytes = (view: ArrayBufferView) => {
    str(view.constructor.name);
    word(view.byteLength);
    let { buffer, byteOffset } = view;
    if (byteOffset % 4) {
      buffer = buffer.slice(byteOffset, byteOffset + view.byteLength);
      byteOffset = 0;
    }
    const length = view.byteLength >> 2;
    words(new Int32Array(buffer, byteOffset, length));
    const tail = new Uint8Array(buffer, byteOffset + length * 4, view.byteLength - length * 4);
    for (const byte of tail) word(byte);
  };
  const hex = () =>
    Array.from(lanes, (lane, i) =>
      avalanche(lane ^ count ^ rotate(lanes[(i + 1) & 3]!, 7))
        .toString(16)
        .padStart(8, "0"),
    ).join("");
  return { num, str, bytes, hex };
}

type Hash = ReturnType<typeof createHash128>;

export async function readTarget(
  renderer: THREE.WebGPURenderer,
  texture: THREE.Texture,
): Promise<ArrayBufferView[]> {
  const target = texture.renderTarget ?? unreadable("a render target texture without its target");
  const index = target.textures.indexOf(texture);
  const { width, height } = target;
  const layers = (texture as THREE.CubeTexture).isCubeTexture ? 6 : target.depth;
  return Promise.all(
    Array.from({ length: layers }, (_, layer) =>
      renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height, index, layer),
    ),
  );
}

async function sourcePixels(device: GPUDevice, image: any): Promise<Uint8Array> {
  const width: number = image.naturalWidth ?? image.width;
  const height: number = image.naturalHeight ?? image.height;
  const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
  const texture = device.createTexture({
    size: [width, height],
    format: "rgba8unorm",
    usage:
      GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  const buffer = device.createBuffer({
    size: bytesPerRow * height,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    device.queue.copyExternalImageToTexture({ source: image }, { texture }, [width, height]);
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    return new Uint8Array(buffer.getMappedRange()).slice();
  } finally {
    buffer.destroy();
    texture.destroy();
  }
}

interface Kept {
  stamp: string;
  from: unknown;
  value: Promise<string>;
}
const keptDigests = new WeakMap<object, Kept>();

const digestOf = async (fill: (h: Hash) => void | Promise<void>): Promise<string> => {
  const h = createHash128();
  await fill(h);
  return h.hex();
};

const remember = (
  owner: object,
  stamp: string,
  from: unknown,
  fill: (h: Hash) => void | Promise<void>,
): Promise<string> => {
  const known = keptDigests.get(owner);
  if (known && known.stamp === stamp && known.from === from) return known.value;
  const value = digestOf(fill);
  keptDigests.set(owner, { stamp, from, value });
  return value;
};

const CALLBACKS = ["onBeforeRender", "onAfterRender", "onBeforeShadow", "onAfterShadow"] as const;
const LIGHT_KINDS = [
  "isAmbientLight",
  "isHemisphereLight",
  "isDirectionalLight",
  "isPointLight",
  "isSpotLight",
  "isRectAreaLight",
  "isLightProbe",
  "isSunLight",
];
const UNDRAWN_MATERIAL_KEYS = new Set(["uuid", "name", "userData", "version", "_listeners"]);
const UNDRAWN_NODE_KEYS = new Set(["uuid", "id", "version", "parents", "stackTrace"]);
const THREE_NODES = new Map<unknown, string>(Object.entries(TSL).map(([name, node]) => [node, name]));

const describe = (o: any) => `${o.type}${o.name ? ` "${o.name}"` : ""}`;

export async function bakeDigest(
  renderer: FilmRenderer,
  scene: THREE.Scene,
  skip: THREE.Object3D,
  options: unknown,
): Promise<string> {
  const h = createHash128();
  const later: Promise<string>[] = [];
  const defer = (part: Promise<string>) => {
    part.catch(() => {});
    later.push(part);
  };
  const materials = new Map<any, string>();
  const nodes = new Map<any, string>();

  const texture = (t: any) => {
    if (
      t.isVideoTexture ||
      t.isVideoFrameTexture ||
      t.isFramebufferTexture ||
      t.isExternalTexture ||
      t.isDepthTexture
    )
      unreadable(`a ${t.constructor.name}`);
    value([
      Boolean(t.isCubeTexture),
      Boolean(t.isData3DTexture),
      Boolean(t.isDataArrayTexture),
      t.mapping,
      t.channel,
      t.wrapS,
      t.wrapT,
      t.wrapR,
      t.magFilter,
      t.minFilter,
      t.anisotropy,
      t.format,
      t.internalFormat,
      t.type,
      t.offset,
      t.repeat,
      t.center,
      t.rotation,
      t.matrixAutoUpdate ? null : t.matrix,
      t.generateMipmaps,
      t.premultiplyAlpha,
      t.flipY,
      t.unpackAlignment,
      t.colorSpace,
      t.compareFunction,
    ]);
    if (t.isRenderTargetTexture) {
      if (t.isArrayTexture) unreadable("a layered render target");
      defer(
        digestOf(async (own) => {
          for (const layer of await readTarget(renderer, t)) own.bytes(layer);
        }),
      );
      return;
    }
    const stamp = `${t.source.version}:${t.version}`;
    defer(
      remember(t, stamp, t.image, async (own) => {
        const faces = t.isCubeTexture ? t.image : t.isCompressedTexture ? [] : [t.image];
        for (const image of [...faces, ...(t.mipmaps ?? [])].flat()) {
          if (image?.isTexture) unreadable("a cube made of textures");
          const size = [image?.width ?? 0, image?.height ?? 0, image?.depth ?? 0];
          for (const n of size) own.num(n);
          if (image?.data && ArrayBuffer.isView(image.data)) own.bytes(image.data);
          else if (size[0] && size[1]) own.bytes(await sourcePixels(renderer.device, image));
        }
      }),
    );
  };

  const node = (n: any, where: string, depth: number) => {
    const known = THREE_NODES.get(n) ?? nodes.get(n);
    if (known !== undefined) return h.str(known);
    const id = `node ${nodes.size}`;
    nodes.set(n, id);
    h.str(id);
    h.str(n.type);
    for (const key of Object.keys(n).sort()) {
      if (key.startsWith("_") || UNDRAWN_NODE_KEYS.has(key)) continue;
      h.str(key);
      value(n[key], `${where}.${key}`, depth);
    }
  };

  const value = (v: any, where = "a value", depth = 0): void => {
    if (v === null || v === undefined) return h.str("-");
    if (typeof v === "boolean" || typeof v === "number") {
      h.str(typeof v);
      return h.num(Number(v));
    }
    if (typeof v === "string") return h.str(v);
    if (typeof v !== "object") unreadable(`${where} is a ${typeof v}`);
    if (v.isNode) return node(v, where, depth);
    if (depth > 8) unreadable(`${where} nests too deep`);
    const next = (item: unknown) => value(item, where, depth + 1);
    if (ArrayBuffer.isView(v)) return h.bytes(v);
    if (Array.isArray(v)) {
      h.num(v.length);
      return v.forEach(next);
    }
    if (v.isTexture) return texture(v);
    if (v.isRenderTarget) return next(v.textures);
    if (v.isEuler) return next([v.x, v.y, v.z, v.order]);
    if (v.isQuaternion) return next([v.x, v.y, v.z, v.w]);
    if (v.isSphericalHarmonics3) return next(v.coefficients);
    if (v.isPlane) return next([v.normal, v.constant]);
    if (v.isBox2 || v.isBox3) return next([v.min, v.max]);
    if (v.isSphere) return next([v.center, v.radius]);
    if (v.isColor || v.isVector2 || v.isVector3 || v.isVector4 || v.isMatrix3 || v.isMatrix4)
      return next(v.toArray());
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null)
      unreadable(`${where} is a ${v.constructor?.name ?? "class instance"}`);
    for (const key of Object.keys(v).sort()) {
      h.str(key);
      value(v[key], `${where}.${key}`, depth + 1);
    }
  };

  const material = (m: any, object: THREE.Object3D) => {
    const known = materials.get(m);
    if (known !== undefined) return h.str(known);
    const id = `material ${materials.size}`;
    materials.set(m, id);
    h.str(id);
    const base = THREE.Material.prototype as any;
    if (m.onBeforeRender !== base.onBeforeRender)
      unreadable(`onBeforeRender of ${describe(m)} on ${describe(object)}`);
    if (m.onBeforeCompile !== base.onBeforeCompile) unreadable(`onBeforeCompile of ${describe(m)}`);
    h.str(m.type);
    const hooked = listMaterialHookIds(m).length > 0;
    if (hooked) {
      h.str(m.customProgramCacheKey());
      const uniforms = getMaterialHookUniforms(m) as Record<string, any>;
      for (const name of Object.keys(uniforms).sort()) {
        const entry = uniforms[name];
        h.str(name);
        value(entry.isNode ? entry : entry.value, `uniform ${name} of ${describe(m)}`);
      }
    }
    for (const key of Object.keys(m).sort()) {
      if (UNDRAWN_MATERIAL_KEYS.has(key)) continue;
      if (typeof m[key] === "function") {
        if (!hooked) unreadable(`${key}() of ${describe(m)}`);
        continue;
      }
      h.str(key);
      value(m[key], `${key} of ${describe(m)}`);
    }
  };

  const attribute = (a: any) => {
    if (!a) return h.str("-");
    if (a.isGLBufferAttribute) unreadable("a GL buffer attribute");
    const data = a.isInterleavedBufferAttribute ? a.data : a;
    value([a.itemSize, a.offset, data.stride, a.normalized, a.gpuType, data.meshPerAttribute]);
    defer(remember(data, String(data.version), data.array, (own) => own.bytes(data.array)));
  };

  const geometry = (g: any) => {
    for (const name of Object.keys(g.attributes).sort()) {
      h.str(name);
      attribute(g.attributes[name]);
    }
    attribute(g.index);
    for (const name of Object.keys(g.morphAttributes).sort()) {
      h.str(name);
      for (const target of g.morphAttributes[name]) attribute(target);
    }
    value([
      g.morphTargetsRelative,
      g.groups.map((group: any) => [group.start, group.count, group.materialIndex]),
      g.drawRange.start,
      g.drawRange.count,
      g.isInstancedBufferGeometry ? g.instanceCount : null,
    ]);
  };

  const culledBounds = (owner: any, culled: boolean) => {
    if (culled && owner.boundingSphere === null) owner.computeBoundingSphere();
    value(culled ? owner.boundingSphere : null);
  };

  const renderable = (o: any) => {
    value([
      o.matrixWorld,
      o.layers.mask,
      o.frustumCulled,
      o.castShadow,
      o.receiveShadow,
      o.morphTargetInfluences,
      o.center,
    ]);
    geometry(o.geometry);
    culledBounds(o.geometry, o.frustumCulled);
    if (o.isInstancedMesh) {
      h.num(o.count);
      attribute(o.instanceMatrix);
      attribute(o.instanceColor);
      value(o.morphTexture);
      culledBounds(o, o.frustumCulled);
    }
    if (o.isSkinnedMesh) {
      value([o.bindMode, o.bindMatrix, o.bindMatrixInverse]);
      value(o.skeleton.bones.map((bone: THREE.Bone) => bone.matrixWorld));
      value(o.skeleton.boneInverses);
      culledBounds(o, o.frustumCulled);
    }
    const drawn = [o.material].flat().filter(Boolean);
    for (const m of drawn) material(m, o);
  };

  const light = (l: any) => {
    const kind = LIGHT_KINDS.find((flag) => l[flag]) ?? unreadable(`a light of type ${l.type}`);
    value([
      kind,
      l.matrixWorld,
      l.layers.mask,
      l.color,
      l.colorNode,
      l.intensity,
      l.distance,
      l.decay,
      l.angle,
      l.penumbra,
      l.width,
      l.height,
      l.groundColor,
      l.sh,
      l.map,
      l.target?.matrixWorld,
      l.castShadow,
    ]);
    if (!l.castShadow || !l.shadow) return;
    const s = l.shadow;
    if (s.autoUpdate === false && !s.needsUpdate && s.map && s.intensity !== 0)
      unreadable(`the frozen shadow map of ${describe(l)}`);
    value(s.autoUpdate || s.needsUpdate);
    const own = Object.keys(s).filter(
      (key) =>
        !key.startsWith("_") &&
        !["camera", "map", "mapPass", "matrix", "autoUpdate", "needsUpdate"].includes(key),
    );
    for (const key of own.sort()) {
      h.str(key);
      value(s[key], `shadow.${key} of ${describe(l)}`);
    }
    const c = s.camera;
    if (l.isDirectionalLight)
      value([c.left, c.right, c.top, c.bottom, c.near, c.far, c.zoom, c.up]);
    else value([c.near, l.distance || c.far]);
  };

  const walk = (o: any, evenHidden = false) => {
    if ((!o.visible && !evenHidden) || o === skip) return;
    for (const name of CALLBACKS)
      if (o[name] !== (THREE.Object3D.prototype as any)[name])
        unreadable(`${name} of ${describe(o)}`);
    if (o.isBatchedMesh || o.isLensflare) unreadable(describe(o));
    h.str(o.type);
    h.num(o.renderOrder);
    const levels = o.isLOD && o.autoUpdate ? new Set(o.levels.map((level: any) => level.object)) : null;
    if (o.isLOD)
      value([o.autoUpdate, o.matrixWorld, o.levels.map((l: any) => [l.distance, l.hysteresis])]);
    if (o.isLightProbeGrid) {
      value([o.resolution, o.boundingBox]);
      value([o.intensity, o.priority]);
      value(o.texture);
    } else if (o.isLight) light(o);
    else if (o.isMesh || o.isPoints || o.isLine || o.isSprite) renderable(o);
    for (const child of o.children) walk(child, levels?.has(child));
  };

  if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld(true);
  const { vendor, architecture, device, description } = renderer.device.adapterInfo;
  value([
    options,
    [vendor, architecture, device, description],
    THREE.REVISION,
    THREE.ColorManagement.enabled,
    THREE.ColorManagement.workingColorSpace,
    renderer.shadowMap.enabled,
    renderer.shadowMap.type,
    (renderer.contextNode.value as { shadowFilterKey?: string }).shadowFilterKey,
    renderer.toneMapping,
    renderer.toneMappingExposure,
    renderer.outputColorSpace,
    renderer.sortObjects,
    renderer.logarithmicDepthBuffer,
    renderer.reversedDepthBuffer,
    renderer.getClearColor(new THREE.Color()),
    renderer.getClearAlpha(),
  ]);
  value([
    scene.background,
    scene.backgroundBlurriness,
    scene.backgroundIntensity,
    scene.backgroundRotation,
    scene.environment,
    scene.environmentIntensity,
    scene.environmentRotation,
  ]);
  const fog = scene.fog as any;
  value(fog ? [fog.color, fog.near, fog.far, fog.density] : null);
  if (scene.overrideMaterial) material(scene.overrideMaterial, scene);
  walk(scene);

  for (const part of await Promise.all(later)) h.str(part);
  return h.hex();
}
