import type {
  AssetsInput,
  DisplayOption,
  LightingOption,
  LoadModelArgs,
  ModelReference,
  ParseBlockstateArgs,
  ParseItemDefinitionArgs,
  ResolvedModel,
} from "block-model-renderer";
import * as THREE from "three";

export {
  type ModelBounds,
  modelBounds,
  type ModelBoundsOptions,
  type ModelElementLike,
  type ModelElementRotationLike,
  type ModelJsonLike,
  type ModelJsonResolver,
  type ModelJsonResolverAsync,
  type ModelJsonResolverSync,
  type Vec3,
} from "./model-bounds.ts";

const BLOCK_SCALE = 1 / 16;

const MATERIAL_TEXTURE_SLOTS = [
  "map",
  "alphaMap",
  "aoMap",
  "bumpMap",
  "clearcoatMap",
  "clearcoatNormalMap",
  "clearcoatRoughnessMap",
  "displacementMap",
  "emissiveMap",
  "envMap",
  "iridescenceMap",
  "iridescenceThicknessMap",
  "lightMap",
  "metalnessMap",
  "normalMap",
  "roughnessMap",
  "sheenColorMap",
  "sheenRoughnessMap",
  "specularColorMap",
  "specularIntensityMap",
  "thicknessMap",
  "transmissionMap",
] as const;

function isUncachedTexture(val: unknown): val is THREE.Texture {
  if (!val || typeof val !== "object") return false;
  const tex = val as THREE.Texture & { isTexture?: boolean };
  if (!(val instanceof THREE.Texture) && tex.isTexture !== true) return false;
  return (
    !tex.isRenderTargetTexture &&
    tex.userData?.cached !== true &&
    tex.userData?.shared !== true &&
    tex.userData?.isPersistent !== true
  );
}

function collectMaterialTextures(mat: THREE.Material, textures: Set<THREE.Texture>): void {
  const rec = mat as unknown as Record<string, unknown>;
  for (const slot of MATERIAL_TEXTURE_SLOTS) {
    const val = rec[slot];
    if (isUncachedTexture(val)) textures.add(val);
  }
  const uniforms = (mat as THREE.ShaderMaterial).uniforms;
  if (uniforms && typeof uniforms === "object") {
    for (const uniform of Object.values(uniforms)) {
      const val = uniform?.value;
      if (Array.isArray(val)) {
        for (const item of val) {
          if (isUncachedTexture(item)) textures.add(item);
        }
      } else if (isUncachedTexture(val)) {
        textures.add(val);
      }
    }
  }
}

export function disposeModelGroups(roots: Iterable<THREE.Object3D>): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  for (const root of roots) {
    root.traverse((obj) => {
      const mesh = obj as THREE.Object3D & {
        geometry?: THREE.BufferGeometry;
        material?: THREE.Material | THREE.Material[] | null;
      };
      if (mesh.geometry) geometries.add(mesh.geometry);
      if (mesh.material) {
        for (const mat of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          if (!mat) continue;
          materials.add(mat);
          collectMaterialTextures(mat, textures);
        }
      }
    });
    root.removeFromParent();
  }
  for (const geo of geometries) geo.dispose?.();
  for (const mat of materials) mat.dispose?.();
  for (const tex of textures) tex.dispose?.();
}

export function disposeModelGroup(root: THREE.Object3D): void {
  disposeModelGroups([root]);
}

export interface ModelRendererApi {
  parseBlockstate: (
    assets: AssetsInput,
    id: string,
    args?: ParseBlockstateArgs,
  ) => Promise<ModelReference[]>;
  parseItemDefinition: (
    assets: AssetsInput,
    id: string,
    args?: ParseItemDefinitionArgs,
  ) => Promise<ModelReference[]>;
  resolveModelData: (assets: AssetsInput, model: ModelReference | string) => Promise<ResolvedModel>;
  loadModel: (
    scene: THREE.Object3D | null,
    assets: AssetsInput,
    model: ResolvedModel,
    args?: LoadModelArgs,
  ) => Promise<THREE.Group>;
  readTexture?: (
    path: string,
    assets: AssetsInput,
  ) => Promise<{
    image: unknown;
    frames?: unknown[];
    times?: number[];
    interpolate?: boolean;
  } | null>;
  readFile?: (path: string, assets: AssetsInput) => Promise<Uint8Array | undefined>;
}

export interface ModelLoadOptions {
  shadows?: boolean;
  lighting?: LightingOption;
  animate?: boolean;
  display?: DisplayOption;
  renderer?: ModelRendererApi;
}

