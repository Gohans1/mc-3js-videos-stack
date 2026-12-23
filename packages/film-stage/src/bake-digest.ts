import * as THREE from "three";

import { copyOntoShadowMaterial, uniformsThreeCopiesFromMaterial } from "./three-draw-writes";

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

export function readAtlas(renderer: THREE.WebGLRenderer, texture: THREE.Texture): Float32Array {
  const { width, height, depth } = texture.image as { width: number; height: number; depth: number };
  const copy = new THREE.WebGL3DRenderTarget(width, height, depth, {
    type: texture.type,
    depthBuffer: false,
  });
  const previous = renderer.getRenderTarget();
  const atlas = new Float32Array(width * height * depth * 4);
  const layer = width * height * 4;
  try {
    renderer.initRenderTarget(copy);
    const whole = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(width, height, depth));
    renderer.copyTextureToTexture(texture, copy.texture, whole);
    for (let z = 0; z < depth; z++) {
      renderer.setRenderTarget(copy, z);
      const into = atlas.subarray(z * layer, (z + 1) * layer);
      renderer.readRenderTargetPixels(copy, 0, 0, width, height, into);
    }
  } finally {
    renderer.setRenderTarget(previous);
    copy.dispose();
  }
  return atlas;
}

function hashTargetTexture(h: Hash, renderer: THREE.WebGLRenderer, texture: any) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const bytes = texture.type === THREE.UnsignedByteType;
  const floats = texture.type === THREE.HalfFloatType || texture.type === THREE.FloatType;
  if ((!bytes && !floats) || texture.format !== THREE.RGBAFormat)
    unreadable("a render target whose pixels cannot be read back");
  if (texture.isData3DTexture && texture.type === THREE.FloatType) {
    h.bytes(readAtlas(renderer, texture));
    return;
  }
  if (texture.isData3DTexture || texture.isArrayTexture) unreadable("a layered render target");
  const handle =
    (renderer.properties.get(texture) as any).__webglTexture ??
    unreadable("a render target that was never drawn");
  const { width, height } = texture.isCubeTexture ? texture.image[0] : texture.image;
  const frame = gl.createFramebuffer();
  const previous = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  try {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, frame);
    for (let level = 0; level < Math.max(1, texture.mipmaps.length); level++)
      for (let face = 0; face < (texture.isCubeTexture ? 6 : 1); face++) {
        const kind = texture.isCubeTexture ? gl.TEXTURE_CUBE_MAP_POSITIVE_X + face : gl.TEXTURE_2D;
        gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, kind, handle, level);
        if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
          unreadable("a render target whose pixels cannot be read back");
        const w = Math.max(1, width >> level);
        const hh = Math.max(1, height >> level);
        const pixels = bytes ? new Uint8Array(w * hh * 4) : new Float32Array(w * hh * 4);
        gl.readPixels(0, 0, w, hh, gl.RGBA, bytes ? gl.UNSIGNED_BYTE : gl.FLOAT, pixels);
        h.bytes(pixels);
      }
  } finally {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
    gl.deleteFramebuffer(frame);
  }
}

let pixelReader: WebGL2RenderingContext | null = null;

function sourcePixels(image: any): Uint8Array {
  pixelReader ??= new OffscreenCanvas(1, 1).getContext("webgl2");
  const gl = pixelReader ?? unreadable("image pixels: no second WebGL context");
  const width: number = image.naturalWidth ?? image.width;
  const height: number = image.naturalHeight ?? image.height;
  const texture = gl.createTexture();
  const frame = gl.createFramebuffer();
  try {
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    const pixels = new Uint8Array(width * height * 4);
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    if (gl.getError() !== gl.NO_ERROR) unreadable(`the pixels of a ${width}x${height} image`);
    return pixels;
  } finally {
    gl.deleteTexture(texture);
    gl.deleteFramebuffer(frame);
  }
}

interface Kept {
  stamp: string;
  from: unknown;
  value: string;
}
const keptDigests = new WeakMap<object, Kept>();

