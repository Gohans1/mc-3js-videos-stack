import { canvas, config, done, log, still } from "live-studio/lab";
import * as THREE from "three";

import { buildScene, DURATION } from "../src/scene";

interface LabConfig {
  W: number;
  H: number;
  draft?: boolean;
  lab?: Record<string, string>;
}

interface TextureRecord {
  bytes: number;
  width: number;
  height: number;
  depth: number;
  kind: string;
  mipmaps: number;
  label: string;
  dupKey: string | null;
}

interface RenderTargetRecord {
  bytes: number;
  width: number;
  height: number;
  depth: number;
  samples: number;
  hasDepthTex: boolean;
  isShadow: boolean;
  texObjects: number;
  label: string;
}

interface MorphRecord {
  bytes: number;
  width: number;
  height: number;
  layers: number;
  verts: number;
  wrapped: boolean;
  visible: boolean;
  label: string;
}

interface GeometryRecord {
  bytes: number;
  tris: number;
  label: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function formatMB(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2);
}

function bytesPerChannel(type: THREE.TextureDataType): number {
  if (type === THREE.FloatType || type === THREE.IntType || type === THREE.UnsignedIntType) return 4;
  if (type === THREE.HalfFloatType || type === THREE.ShortType || type === THREE.UnsignedShortType) {
    return 2;
  }
  return 1;
}

function bytesPerPixel(format: THREE.PixelFormat | THREE.AnyPixelFormat, type: THREE.TextureDataType): number {
  if (format === THREE.DepthFormat) {
    return type === THREE.UnsignedShortType ? 2 : 4;
  }
  if (format === THREE.DepthStencilFormat) {
    return type === THREE.UnsignedInt248Type ? 4 : 8;
  }
  if (
    type === THREE.UnsignedInt248Type ||
    type === THREE.UnsignedInt5999Type ||
    type === THREE.UnsignedInt101111Type
  ) {
    return 4;
  }
  if (type === THREE.UnsignedShort4444Type || type === THREE.UnsignedShort5551Type) {
    return 2;
  }
  const bpc = bytesPerChannel(type);
  if (
    format === THREE.RedFormat ||
    format === THREE.RedIntegerFormat ||
    format === (THREE as unknown as { AlphaFormat?: number }).AlphaFormat
  ) {
    return bpc;
  }
  if (format === THREE.RGFormat || format === THREE.RGIntegerFormat) {
    return 2 * bpc;
  }
  if (format === THREE.RGBFormat) {
    return 3 * bpc;
  }
  return 4 * bpc;
}

function textureKindLabel(tex: THREE.Texture, compressed: boolean): string {
  if (compressed) return "compressed";
  if (tex.format === THREE.DepthFormat || tex.format === THREE.DepthStencilFormat) return "depth";
  if (tex.type === THREE.FloatType) return "rgba32f";
  if (tex.type === THREE.HalfFloatType) return "rgba16f";
  if (tex.format === THREE.RedFormat) return "r8";
  if (tex.format === THREE.RGFormat) return "rg8";
  return "rgba8";
}

function textureDupKey(tex: THREE.Texture): string | null {
  const userUrl = typeof tex.userData?.url === "string" ? tex.userData.url.trim() : "";
  if (userUrl) return `url:${userUrl}`;
  const data: unknown = tex.source?.data;
  if (data && typeof data === "object") {
    const imgLike = data as { currentSrc?: unknown; src?: unknown };
    const src =
      typeof imgLike.currentSrc === "string" && imgLike.currentSrc
        ? imgLike.currentSrc
        : typeof imgLike.src === "string" && imgLike.src
          ? imgLike.src
          : "";
    if (src) {
      return src.startsWith("data:") ? `data:${src.slice(0, 64)}#${src.length}` : `url:${src}`;
    }
    if (typeof HTMLCanvasElement !== "undefined" && data instanceof HTMLCanvasElement && tex.name) {
      return `canvas:${data.width}x${data.height}:${tex.name}`;
    }
  }
  return null;
}