export interface ItemModelOptions extends ModelLoadOptions {
  components?: ParseItemDefinitionArgs["data"];
}

let cachedBmr: Promise<ModelRendererApi> | null = null;
export const loadBmr = (): Promise<ModelRendererApi> =>
  (cachedBmr ??= (import("block-model-renderer") as unknown as Promise<ModelRendererApi>).catch(
    (err) => {
      cachedBmr = null;
      throw err;
    },
  ));

function applyShadows(root: THREE.Object3D, shadows: boolean): void {
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = shadows;
      obj.receiveShadow = shadows;
    }
  });
}

function normalizeBlockId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("blockModel requires a non-empty block id");
  const stripped = /^block:[^:]*:/.test(trimmed) ? trimmed.slice(6) : trimmed;
  const colon = stripped.indexOf(":");
  const ns = colon >= 0 ? stripped.slice(0, colon) : "minecraft";
  const path = colon >= 0 ? stripped.slice(colon + 1) : stripped;
  if (!ns || !path) {
    throw new Error(`blockModel requires a valid block id, got ${JSON.stringify(raw)}`);
  }
  return stripped;
}

function parseItemInput(raw: string): { ns: string; path: string; isExplicitPath: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("itemModel requires a non-empty item id");
  const stripped = /^item:[^:]*:/.test(trimmed) ? trimmed.slice(5) : trimmed;
  const colon = stripped.indexOf(":");
  const ns = colon >= 0 ? stripped.slice(0, colon) : "minecraft";
  const path = colon >= 0 ? stripped.slice(colon + 1) : stripped;
  if (!ns || !path)
    throw new Error(`itemModel requires a valid item id, got ${JSON.stringify(raw)}`);
  return { ns, path, isExplicitPath: path.includes("/") };
}

function isMissingSentinel(parts: ModelReference[]): boolean {
  if (parts.length !== 1) return false;
  const first = parts[0];
  const model = typeof first === "string" ? first : first?.model;
  return model === "block-model-renderer:missing" || model === "block-model-renderer:missing.json";
}

export async function blockModel(
  sources: AssetsInput,
  id: string,
  properties: Record<string, string | number | boolean> = {},
  opts: ModelLoadOptions = {},
): Promise<THREE.Group> {
  const blockId = normalizeBlockId(id);
  const bmr = opts.renderer ?? (await loadBmr());
  const parts = await bmr.parseBlockstate(sources, blockId, { data: properties });
  const holder = new THREE.Group();
  holder.name = blockId;
  const inner = new THREE.Group();
  inner.scale.setScalar(BLOCK_SCALE);
  holder.add(inner);

  const loadArgs: LoadModelArgs = {
    lighting: opts.lighting ?? "scene",
    animate: opts.animate ?? false,
    display: opts.display ?? {},
    block: { id: blockId, properties },
  };
  try {
    for (const part of parts) {
      const resolved = await bmr.resolveModelData(sources, part);
      const group = await bmr.loadModel(null, sources, resolved, loadArgs);
      inner.add(group);
    }
  } catch (err) {
    disposeModelGroup(inner);
    throw err;
  }
  applyShadows(inner, opts.shadows ?? true);
  return holder;
}

export async function itemModel(
  sources: AssetsInput,
  id: string,
  size = 0.42,
  opts: ItemModelOptions = {},
): Promise<THREE.Group> {
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error(`itemModel size must be a positive number, got ${size}`);
  }
  const { ns, path, isExplicitPath } = parseItemInput(id);
  const bmr = opts.renderer ?? (await loadBmr());
  const loadArgs: LoadModelArgs = {
    lighting: opts.lighting ?? "scene",
    animate: opts.animate ?? false,
    display: opts.display ?? {},
  };

  const holderName = `${ns}:${path}`;
  let parts: ModelReference[];
  if (isExplicitPath) {
    parts = [{ model: holderName, type: "item" }];
  } else {
    const parsed = await bmr.parseItemDefinition(sources, holderName, {
      display: loadArgs.display,
      ...(opts.components && { data: opts.components }),
    });
    parts = isMissingSentinel(parsed) ? [{ model: `${ns}:item/${path}`, type: "item" }] : parsed;
  }

  const holder = new THREE.Group();
  holder.name = holderName;
  const inner = new THREE.Group();
  inner.scale.setScalar(BLOCK_SCALE * size);
  try {
    for (const part of parts) {
      const resolved = await bmr.resolveModelData(sources, part);
      const loaded = await bmr.loadModel(null, sources, resolved, loadArgs);
      inner.add(loaded);
    }
  } catch (err) {
    disposeModelGroup(inner);
    throw err;
  }
  applyShadows(inner, opts.shadows ?? true);
  holder.add(inner);
  return holder;
}