const remember = (owner: object, stamp: string, from: unknown, fill: (h: Hash) => void): string => {
  const known = keptDigests.get(owner);
  if (known && known.stamp === stamp && known.from === from) return known.value;
  const h = createHash128();
  fill(h);
  const value = h.hex();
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
const HOOK_FUNCTIONS = new Set([
  "onBeforeCompile",
  "customProgramCacheKey",
  "onBeforeRender",
  "clone",
]);
const UNDRAWN_MATERIAL_KEYS = new Set(["uuid", "name", "userData", "version", "_listeners"]);
const sceneUniforms = () =>
  new Set([...Object.keys(THREE.UniformsLib.lights), ...Object.keys(THREE.UniformsLib.fog)]);
const RENDERER_UNIFORMS = [
  "sunLights",
  "sunLightShadows",
  "sunShadowMatrix",
  "sunShadowCascade",
  "probesSH",
  "probesMin",
  "probesMax",
  "probesResolution",
  "transmissionSamplerMap",
  "transmissionSamplerSize",
  "envMap",
  "envMapRotation",
  "flipEnvMap",
  "dfgLUT",
  "clippingPlanes",
  "toneMappingExposure",
];

const sourceDigests = new WeakMap<object, string>();

const describe = (o: any) => `${o.type}${o.name ? ` "${o.name}"` : ""}`;

export function bakeDigest(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  skip: THREE.Object3D,
  options: unknown,
): string {
  const h = createHash128();
  const materials = new Map<any, string>();
  const hooked = new Map<any, THREE.Object3D>();
  const byRenderer = new Set([...sceneUniforms(), ...RENDERER_UNIFORMS]);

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
      hashTargetTexture(h, renderer, t);
      return;
    }
    const stamp = `${t.source.version}:${t.version}`;
    h.str(
      remember(t, stamp, t.image, (own) => {
        const faces = t.isCubeTexture ? t.image : t.isCompressedTexture ? [] : [t.image];
        for (const image of [...faces, ...(t.mipmaps ?? [])].flat()) {
          if (image?.isTexture) unreadable("a cube made of textures");
          const size = [image?.width ?? 0, image?.height ?? 0, image?.depth ?? 0];
          for (const n of size) own.num(n);
          if (image?.data && ArrayBuffer.isView(image.data)) own.bytes(image.data);
          else if (size[0] && size[1]) own.bytes(sourcePixels(image));
        }
      }),
    );
  };

  const value = (v: any, where = "a value", depth = 0): void => {
    if (v === null || v === undefined) return h.str("-");
    if (typeof v === "boolean" || typeof v === "number") {
      h.str(typeof v);
      return h.num(Number(v));
    }
    if (typeof v === "string") return h.str(v);
    if (typeof v !== "object") unreadable(`${where} is a ${typeof v}`);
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
    if (
      m.onBeforeCompile !== base.onBeforeCompile ||
      m.customProgramCacheKey !== base.customProgramCacheKey
    ) {
      hooked.set(m, object);
      h.str(m.customProgramCacheKey());
    }
    h.str(m.type);
    const skipUniforms = new Set([
      ...(m.lights ? Object.keys(THREE.UniformsLib.lights) : []),
      ...(m.fog ? Object.keys(THREE.UniformsLib.fog) : []),
    ]);
    for (const key of Object.keys(m).sort()) {
      if (UNDRAWN_MATERIAL_KEYS.has(key)) continue;
      if (typeof m[key] === "function") {
        if (!HOOK_FUNCTIONS.has(key)) unreadable(`${key}() of ${describe(m)}`);
        continue;
      }
      h.str(key);
      if (key === "uniforms") uniforms(m[key], skipUniforms, describe(m));
      else value(m[key], `${key} of ${describe(m)}`);
    }
  };

  const uniforms = (table: Record<string, any>, skipped: Set<string>, owner: string) => {
    for (const name of Object.keys(table).sort()) {
      if (skipped.has(name)) continue;
      h.str(name);
      value(table[name]?.value, `uniform ${name} of ${owner}`);
    }
  };

  const attribute = (a: any) => {
    if (!a) return h.str("-");
    if (a.isGLBufferAttribute) unreadable("a GL buffer attribute");
    const data = a.isInterleavedBufferAttribute ? a.data : a;
    value([a.itemSize, a.offset, data.stride, a.normalized, a.gpuType, data.meshPerAttribute]);
    h.str(remember(data, String(data.version), data.array, (own) => own.bytes(data.array)));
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
    for (const own of [o.customDepthMaterial, o.customDistanceMaterial]) {
      if (own && drawn.length && o.castShadow)
        copyOntoShadowMaterial(own, drawn.at(-1), renderer.shadowMap.type);
      if (own) material(own, o);
      else h.str("-");
    }
  };

  const light = (l: any) => {
    const kind = LIGHT_KINDS.find((flag) => l[flag]) ?? unreadable(`a light of type ${l.type}`);
    value([
      kind,
      l.matrixWorld,
      l.layers.mask,
      l.color,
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
      if (o.texture) h.bytes(readAtlas(renderer, o.texture));
    } else if (o.isLight) light(o);
    else if (o.isMesh || o.isPoints || o.isLine || o.isSprite) renderable(o);
    for (const child of o.children) walk(child, levels?.has(child));
  };

  if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld(true);
  if (renderer.shadowMap.type === THREE.PCFSoftShadowMap)
    renderer.shadowMap.type = THREE.PCFShadowMap;
  const gl = renderer.getContext();
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const capabilities = renderer.capabilities as any;
  value([
    options,
    info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "",
    THREE.REVISION,
    THREE.ColorManagement.enabled,
    THREE.ColorManagement.workingColorSpace,
    renderer.shadowMap.enabled,
    renderer.shadowMap.type,
    renderer.toneMapping,
    renderer.toneMappingExposure,
    renderer.outputColorSpace,
    renderer.localClippingEnabled,
    renderer.clippingPlanes,
    renderer.sortObjects,
    renderer.transmissionResolutionScale,
    capabilities.precision,
    capabilities.logarithmicDepthBuffer,
    capabilities.reversedDepthBuffer,
    renderer.getClearColor(new THREE.Color()),
    renderer.getClearAlpha(),
  ]);
  value(THREE.ShaderChunk as unknown as Record<string, string>);
  for (const [name, shader] of Object.entries(THREE.ShaderLib))
    value([name, shader.vertexShader, shader.fragmentShader]);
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

  if (hooked.size) {
    const eye = new THREE.PerspectiveCamera();
    const target = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
    const previous = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(target);
      for (const [m, object] of hooked) {
        const mesh = object as THREE.Mesh;
        const drawn = [mesh.material].flat().includes(m)
          ? mesh
          : new THREE.Mesh(mesh.geometry, m);
        renderer.compile(drawn, eye, scene);
        const compiled = (renderer as any).properties.get(m);
        const program = compiled.currentProgram;
        let source = program && sourceDigests.get(program);
        if (!source) {
          const texts = [program?.vertexShader, program?.fragmentShader].map((shader) =>
            shader ? gl.getShaderSource(shader) : null,
          );
          if (texts.some((text) => !text))
            unreadable(`the shader of ${describe(m)}: it was drawn before this bake`);
          const own = createHash128();
          for (const text of texts) own.str(text!);
          source = own.hex();
          sourceDigests.set(program, source);
        }
        h.str(source);
        if (!m.isShaderMaterial) {
          const copied = uniformsThreeCopiesFromMaterial(m);
          uniforms(compiled.uniforms, new Set([...byRenderer, ...copied]), describe(m));
        }
      }
    } finally {
      renderer.setRenderTarget(previous);
      target.dispose();
    }
  }
  return h.hex();
}