function estimateTextureBytes(tex: THREE.Texture): {
  bytes: number;
  width: number;
  height: number;
  depth: number;
  kind: string;
  mipmaps: number;
} {
  const compressed = "isCompressedTexture" in tex && tex.isCompressedTexture === true;
  if (compressed && Array.isArray(tex.mipmaps) && tex.mipmaps.length > 0) {
    let total = 0;
    for (const mip of tex.mipmaps) {
      if (mip && "data" in mip && mip.data instanceof Uint8Array) {
        total += mip.data.byteLength;
      }
    }
    const first = tex.mipmaps[0] as { width?: number; height?: number } | undefined;
    const w = first?.width ?? 0;
    const h = first?.height ?? 0;
    const fallback = w * h * (tex.mipmaps.length > 1 ? 1.33 : 1);
    return {
      bytes: total > 0 ? total : Math.round(fallback),
      width: w,
      height: h,
      depth: 1,
      kind: "compressed",
      mipmaps: tex.mipmaps.length,
    };
  }

  const rawImage: unknown = tex.image;
  const imageList = Array.isArray(rawImage) ? (rawImage as unknown[]) : null;
  const faceObj = (imageList ? imageList[0] : rawImage) as
    | {
        width?: number;
        height?: number;
        depth?: number;
        image?: { width?: number; height?: number; depth?: number };
      }
    | undefined;
  const faceDims = faceObj?.image ?? faceObj;
  const mip0 = Array.isArray(tex.mipmaps)
    ? (tex.mipmaps[0] as { width?: number; height?: number; depth?: number } | undefined)
    : undefined;
  const w = faceDims?.width ?? mip0?.width ?? 0;
  const h = faceDims?.height ?? mip0?.height ?? 0;
  const d = Math.max(1, faceDims?.depth ?? mip0?.depth ?? 1);
  const faces = imageList
    ? Math.max(1, imageList.length)
    : "isCubeTexture" in tex && tex.isCubeTexture === true
      ? 6
      : 1;
  const isDepth = tex.format === THREE.DepthFormat || tex.format === THREE.DepthStencilFormat;
  const isLayered =
    ("isData3DTexture" in tex && tex.isData3DTexture === true) ||
    ("isDataArrayTexture" in tex && tex.isDataArrayTexture === true);
  const hasMipmaps =
    (!isDepth && !isLayered && tex.generateMipmaps) ||
    (Array.isArray(tex.mipmaps) && tex.mipmaps.length > 1);
  const mipFactor = hasMipmaps ? 1.33 : 1;
  const bpp = bytesPerPixel(tex.format, tex.type);
  const bytes = Math.round(w * h * d * faces * bpp * mipFactor);
  return {
    bytes,
    width: w,
    height: h,
    depth: d,
    kind: textureKindLabel(tex, false),
    mipmaps: Array.isArray(tex.mipmaps) ? tex.mipmaps.length : 0,
  };
}

function estimateRenderTarget(
  rt: THREE.WebGLRenderTarget,
  label: string,
  isShadow: boolean,
): RenderTargetRecord {
  const w = Math.max(0, rt.width);
  const h = Math.max(0, rt.height);
  const d = Math.max(1, (rt as { depth?: number }).depth ?? 1);
  const isCube = "isWebGLCubeRenderTarget" in rt && rt.isWebGLCubeRenderTarget === true;
  const faces = isCube ? 6 : 1;
  const samples = Math.max(0, rt.samples ?? 0);
  const attachments =
    Array.isArray(rt.textures) && rt.textures.length > 0 ? rt.textures : [rt.texture];

  let colorBytes = 0;
  let msaaColorBytes = 0;
  for (const tex of attachments) {
    const bpp = bytesPerPixel(tex.format, tex.type);
    const hasMips =
      (tex.generateMipmaps && d === 1) || (Array.isArray(tex.mipmaps) && tex.mipmaps.length > 1);
    const mipFactor = hasMips ? 1.33 : 1;
    colorBytes += Math.round(w * h * d * faces * bpp * mipFactor);
    if (samples > 0) {
      msaaColorBytes += w * h * d * samples * bpp;
    }
  }

  let depthBytes = 0;
  const hasDepthTex = Boolean(rt.depthTexture);
  if (rt.depthTexture) {
    const depthBpp = bytesPerPixel(rt.depthTexture.format, rt.depthTexture.type);
    depthBytes += w * h * faces * depthBpp;
  }
  if (rt.depthBuffer) {
    if (samples > 0) {
      depthBytes += w * h * samples * 4;
    } else if (!hasDepthTex) {
      depthBytes += w * h * faces * 4;
    }
  }

  const isActive = w > 1 || h > 1;
  const texObjects = isActive ? attachments.length + (hasDepthTex && !isCube ? 1 : 0) : 0;

  return {
    bytes: colorBytes + msaaColorBytes + depthBytes,
    width: w,
    height: h,
    depth: d,
    samples,
    hasDepthTex,
    isShadow,
    texObjects,
    label,
  };
}