export const texturePath = (name: string) => {
  const colon = name.indexOf(":");
  return `assets/${colon >= 0 ? name.slice(0, colon) : "minecraft"}/textures/${name.slice(colon + 1)}.png`;
};

export type BlockProperties = Record<string, string | number | boolean>;

export function blockStateKey(block: string, properties: BlockProperties = {}): string {
  const id = normalizeBlockId(block);
  return JSON.stringify([
    id.includes(":") ? id : `minecraft:${id}`,
    Object.entries(properties)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, value]) => [name, String(value)]),
  ]);
}

export async function texture(
  sources: AssetsInput,
  name: string,
  opts: { renderer?: ModelRendererApi } = {},
): Promise<THREE.Texture> {
  const path = texturePath(name);
  const bmr = opts.renderer ?? (await loadBmr());
  if (!bmr.readTexture)
    throw new Error("texture() needs block-model-renderer 2.20 or later (readTexture)");
  const data = await bmr.readTexture(path, sources);
  if (!data) throw new Error(`no texture ${path} in the asset sources`);
  return blockTexture(data.image);
}

export async function blockParticleTexture(
  sources: AssetsInput,
  block: string,
  properties: Record<string, string | number | boolean> = {},
  opts: { renderer?: ModelRendererApi } = {},
): Promise<string> {
  const bmr = opts.renderer ?? (await loadBmr());
  const refs = await bmr.parseBlockstate(sources, normalizeBlockId(block), { data: properties });
  if (!refs[0]) throw new Error(`no model for block "${block}"`);
  const model = await bmr.resolveModelData(sources, refs[0]);
  const named = (model.textures ?? {}) as Record<string, string>;
  let name: string | undefined = named.particle;
  for (let i = 0; i < 8 && name?.startsWith("#"); i++) name = named[name.slice(1)];
  if (!name || name.startsWith("#")) throw new Error(`block "${block}" has no particle texture`);
  return name;
}

export type AssetJson = Record<string, unknown>;

export async function assetJson(
  sources: AssetsInput,
  path: string,
  bmr: Pick<ModelRendererApi, "readFile">,
  optional?: true,
): Promise<AssetJson> {
  if (!bmr.readFile)
    throw new Error(`reading ${path} needs block-model-renderer 2.20 or later (readFile)`);
  const bytes = await bmr.readFile(path, sources);
  if (bytes) return JSON.parse(new TextDecoder().decode(bytes)) as AssetJson;
  if (optional) return {};
  throw new Error(`no ${path} in the asset sources (is the vanilla jar among them?)`);
}

export interface AnimatedTexture {
  frames: THREE.Texture[];
  times: number[];
  interpolate: boolean;
  frameAt: (t: number) => number;
  dispose: () => void;
}

export async function animatedTexture(
  sources: AssetsInput,
  name: string,
  opts: { renderer?: ModelRendererApi } = {},
): Promise<AnimatedTexture> {
  const path = texturePath(name);
  const bmr = opts.renderer ?? (await loadBmr());
  if (!bmr.readTexture)
    throw new Error("animatedTexture() needs block-model-renderer 2.20 or later (readTexture)");
  const data = await bmr.readTexture(path, sources);
  if (!data) throw new Error(`no texture ${path} in the asset sources`);
  const frames = (data.frames?.length ? data.frames : [data.image]).map(blockTexture);
  const times = frames.map((_, i) => Math.max(1, data.times?.[i] ?? 1));
  const ends: number[] = [];
  times.reduce((sum, n) => (ends.push(sum + n), sum + n), 0);
  const total = ends[ends.length - 1] ?? 1;
  return {
    frames,
    times,
    interpolate: data.interpolate === true,
    frameAt(t: number) {
      const tick = Math.floor((Number.isFinite(t) ? t : 0) * 20 + 1e-6);
      const at = ((tick % total) + total) % total;
      return ends.findIndex((end) => at < end);
    },
    dispose() {
      for (const f of frames) f.dispose();
    },
  };
}

export function blockTexture(image: unknown): THREE.Texture {
  const t = new THREE.Texture(image as THREE.Texture["image"]);
  Object.assign(t, {
    magFilter: THREE.NearestFilter,
    minFilter: THREE.NearestMipmapLinearFilter,
    colorSpace: THREE.SRGBColorSpace,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
    anisotropy: 8,
  });
  t.needsUpdate = true;
  return t;
}