function isObjectTreeVisible(obj: THREE.Object3D): boolean {
  let cur: THREE.Object3D | null = obj;
  while (cur) {
    if (!cur.visible) return false;
    cur = cur.parent;
  }
  return true;
}

function objectPath(obj: THREE.Object3D): string {
  const parts: string[] = [];
  let cur: THREE.Object3D | null = obj;
  while (cur && cur.parent) {
    parts.push(cur.name || cur.type);
    cur = cur.parent;
  }
  return parts.reverse().join(" / ") || obj.type;
}

function isTextureObject(value: unknown): value is THREE.Texture {
  return value instanceof THREE.Texture;
}

function isRenderTargetObject(value: unknown): value is THREE.WebGLRenderTarget {
  return value instanceof THREE.WebGLRenderTarget;
}

function collectPostResources(
  root: unknown,
  rootLabel: string,
  onRT: (rt: THREE.WebGLRenderTarget, label: string) => void,
  onTex: (tex: THREE.Texture, label: string) => void,
): void {
  const visited = new WeakSet<object>();

  const walk = (val: unknown, label: string, depth: number): void => {
    if (!val || typeof val !== "object" || depth > 6) return;
    if (isRenderTargetObject(val)) {
      onRT(val, label);
      return;
    }
    if (isTextureObject(val)) {
      onTex(val, label);
      return;
    }
    if (
      val instanceof THREE.Scene ||
      val instanceof THREE.Object3D ||
      val instanceof THREE.Camera ||
      val instanceof THREE.WebGLRenderer ||
      val instanceof THREE.BufferGeometry ||
      val instanceof THREE.Material ||
      ArrayBuffer.isView(val) ||
      val instanceof ArrayBuffer ||
      (typeof Node !== "undefined" && val instanceof Node)
    ) {
      return;
    }
    if (visited.has(val)) return;
    visited.add(val);

    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        walk(val[i], `${label}[${i}]`, depth + 1);
      }
      return;
    }
    if (val instanceof Map) {
      for (const [k, v] of val.entries()) {
        walk(v, `${label}.${String(k)}`, depth + 1);
      }
      return;
    }
    for (const [key, prop] of Object.entries(val)) {
      if (key === "renderer" || key === "scene" || key === "camera" || key === "lightScene") {
        continue;
      }
      if (prop && typeof prop === "object") {
        walk(prop, `${label}.${key}`, depth + 1);
      }
    }
  };

  walk(root, rootLabel, 0);
}

const cfg = (await config()) as LabConfig;
const lab = cfg.lab ?? {};
const element = canvas();
if (!(element instanceof HTMLCanvasElement)) throw new Error("The lab has no render canvas");

const targetT = clamp(Number.isFinite(Number(lab.t)) ? Number(lab.t) : 0, 0, Math.max(0, DURATION));
const topTextures = Math.max(1, Math.round(Number(lab.top) || 30));
const topGeometries = Math.max(1, Math.round(Number(lab.geotop) || 15));
const budgetMb = Math.max(64, Number(lab.budgetmb) || 2048);
const draft = lab.draft !== undefined ? lab.draft === "1" || lab.draft === "true" : Boolean(cfg.draft);

element.width = cfg.W;
element.height = cfg.H;

const draw = await buildScene(element, cfg.W, cfg.H, draft, log);

try {
  await draw.renderFrame(targetT);
  const { renderer, scene } = draw.tools;
  renderer.getContext().finish();

  const maxTexSize = renderer.capabilities.maxTextureSize || 16384;

  const sceneTextures = new Map<THREE.Texture["source"], TextureRecord>();
  const postTextures = new Map<THREE.Texture["source"], TextureRecord>();
  const boneTextures = new Map<THREE.Texture["source"], TextureRecord>();
  const renderTargets = new Map<THREE.WebGLRenderTarget, RenderTargetRecord>();
  const rtTextureSources = new Set<THREE.Texture["source"]>();
  const geometries = new Map<string, GeometryRecord>();
  const morphs = new Map<string, MorphRecord>();

  const seenInterleaved = new Set<THREE.InterleavedBuffer>();
  const seenAttrArrays = new Set<ArrayBufferView>();
  const seenSkeletons = new Set<THREE.Skeleton>();

  const recordRenderTarget = (rt: THREE.WebGLRenderTarget, label: string, isShadow: boolean) => {
    if (renderTargets.has(rt)) return;
    renderTargets.set(rt, estimateRenderTarget(rt, label, isShadow));
    const attachments =
      Array.isArray(rt.textures) && rt.textures.length > 0 ? rt.textures : [rt.texture];
    for (const t of attachments) {
      if (t?.source) rtTextureSources.add(t.source);
    }
    if (rt.depthTexture?.source) rtTextureSources.add(rt.depthTexture.source);
  };

  const recordTextureTo = (
    target: Map<THREE.Texture["source"], TextureRecord>,
    tex: THREE.Texture,
    label: string,
  ) => {
    if (!tex.source || target.has(tex.source) || rtTextureSources.has(tex.source)) return;
    const est = estimateTextureBytes(tex);
    target.set(tex.source, {
      ...est,
      label: `${label}${tex.name ? ` (${tex.name})` : ""}`,
      dupKey: textureDupKey(tex),
    });
  };

  const toolsAny = draw.tools as Record<string, unknown>;
  if (toolsAny.post) {
    collectPostResources(
      toolsAny.post,
      "post",
      (rt, label) => recordRenderTarget(rt, label, false),
      (tex, label) => recordTextureTo(postTextures, tex, label),
    );
  }
  if (toolsAny.composer) {
    collectPostResources(
      toolsAny.composer,
      "composer",
      (rt, label) => recordRenderTarget(rt, label, false),
      (tex, label) => recordTextureTo(postTextures, tex, label),
    );
  }

  scene.traverse((obj) => {
    const path = objectPath(obj);
    const shadow = "shadow" in obj ? (obj.shadow as THREE.LightShadow | null | undefined) : undefined;
    if (obj instanceof THREE.Light && isRenderTargetObject(shadow?.map)) {
      recordRenderTarget(shadow.map, `shadow:${path}`, true);
    }
    if ("isLightProbeGrid" in obj && (obj as { isLightProbeGrid?: boolean }).isLightProbeGrid) {
      const grid = obj as THREE.Object3D & {
        _renderTarget?: THREE.WebGLRenderTarget | null;
        _bounceTarget?: THREE.WebGLRenderTarget | null;
        texture?: THREE.Texture | null;
      };
      if (grid._renderTarget) recordRenderTarget(grid._renderTarget, `probeGrid:${path}`, false);
      if (grid._bounceTarget) {
        recordRenderTarget(grid._bounceTarget, `probeGrid.bounce:${path}`, false);
      }
      if (grid.texture) {
        recordTextureTo(sceneTextures, grid.texture, `probeGrid.texture:${path}`);
      }
    }
  });

  if (isTextureObject(scene.environment)) {
    recordTextureTo(sceneTextures, scene.environment, "scene.environment");
  }
  if (isTextureObject(scene.background)) {
    recordTextureTo(sceneTextures, scene.background, "scene.background");
  }

  let meshCount = 0;
  let totalTris = 0;
  let totalInstanceBytes = 0;
  let instancedMeshCount = 0;

  scene.traverse((obj) => {
    const path = objectPath(obj);
    const objVisible = isObjectTreeVisible(obj);

    if (obj instanceof THREE.SkinnedMesh && obj.skeleton && !seenSkeletons.has(obj.skeleton)) {
      seenSkeletons.add(obj.skeleton);
      if (obj.skeleton.boneTexture) {
        recordTextureTo(boneTextures, obj.skeleton.boneTexture, `skeleton.boneTexture:${path}`);
      }
    }

    if (obj instanceof THREE.InstancedMesh) {
      instancedMeshCount += 1;
      const matBytes = obj.instanceMatrix?.array.byteLength ?? 0;
      const colBytes = obj.instanceColor?.array.byteLength ?? 0;
      const instBytes = matBytes + colBytes;
      totalInstanceBytes += instBytes;
      if (instBytes > 0) {
        geometries.set(`instanced:${obj.uuid}`, {
          bytes: instBytes,
          tris: 0,
          label: `${path} [instanceMatrix/Color ×${obj.count}]`,
        });
      }
      if (obj.morphTexture) {
        recordTextureTo(sceneTextures, obj.morphTexture, `${path}.morphTexture`);
      }
    }

    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points || obj instanceof THREE.Line) {
      const geo = obj.geometry;
      if (geo instanceof THREE.BufferGeometry) {
        const pos = geo.getAttribute("position");
        const indexCount = geo.index ? geo.index.count : pos ? pos.count : 0;
        if (obj instanceof THREE.Mesh) {
          meshCount += 1;
          const instances = obj instanceof THREE.InstancedMesh ? obj.count : 1;
          totalTris += (indexCount / 3) * instances;
        }
        if (!geometries.has(geo.uuid)) {
          let bytes = 0;
          if (geo.index && !seenAttrArrays.has(geo.index.array)) {
            seenAttrArrays.add(geo.index.array);
            bytes += geo.index.array.byteLength;
          }
          for (const attr of Object.values(geo.attributes)) {
            if (attr instanceof THREE.InterleavedBufferAttribute) {
              if (!seenInterleaved.has(attr.data)) {
                seenInterleaved.add(attr.data);
                bytes += attr.data.array.byteLength;
              }
            } else if (attr instanceof THREE.BufferAttribute) {
              if (!seenAttrArrays.has(attr.array)) {
                seenAttrArrays.add(attr.array);
                bytes += attr.array.byteLength;
              }
            }
          }

          const posCount = pos?.count ?? 0;
          const hasPos = geo.morphAttributes.position !== undefined;
          const hasNorm = geo.morphAttributes.normal !== undefined;
          const hasCol = geo.morphAttributes.color !== undefined;
          const primaryMorph =
            geo.morphAttributes.position ?? geo.morphAttributes.normal ?? geo.morphAttributes.color;
          const layers = Array.isArray(primaryMorph) ? primaryMorph.length : 0;
          if (layers > 0 && posCount > 0) {
            const vertexDataCount = hasCol ? 3 : hasNorm ? 2 : hasPos ? 1 : 0;
            let mw = posCount * vertexDataCount;
            let mh = 1;
            let wrapped = false;
            if (mw > maxTexSize) {
              mh = Math.ceil(mw / maxTexSize);
              mw = maxTexSize;
              wrapped = true;
            }
            const morphBytes = mw * mh * layers * 16;
            morphs.set(geo.uuid, {
              bytes: morphBytes,
              width: mw,
              height: mh,
              layers,
              verts: posCount,
              wrapped,
              visible: objVisible,
              label: path,
            });
          }

          const tris = Math.round(indexCount / 3);
          geometries.set(geo.uuid, { bytes, tris, label: path });
        } else {
          const prevMorph = morphs.get(geo.uuid);
          if (prevMorph && objVisible && !prevMorph.visible) {
            prevMorph.visible = true;
          }
        }
      }
    }

    if ("material" in obj && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!(mat instanceof THREE.Material)) continue;
        const matLabel = `${path} [${mat.name || mat.type}]`;
        for (const [slot, val] of Object.entries(mat)) {
          if (isTextureObject(val)) recordTextureTo(sceneTextures, val, `${matLabel}.${slot}`);
        }
        if (mat instanceof THREE.ShaderMaterial && mat.uniforms) {
          for (const [uName, uniform] of Object.entries(mat.uniforms)) {
            const val = uniform?.value;
            if (isTextureObject(val)) {
              recordTextureTo(sceneTextures, val, `${matLabel}.uniform.${uName}`);
            } else if (Array.isArray(val)) {
              for (let i = 0; i < val.length; i++) {
                if (isTextureObject(val[i])) {
                  recordTextureTo(sceneTextures, val[i], `${matLabel}.uniform.${uName}[${i}]`);
                }
              }
            }
          }
        }
      }
    }
  });

  const sortedTextures = [...sceneTextures.values()].sort((a, b) => b.bytes - a.bytes);
  const sortedGeometries = [...geometries.values()].sort((a, b) => b.bytes - a.bytes);
  const sortedMorphs = [...morphs.values()].sort((a, b) => b.bytes - a.bytes);
  const allRTs = [...renderTargets.values()];
  const shadowRTs = allRTs.filter((r) => r.isShadow).sort((a, b) => b.bytes - a.bytes);
  const postRTs = allRTs.filter((r) => !r.isShadow).sort((a, b) => b.bytes - a.bytes);

  const totalTexBytes = sortedTextures.reduce((s, r) => s + r.bytes, 0);
  const totalPostTexBytes = [...postTextures.values()].reduce((s, r) => s + r.bytes, 0);
  const totalBoneTexBytes = [...boneTextures.values()].reduce((s, r) => s + r.bytes, 0);
  const totalPostRtBytes = postRTs.reduce((s, r) => s + r.bytes, 0);
  const totalShadowBytes = shadowRTs.reduce((s, r) => s + r.bytes, 0);
  const totalMorphBytes = sortedMorphs.reduce((s, r) => s + r.bytes, 0);
  const totalGeoBytes = sortedGeometries.reduce((s, r) => s + r.bytes, 0);

  const totalBytes =
    totalTexBytes +
    totalPostTexBytes +
    totalBoneTexBytes +
    totalPostRtBytes +
    totalShadowBytes +
    totalMorphBytes +
    totalGeoBytes;
  const totalMb = totalBytes / (1024 * 1024);

  const byDupKey = new Map<string, TextureRecord[]>();
  for (const rec of sceneTextures.values()) {
    if (!rec.dupKey) continue;
    const list = byDupKey.get(rec.dupKey);
    if (list) list.push(rec);
    else byDupKey.set(rec.dupKey, [rec]);
  }
  const dupGroups = [...byDupKey.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => b.bytes - a.bytes);
      const wasted = sorted.slice(1).reduce((s, r) => s + r.bytes, 0);
      return { key, list: sorted, wasted };
    })
    .sort((a, b) => b.wasted - a.wasted);
  const totalDupWasted = dupGroups.reduce((s, g) => s + g.wasted, 0);

  const mem = renderer.info.memory;
  const renderInfo = renderer.info.render;
  const programCount = renderer.info.programs?.length ?? 0;

  const rtTexCount = allRTs.reduce((s, r) => s + r.texObjects, 0);
  const drawnMorphTexCount = sortedMorphs.filter((m) => m.visible).length;
  const accountedTexCount =
    sceneTextures.size + postTextures.size + boneTextures.size + rtTexCount + drawnMorphTexCount;
  const texDelta = mem.textures - accountedTexCount;

  await log(
    `[vram] mode=${draft ? "draft" : "final"} ${cfg.W}x${cfg.H} · t=${targetT.toFixed(2)}s · meshes=${meshCount} (instanced=${instancedMeshCount}) · tris=${Math.round(totalTris).toLocaleString()} · calls=${renderInfo.calls} · programs=${programCount}`,
  );
  await log(
    `[vram] renderer.info.memory: textures=${mem.textures} (accounted=${accountedTexCount}: scene=${sceneTextures.size} + rt=${rtTexCount} + morph=${drawnMorphTexCount} + bones=${boneTextures.size} + post=${postTextures.size}, delta=${texDelta >= 0 ? `+${texDelta}` : texDelta}) · geometries=${mem.geometries}`,
  );
  await log(
    `[vram] estimated GPU footprint: ${formatMB(totalBytes)} MB = textures ${formatMB(totalTexBytes)} MB (${sceneTextures.size} src) + post/RTs ${formatMB(totalPostRtBytes + totalPostTexBytes)} MB (${postRTs.length} RTs) + shadows ${formatMB(totalShadowBytes)} MB (${shadowRTs.length}) + morphs ${formatMB(totalMorphBytes)} MB (${sortedMorphs.length} geos) + geo/inst/bones ${formatMB(totalGeoBytes + totalBoneTexBytes)} MB (${sortedGeometries.length} bufs, inst=${formatMB(totalInstanceBytes)} MB, bones=${boneTextures.size})`,
  );

  if (totalMb > budgetMb) {
    await log(
      `WARN [vram] estimated GPU footprint ${totalMb.toFixed(1)} MB exceeds budget ${budgetMb} MB`,
    );
  }
  if (texDelta > 2) {
    await log(
      `WARN [vram] +${texDelta} untracked GPU textures in renderer.info.memory (likely leaked RenderTargets, un-disposed clones, or off-scene bakes)`,
    );
  }
  if (dupGroups.length > 0) {
    await log(
      `WARN [vram] duplicate TextureSources: ${dupGroups.length} key(s) wasting ${formatMB(totalDupWasted)} MB:`,
    );
    for (const g of dupGroups.slice(0, 10)) {
      await log(
        `  ${formatMB(g.wasted).padStart(7)} MB wasted · ${g.list.length}x · ${g.key} (${g.list[0]?.label ?? ""})`,
      );
    }
  }
  const wrappedMorphs = sortedMorphs.filter((m) => m.wrapped);
  if (wrappedMorphs.length > 0) {
    await log(
      `WARN [vram] ${wrappedMorphs.length} morph geometry(s) exceed maxTextureSize=${maxTexSize} (2x+ row-wrap padding):`,
    );
    for (const m of wrappedMorphs.slice(0, 5)) {
      await log(
        `  ${formatMB(m.bytes).padStart(7)} MB · ${m.width}x${m.height}x${m.layers} (${m.verts} verts) · ${m.label}`,
      );
    }
  }

  const activeRTs = [...shadowRTs, ...postRTs]
    .filter((r) => r.width > 1 || r.height > 1)
    .sort((a, b) => b.bytes - a.bytes);
  const dormantRtCount = allRTs.length - activeRTs.length;
  if (activeRTs.length > 0) {
    await log(
      `[vram] top ${Math.min(topTextures, activeRTs.length)} renderTargets/shadows (dormant 1x1=${dormantRtCount}):`,
    );
    for (const rt of activeRTs.slice(0, topTextures)) {
      const dims = rt.depth > 1 ? `${rt.width}x${rt.height}x${rt.depth}` : `${rt.width}x${rt.height}`;
      const flags = [
        rt.samples > 0 ? `${rt.samples}xMSAA` : null,
        rt.hasDepthTex ? "depthTex" : null,
      ]
        .filter(Boolean)
        .join(",");
      await log(
        `  ${formatMB(rt.bytes).padStart(7)} MB · ${dims.padEnd(13)} · ${(flags || "1x").padEnd(15)} · ${rt.label}`,
      );
    }
  }

  await log(`[vram] top ${Math.min(topTextures, sortedTextures.length)} scene textures:`);
  for (const item of sortedTextures.slice(0, topTextures)) {
    const dims = item.depth > 1 ? `${item.width}x${item.height}x${item.depth}` : `${item.width}x${item.height}`;
    await log(
      `  ${formatMB(item.bytes).padStart(7)} MB · ${dims.padEnd(13)} · ${item.kind.padEnd(10)} · ${item.label}`,
    );
  }

  if (sortedMorphs.length > 0) {
    await log(`[vram] top ${Math.min(topGeometries, sortedMorphs.length)} morph DataArrayTextures:`);
    for (const item of sortedMorphs.slice(0, topGeometries)) {
      const tag = item.wrapped ? "WRAPPED" : item.visible ? "drawn" : "hidden";
      await log(
        `  ${formatMB(item.bytes).padStart(7)} MB · ${`${item.width}x${item.height}x${item.layers}`.padEnd(15)} · ${tag.padEnd(7)} · ${item.label}`,
      );
    }
  }

  await log(`[vram] top ${Math.min(topGeometries, sortedGeometries.length)} geometries/buffers:`);
  for (const item of sortedGeometries.slice(0, topGeometries)) {
    await log(
      `  ${formatMB(item.bytes).padStart(7)} MB · ${String(item.tris).padStart(8)} tris · ${item.label}`,
    );
  }

  await still("vram-frame.jpg", element);
  await done();
} finally {
  draw.dispose?.();
}
