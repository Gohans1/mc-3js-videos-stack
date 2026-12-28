import {
  bool,
  cubeTexture,
  dFdx,
  dFdy,
  diffuseColor,
  float,
  Fn,
  materialAO,
  materialEmissive,
  materialLightMap,
  materialMetalness,
  materialOpacity,
  materialReference,
  materialRoughness,
  mat4,
  normalLocal,
  normalMap,
  normalWorld,
  positionLocal,
  positionWorld,
  referenceAttribute,
  texture,
  texture3D,
  textureMatrix,
  uniform,
  uniformArray,
  uv as uvAttribute,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

export type NodeOf<T extends string> = THREE.Node<T>;
type Float = NodeOf<"float">;
type Vec2 = NodeOf<"vec2">;
type Vec3 = NodeOf<"vec3">;
type Vec4 = NodeOf<"vec4">;

export interface HookUniform<T = unknown> {
  value: T;
}
export type HookUniforms = Record<string, HookUniform | THREE.Node>;

export interface HookContext {
  readonly material: THREE.Material;
  readonly object: THREE.Object3D;
  readonly geometry: THREE.BufferGeometry;
  readonly renderer: THREE.WebGPURenderer;
  readonly builder: THREE.NodeBuilder;
  readonly depthOnly: boolean;
  readonly instanceMatrix: NodeOf<"mat4">;
}

export interface ReflectedLight {
  directDiffuse: Vec3;
  directSpecular: Vec3;
  indirectDiffuse: Vec3;
  indirectSpecular: Vec3;
}

export interface DirectLight {
  lightDirection: Vec3;
  lightColor: Vec3;
  lightNode: THREE.Node;
  reflectedLight: ReflectedLight;
}

export interface IndirectLight {
  irradiance: Vec3;
  radiance: Vec3;
  ambientOcclusion: Float;
  reflectedLight: ReflectedLight;
}

export type MaterialMapName =
  | "map"
  | "alphaMap"
  | "roughnessMap"
  | "metalnessMap"
  | "emissiveMap"
  | "aoMap"
  | "normalMap";

export interface MaterialStages {
  normalLocal?(normal: Vec3): Vec3;
  position?(position: Vec3): Vec3;
  positionPlaced?(position: Vec3): Vec3;
  clip?(position: Vec4): Vec4;
  uv?(uv: Vec2, map: MaterialMapName): Vec2;
  sample?(
    map: THREE.TextureNode,
    uv: Vec2,
    name: MaterialMapName,
    next: (map: THREE.TextureNode, uv: Vec2) => Vec4,
  ): Vec4;
  mask?(): NodeOf<"bool">;
  color?(color: Vec4): Vec4;
  metalness?(metalness: Float): Float;
  roughness?(roughness: Float): Float;
  normal?(normal: Vec3): Vec3;
  emissive?(emissive: Vec3): Vec3;
  ao?(ao: Float): Float;
  surface?(): void;
  environment?(direction: Vec3): Vec3;
  environmentDiffuse?(irradiance: Vec3): Vec3;
  lightMap?(irradiance: Vec3): Vec3;
  probePosition?(position: Vec3): Vec3;
  lighting?(model: THREE.LightingModel): void;
  direct?(light: DirectLight, next: (light?: Partial<DirectLight>) => void): void;
  indirect?(light: IndirectLight, next: () => void): void;
  lights?(light: ReflectedLight): void;
  output?(color: Vec4): Vec4;
  depth?(): Float;
}

export type HookNodes = Record<string, any>;

export interface MaterialHook {
  id?: string;
  key: string;
  priority?: number;
  uniforms?: HookUniforms;
  nodes: (uniforms: HookNodes, context: HookContext) => MaterialStages;
}

export interface MaterialHookHandle {
  readonly id: string;
  readonly key: string;
  readonly uniforms: HookUniforms;
  readonly active: boolean;
  detach(): void;
  dispose(): void;
}

interface HookEntry {
  id: string;
  key: string;
  priority: number;
  order: number;
  uniforms: HookUniforms;
  nodes: MaterialHook["nodes"];
  handle: MaterialHookHandle;
}

interface HookLayer {
  entries: HookEntry[];
  nextOrder: number;
  movesVertices?: boolean;
  restore(): void;
}

type Builder = THREE.NodeBuilder & {
  material: THREE.Material;
  object: THREE.Object3D;
  geometry: THREE.BufferGeometry;
  renderer: THREE.WebGPURenderer;
  context: {
    irradiance: Vec3;
    radiance: Vec3;
    ambientOcclusion: Float;
    reflectedLight: ReflectedLight;
  };
};

interface LightingModel {
  start(builder: Builder): void;
  direct(light: DirectLight, builder: Builder): void;
  indirect(builder: Builder): void;
}

interface NodeSurface extends THREE.Material {
  opacityNode: THREE.Node | null;
  maskNode: THREE.Node | null;
  depthNode: THREE.Node | null;
  colorNode: THREE.Node | null;
  roughnessNode?: THREE.Node | null;
  metalnessNode?: THREE.Node | null;
  emissiveNode?: THREE.Node | null;
  aoNode: THREE.Node | null;
  normalNode: THREE.Node | null;
  setup(builder: Builder): void;
  setupPosition(builder: Builder): THREE.Node;
  setupVertex(builder: Builder): THREE.Node;
  setupDepth(builder: Builder): void;
  setupDiffuseColor(builder: Builder): void;
  setupVariants(builder: Builder): void;
  setupEnvironment(builder: Builder): THREE.Node | null;
  setupLightMap(builder: Builder): THREE.Node | null;
  setupNormal(builder: Builder): THREE.Node;
  setupAmbientOcclusion(builder: Builder): void;
  setupLighting(builder: Builder): THREE.Node;
  setupLightingModel(builder: Builder): LightingModel | null;
  setupOutput(builder: Builder, output: THREE.Node): THREE.Node;
}

type SetupMethod = Extract<keyof NodeSurface, `setup${string}`>;

const HOOK_LAYERS = new WeakMap<THREE.Material, HookLayer>();
const BUILT_STAGES = new WeakMap<object, MaterialStages[]>();
let anonymousHookSeq = 0;

const isNode = (value: unknown): value is THREE.Node =>
  (value as { isNode?: boolean } | null)?.isNode === true;

const alwaysRefresh = float(0);

let overridden: { override: THREE.Material; source: THREE.Material } | null = null;

const sourceMaterial = ({ material }: { material: THREE.Material }) =>
  overridden?.override === material ? overridden.source : material;

function uniformNodeFor(name: string, value: unknown): THREE.Node {
  if (value instanceof THREE.Texture) {
    const node = (
      value instanceof THREE.Data3DTexture
        ? texture3D(value)
        : (value as THREE.CubeTexture).isCubeTexture
          ? cubeTexture(value as THREE.CubeTexture)
          : texture(value)
    ) as unknown as THREE.TextureNode;
    node.mergeable = false;
    return node as unknown as THREE.Node;
  }
  if (Array.isArray(value)) return uniformArray(value as never) as unknown as THREE.Node;
  if (value === null || value === undefined)
    throw new Error(
      `Hook uniform "${name}" is ${String(value)} when its shader is built: give it a placeholder of the right type`,
    );
  return uniform(value as never) as unknown as THREE.Node;
}

class HookUniformNode extends THREE.Node {
  static get type() {
    return "HookUniformNode";
  }
  private inner: THREE.Node | null = null;

  constructor(
    readonly hook: number,
    readonly name: string,
  ) {
    super();
    this.updateType = THREE.NodeUpdateType.OBJECT;
  }

  override customCacheKey(): number {
    return 0;
  }

  resolve(state: { material: THREE.Material }): THREE.Node {
    const layer = HOOK_LAYERS.get(sourceMaterial(state));
    const entry = layer?.entries[this.hook]?.uniforms[this.name] as HookUniform | undefined;
    if (!entry) return this.inner!;
    this.inner ??= uniformNodeFor(this.name, entry.value);
    if (Array.isArray(entry.value))
      (this.inner as unknown as { array: unknown }).array = entry.value;
    else (this.inner as unknown as HookUniform).value = entry.value;
    return this.inner;
  }

  override generateNodeType(builder: THREE.NodeBuilder): string {
    return this.resolve(builder as Builder).getNodeType(builder)!;
  }

  override setup(builder: THREE.NodeBuilder): THREE.Node {
    return this.resolve(builder as Builder);
  }

  override update(frame: THREE.NodeFrame): undefined {
    this.resolve(frame as never);
  }
}

const VERTEX_BUFFERS = 8;

function instanceMatrixOf({ object, geometry }: Builder): NodeOf<"mat4"> {
  if (!(object instanceof THREE.InstancedMesh)) return mat4(new THREE.Matrix4());
  const buffers = Object.keys(geometry.attributes).length + (object.instanceColor ? 2 : 1);
  if (buffers > VERTEX_BUFFERS)
    throw new Error(
      `A hook reads the instance matrix of "${object.name}", but its geometry leaves no vertex buffer for it (${buffers} of ${VERTEX_BUFFERS}): drop unused attributes`,
    );
  return referenceAttribute("instanceMatrix", "mat4") as unknown as NodeOf<"mat4">;
}

export function unshadowedLightColor(light: DirectLight, context: HookContext): Vec3 {
  const node = light.lightNode as unknown as {
    colorNode: THREE.Node;
    baseColorNode: THREE.Node | null;
    setupDirect(builder: THREE.NodeBuilder): { lightColor: Vec3 };
  };
  if (!node.baseColorNode) return light.lightColor;
  const shadowed = node.colorNode;
  node.colorNode = node.baseColorNode;
  try {
    return node.setupDirect(context.builder).lightColor;
  } finally {
    node.colorNode = shadowed;
  }
}

class HookedEnvironment extends THREE.PMREMNode {
  static get type() {
    return "HookedEnvironment";
  }
  constructor(
    texture: THREE.Texture,
    private readonly stages: MaterialStages[],
  ) {
    super(texture);
    this.updateBeforeType = THREE.NodeUpdateType.OBJECT;
  }
  override setup(builder: THREE.NodeBuilder): THREE.Node {
    const context = (builder as unknown as { context: { getUV: (...args: unknown[]) => Vec3 } })
      .context;
    const { getUV } = context;
    let diffuse = false;
    context.getUV = (...args) => {
      const direction = getUV(...args);
      diffuse = (direction as unknown) === normalWorld;
      if (diffuse) return direction;
      return this.stages.reduce((d, s) => s.environment?.(d) ?? d, direction);
    };
    try {
      const light = super.setup(builder) as unknown as Vec3;
      return diffuse ? chain(this.stages, "environmentDiffuse", light) : light;
    } finally {
      context.getUV = getUV;
    }
  }
  override updateBefore(frame: THREE.NodeFrame): undefined {
    const { material, scene } = frame as unknown as {
      material: THREE.MeshStandardMaterial;
      scene: THREE.Scene;
    };
    const current = material.envMap ?? scene.environment;
    if (current) (this as unknown as HookUniform).value = current;
    super.updateBefore(frame);
  }
}

function hookNodes({ entries }: HookLayer): HookNodes[] {
  const made = new Map<HookUniform | THREE.Node, THREE.Node>();
  return entries.map(({ uniforms }, hook) => {
    const nodes: HookNodes = {};
    for (const [name, entry] of Object.entries(uniforms)) {
      if (!made.has(entry)) made.set(entry, isNode(entry) ? entry : new HookUniformNode(hook, name));
      nodes[name] = made.get(entry);
    }
    return nodes;
  });
}

function stagesFor(layer: HookLayer, builder: Builder, depthOnly: boolean): MaterialStages[] {
  const built = BUILT_STAGES.get(builder);
  if (built) return built;
  const context: HookContext = {
    material: sourceMaterial(builder),
    object: builder.object,
    geometry: builder.geometry,
    renderer: builder.renderer,
    builder,
    depthOnly,
    get instanceMatrix() {
      return instanceMatrixOf(builder);
    },
  };
  const uniforms = hookNodes(layer);
  const stages = layer.entries.map((entry, hook) => entry.nodes(uniforms[hook]!, context));
  BUILT_STAGES.set(builder, stages);
  layer.movesVertices = stages.some((s) => s.position ?? s.positionPlaced ?? s.clip);
  return stages;
}

type ValueStage = "normalLocal" | "position" | "positionPlaced" | "clip" | "color" | "metalness";
type AnyStage =
  | ValueStage
  | "roughness"
  | "normal"
  | "emissive"
  | "ao"
  | "environmentDiffuse"
  | "lightMap"
  | "probePosition"
  | "output";

function chain<T extends THREE.Node>(stages: MaterialStages[], stage: AnyStage, value: T): T {
  let current = value;
  for (const s of stages) {
    const run = s[stage] as unknown as ((value: T) => T) | undefined;
    if (run) current = run.call(s, current);
  }
  return current;
}

const has = (stages: MaterialStages[], ...names: (keyof MaterialStages)[]) =>
  stages.some((s) => names.some((name) => s[name] !== undefined));

interface MappedMaterial {
  map?: THREE.Texture | null;
  alphaMap?: THREE.Texture | null;
  roughnessMap?: THREE.Texture | null;
  metalnessMap?: THREE.Texture | null;
  emissiveMap?: THREE.Texture | null;
  aoMap?: THREE.Texture | null;
  normalMap?: THREE.Texture | null;
}

const materialFloat = (name: string) => materialReference(name, "float") as unknown as Float;
const materialColour = (name: string) => materialReference(name, "color") as unknown as Vec3;

function sampleMap(
  stages: MaterialStages[],
  material: THREE.Material,
  name: MaterialMapName,
): Vec4 | null {
  const source = (material as MappedMaterial)[name];
  if (!source) return null;
  const node = materialReference(name, "texture") as unknown as THREE.TextureNode;
  return Fn(() => {
    const base = textureMatrix(source).mul(vec3(uvAttribute(source.channel), 1)).xy as Vec2;
    const moved = stages.reduce<Vec2>((uv, s) => s.uv?.(uv, name) ?? uv, base);
    const plain = (map: THREE.TextureNode, uv: Vec2) =>
      (moved === base
        ? map.sample(uv)
        : map.sample(uv).grad(dFdx(base) as never, dFdy(base) as never)) as unknown as Vec4;
    const sample = stages.reduce<(map: THREE.TextureNode, uv: Vec2) => Vec4>(
      (next, s) => (s.sample ? (map, uv) => s.sample!(map, uv, name, next) : next),
      plain,
    );
    return sample(node, moved);
  })() as unknown as Vec4;
}

function mapNodes(
  surface: NodeSurface,
  stages: MaterialStages[],
  source: THREE.Material,
): Partial<Record<Swappable, THREE.Node>> {
  const nodes: Partial<Record<Swappable, THREE.Node>> = {};
  if (!has(stages, "uv", "sample")) return nodes;
  const use = (slot: Swappable, name: MaterialMapName, make: (sampled: Vec4) => THREE.Node) => {
    if (surface[slot]) return;
    const sampled = sampleMap(stages, source, name);
    if (sampled) nodes[slot] = make(sampled);
  };
  use("colorNode", "map", (c) => vec4(materialColour("color"), 1).mul(c));
  use("opacityNode", "alphaMap", (c) => materialFloat("opacity").mul(c.g));
  use("roughnessNode", "roughnessMap", (c) => materialFloat("roughness").mul(c.g));
  use("metalnessNode", "metalnessMap", (c) => materialFloat("metalness").mul(c.b));
  use("emissiveNode", "emissiveMap", (c) =>
    materialColour("emissive").mul(materialFloat("emissiveIntensity")).mul(c.rgb),
  );
  use("aoNode", "aoMap", (c) => c.r.sub(1).mul(materialFloat("aoMapIntensity")).add(1));
  return nodes;
}

function mappedNormal(
  surface: NodeSurface,
  stages: MaterialStages[],
  source: THREE.Material,
): Partial<Record<Swappable, THREE.Node>> {
  if (surface.normalNode || !has(stages, "uv", "sample")) return {};
  const sampled = sampleMap(stages, source, "normalMap");
  if (!sampled) return {};
  const { normalMapType, normalMap: map } = source as THREE.MeshStandardMaterial;
  const packed = (
    [THREE.RGFormat, THREE.RED_GREEN_RGTC2_Format, THREE.RG11_EAC_Format] as unknown[]
  ).includes(map!.format);
  const normalNode = Object.assign(
    normalMap(sampled as never, materialReference("normalScale", "vec2") as never),
    { normalMapType },
    packed && { unpackNormalMode: THREE.NormalRGPacking },
  );
  return { normalNode: normalNode as never };
}

type Swappable =
  | "opacityNode"
  | "maskNode"
  | "colorNode"
  | "roughnessNode"
  | "metalnessNode"
  | "emissiveNode"
  | "aoNode"
  | "normalNode"
  | "depthNode";

function swapped<T>(
  surface: NodeSurface,
  nodes: Partial<Record<Swappable, THREE.Node>>,
  run: () => T,
): T {
  const before = Object.keys(nodes).map((name) => [name, surface[name as Swappable]] as const);
  Object.assign(surface, nodes);
  try {
    return run();
  } finally {
    for (const [name, value] of before) surface[name as Swappable] = value as never;
  }
}

function placeVertices(
  surface: NodeSurface,
  stages: MaterialStages[],
  builder: Builder,
  base: NodeSurface["setupPosition"],
): THREE.Node {
  if (has(stages, "normalLocal"))
    normalLocal.assign(chain(stages, "normalLocal", normalLocal as unknown as Vec3) as never);
  if (has(stages, "position"))
    positionLocal.assign(chain(stages, "position", positionLocal as unknown as Vec3) as never);
  const placed = base.call(surface, builder);
  if (has(stages, "positionPlaced"))
    positionLocal.assign(
      chain(stages, "positionPlaced", positionLocal as unknown as Vec3) as never,
    );
  return placed;
}

function writeDepth(
  surface: NodeSurface,
  stages: MaterialStages[],
  builder: Builder,
  base: NodeSurface["setupDepth"],
): void {
  const own = stages.findLast((s) => s.depth);
  swapped(surface, own ? { depthNode: own.depth!() } : {}, () => base.call(surface, builder));
}

function paintDiffuse(
  surface: NodeSurface,
  stages: MaterialStages[],
  builder: Builder,
  base: NodeSurface["setupDiffuseColor"],
  runColor: boolean,
): void {
  const nodes: Partial<Record<Swappable, THREE.Node>> = {};
  const masks = stages.flatMap((s) => (s.mask ? [s.mask()] : []));
  if (masks.length > 0) {
    if (surface.maskNode) masks.unshift(bool(surface.maskNode as never) as never);
    nodes.maskNode = masks.reduce((all, one) => all.and(one) as never);
  }
  if (runColor && has(stages, "color")) {
    const opacity = (
      surface.opacityNode ? float(surface.opacityNode as never) : materialOpacity
    ) as Float;
    nodes.opacityNode = Fn(() => {
      diffuseColor.assign(chain(stages, "color", diffuseColor as unknown as Vec4) as never);
      return opacity;
    })() as unknown as THREE.Node;
  }
  swapped(surface, nodes, () => base.call(surface, builder));
}

function wrapLighting(model: LightingModel, stages: MaterialStages[]): LightingModel {
  const { start, direct, indirect } = model;
  if (has(stages, "direct"))
    model.direct = (light, builder) => {
      const run = (index: number, current: DirectLight): void => {
        if (index < 0) return direct.call(model, current, builder);
        const next = (change?: Partial<DirectLight>) => run(index - 1, { ...current, ...change });
        const stage = stages[index]!;
        if (stage.direct) stage.direct(current, next);
        else next();
      };
      run(stages.length - 1, light);
    };
  if (has(stages, "indirect"))
    model.indirect = (builder) => {
      const run = (index: number): void => {
        if (index < 0) return indirect.call(model, builder);
        const stage = stages[index]!;
        if (stage.indirect) stage.indirect(builder.context, () => run(index - 1));
        else run(index - 1);
      };
      run(stages.length - 1);
    };
  for (const s of stages) s.lighting?.(model as unknown as THREE.LightingModel);
  if (has(stages, "lights"))
    model.start = (builder) => {
      start.call(model, builder);
      for (const s of stages) s.lights?.(builder.context.reflectedLight);
    };
  return model;
}

type Overrides = { [K in SetupMethod]: (this: NodeSurface, ...args: any[]) => any };

const proto = (surface: NodeSurface) => Object.getPrototypeOf(surface) as NodeSurface;

function surfaceOverrides(layer: HookLayer): Overrides {
  const stages = (builder: Builder) => stagesFor(layer, builder, false);
  return {
    setup(builder: Builder) {
      const nodes = mapNodes(this, stages(builder), builder.material);
      swapped(this, nodes, () => proto(this).setup.call(this, builder));
    },
    setupVertex(builder: Builder) {
      const clip = proto(this).setupVertex.call(this, builder);
      return has(stages(builder), "clip") ? chain(stages(builder), "clip", clip as Vec4) : clip;
    },
    setupPosition(builder: Builder) {
      return placeVertices(this, stages(builder), builder, proto(this).setupPosition);
    },
    setupDepth(builder: Builder) {
      writeDepth(this, stages(builder), builder, proto(this).setupDepth);
    },
    setupDiffuseColor(builder: Builder) {
      paintDiffuse(this, stages(builder), builder, proto(this).setupDiffuseColor, true);
    },
    setupAmbientOcclusion(builder: Builder) {
      const all = stages(builder);
      const base = proto(this).setupAmbientOcclusion;
      if (!has(all, "ao")) return base.call(this, builder);
      const own =
        this.aoNode ?? ((builder.material as MappedMaterial).aoMap ? materialAO : float(1));
      const aoNode = chain(all, "ao", float(own as never) as Float);
      swapped(this, { aoNode }, () => base.call(this, builder));
    },
    setupVariants(builder: Builder) {
      const all = stages(builder);
      const nodes: Partial<Record<Swappable, THREE.Node>> = {};
      if (has(all, "metalness"))
        nodes.metalnessNode = chain(
          all,
          "metalness",
          float((this.metalnessNode ?? materialMetalness) as never) as Float,
        ).toVar();
      if (has(all, "roughness"))
        nodes.roughnessNode = chain(
          all,
          "roughness",
          float((this.roughnessNode ?? materialRoughness) as never) as Float,
        ).toVar();
      swapped(this, nodes, () => proto(this).setupVariants.call(this, builder));
      for (const s of all) s.surface?.();
    },
    setupNormal(builder: Builder) {
      const all = stages(builder);
      const normal = swapped(this, mappedNormal(this, all, sourceMaterial(builder)), () =>
        proto(this).setupNormal.call(this, builder),
      );
      return chain(all, "normal", vec3(normal as never) as Vec3);
    },
    setupLighting(builder: Builder) {
      const all = stages(builder);
      const base = proto(this).setupLighting;
      if (!has(all, "emissive")) return base.call(this, builder);
      const own =
        this.emissiveNode ??
        ((builder.material as THREE.MeshStandardMaterial).emissive ? materialEmissive : vec3(0));
      const emissiveNode = chain(all, "emissive", vec3(own as never) as Vec3);
      return swapped(this, { emissiveNode }, () => base.call(this, builder));
    },
    setupEnvironment(builder: Builder) {
      const plain = proto(this).setupEnvironment.call(this, builder);
      const all = stages(builder);
      if (!plain || !has(all, "environment", "environmentDiffuse")) return plain;
      const map =
        (builder.material as THREE.MeshStandardMaterial).envMap ??
        (builder as unknown as { scene: THREE.Scene }).scene.environment;
      if (!map)
        throw new Error("An environment hook bends lookups into an envMap or scene.environment");
      return new THREE.EnvironmentNode(new HookedEnvironment(map, all) as never) as never;
    },
    setupLightMap(builder: Builder) {
      const plain = proto(this).setupLightMap.call(this, builder);
      const all = stages(builder);
      if (!plain || !has(all, "lightMap")) return plain;
      return new THREE.IrradianceNode(
        chain(all, "lightMap", vec3(materialLightMap as never) as Vec3) as never,
      ) as never;
    },
    setupLightingModel(builder: Builder) {
      const model = proto(this).setupLightingModel.call(this, builder);
      return model ? wrapLighting(model, stages(builder)) : model;
    },
    setupOutput(builder: Builder, output: THREE.Node) {
      const color = chain(stages(builder), "output", vec4(output as never) as Vec4);
      return proto(this).setupOutput.call(this, builder, color);
    },
  };
}

export function probePositionOf(builder: THREE.NodeBuilder): Vec3 {
  const layer = HOOK_LAYERS.get(sourceMaterial(builder as Builder));
  const at = positionWorld as unknown as Vec3;
  return layer ? chain(stagesFor(layer, builder as Builder, false), "probePosition", at) : at;
}

function hooksCacheKey(layer: HookLayer): string {
  let key = "";
  const seen = new Map<HookUniform | THREE.Node, string>();
  layer.entries.forEach((hook, index) => {
    key += `:${hook.key.replace(/^:/, "")}`;
    for (const [name, entry] of Object.entries(hook.uniforms)) {
      const shared = seen.get(entry);
      if (shared !== undefined) {
        key += `|${name}@${shared}`;
        continue;
      }
      seen.set(entry, `${index}.${name}`);
      if (isNode(entry)) key += `|${name}=${entry.getCacheKey(true)}`;
      else if (entry.value instanceof THREE.Texture) {
        const t = entry.value;
        key += `|${name}=${[t.type, t.format, t.colorSpace, t.minFilter, t.magFilter, t.wrapS, t.wrapT, t.flipY].join()}`;
      } else if (Array.isArray(entry.value)) key += `|${name}=${entry.value.length}`;
    }
  });
  return key;
}

function cloneUniformValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneUniformValue);
  const cloneable =
    value instanceof THREE.Vector2 ||
    value instanceof THREE.Vector3 ||
    value instanceof THREE.Vector4 ||
    value instanceof THREE.Color ||
    value instanceof THREE.Matrix3 ||
    value instanceof THREE.Matrix4;
  return cloneable ? value.clone() : value;
}

function uniformCloner(): (uniforms: HookUniforms) => HookUniforms {
  const made = new Map<HookUniform, HookUniform>();
  const cloned = (entry: HookUniform) => {
    const copy = made.get(entry) ?? { value: cloneUniformValue(entry.value) };
    made.set(entry, copy);
    return copy;
  };
  return (uniforms) =>
    Object.fromEntries(
      Object.entries(uniforms).map(([name, entry]) => [name, isNode(entry) ? entry : cloned(entry)]),
    );
}

function createLayer(material: THREE.Material): HookLayer {
  const layer: HookLayer = { entries: [], nextOrder: 0, restore: () => {} };
  const baseKey = material.customProgramCacheKey;
  const own: Record<string, unknown> = {
    ...surfaceOverrides(layer),
    hookRefreshNode: alwaysRefresh,
    customProgramCacheKey: () => baseKey.call(material) + hooksCacheKey(layer),
    clone(this: THREE.Material) {
      const live = HOOK_LAYERS.get(this);
      const copy = Object.getPrototypeOf(this).clone.call(this) as THREE.Material;
      for (const name of Object.keys(own))
        delete (copy as unknown as Record<string, unknown>)[name];
      const cloneUniforms = uniformCloner();
      for (const { id, key, priority, uniforms, nodes } of live?.entries ?? [])
        addMaterialHook(copy, { id, key, priority, uniforms: cloneUniforms(uniforms), nodes });
      return copy;
    },
  };
  const target = material as unknown as Record<string, unknown>;
  const before = new Map(
    Object.keys(own).map((name) => [name, Object.getOwnPropertyDescriptor(target, name)]),
  );
  Object.assign(target, own);
  layer.restore = () => {
    for (const [name, descriptor] of before) {
      if (descriptor) Object.defineProperty(target, name, descriptor);
      else delete target[name];
    }
  };
  HOOK_LAYERS.set(material, layer);
  return layer;
}

export function addMaterialHook(material: THREE.Material, hook: MaterialHook): MaterialHookHandle {
  const layer = HOOK_LAYERS.get(material) ?? createLayer(material);
  const id = hook.id ?? `hook-${++anonymousHookSeq}`;
  const existing = layer.entries.find((e) => e.id === id);
  if (existing) return existing.handle;

  const uniforms = hook.uniforms ?? {};

  let active = true;
  const detach = () => {
    if (!active) return;
    active = false;
    layer.entries.splice(layer.entries.indexOf(entry), 1);
    layer.movesVertices = undefined;
    if (layer.entries.length === 0) {
      layer.restore();
      HOOK_LAYERS.delete(material);
    }
    material.needsUpdate = true;
  };
  const entry: HookEntry = {
    id,
    key: hook.key,
    priority: hook.priority ?? 0,
    order: layer.nextOrder++,
    uniforms,
    nodes: hook.nodes,
    handle: {
      id,
      key: hook.key,
      uniforms,
      get active() {
        return active;
      },
      detach,
      dispose: detach,
    },
  };
  layer.entries.push(entry);
  layer.entries.sort((a, b) => a.priority - b.priority || a.order - b.order);
  layer.movesVertices = undefined;
  material.needsUpdate = true;
  return entry.handle;
}

export function hookedPositionWrite(material: THREE.Material): boolean | "uncompiled" {
  const layer = HOOK_LAYERS.get(material);
  if (!layer) return false;
  return layer.movesVertices ?? "uncompiled";
}

export function getMaterialHookUniforms(material: THREE.Material, id?: string): HookUniforms {
  const entries = HOOK_LAYERS.get(material)?.entries ?? [];
  if (id !== undefined) return entries.find((e) => e.id === id)?.uniforms ?? {};
  const all: HookUniforms = {};
  for (const hook of entries)
    for (const [name, entry] of Object.entries(hook.uniforms)) {
      const clash = name in all && all[name] !== entry;
      all[clash ? `${hook.id}.${name}` : name] = entry;
    }
  return all;
}

export function hasMaterialHook(material: THREE.Material, id: string): boolean {
  return HOOK_LAYERS.get(material)?.entries.some((e) => e.id === id) ?? false;
}

export function removeMaterialHook(material: THREE.Material, id: string): boolean {
  const entry = HOOK_LAYERS.get(material)?.entries.find((e) => e.id === id);
  entry?.handle.detach();
  return entry !== undefined;
}

export function listMaterialHookIds(material: THREE.Material): string[] {
  return HOOK_LAYERS.get(material)?.entries.map((e) => e.id) ?? [];
}

export function withDepthHooks(
  override: THREE.Material,
  source: THREE.Material,
  draw: () => void,
): void {
  const layer = HOOK_LAYERS.get(source);
  if (!layer) return draw();
  const usesAlpha = source.transparent || source.alphaTest > 0 || source.alphaHash;
  const stages = (builder: Builder) => stagesFor(layer, builder, true);
  const own: Record<string, unknown> = {
    hookKey: hooksCacheKey(layer),
    hookRefreshNode: alwaysRefresh,
    setupPosition(this: NodeSurface, builder: Builder) {
      return placeVertices(this, stages(builder), builder, proto(this).setupPosition);
    },
    setupDepth(this: NodeSurface, builder: Builder) {
      writeDepth(this, stages(builder), builder, proto(this).setupDepth);
    },
    setupVertex(this: NodeSurface, builder: Builder) {
      return chain(stages(builder), "clip", proto(this).setupVertex.call(this, builder) as Vec4);
    },
    setupDiffuseColor(this: NodeSurface, builder: Builder) {
      paintDiffuse(this, stages(builder), builder, proto(this).setupDiffuseColor, usesAlpha);
    },
  };
  const target = override as unknown as Record<string, unknown>;
  const before = overridden;
  Object.assign(target, own);
  overridden = { override, source };
  try {
    draw();
  } finally {
    overridden = before;
    for (const name of Object.keys(own)) delete target[name];
  }
}

export interface KeepOutOfDepthPassesOptions {
  preserveDepthWrite?: boolean;
  preserveCastShadow?: boolean;
}

export function keepOutOfDepthPasses<T extends THREE.Object3D>(
  target: T,
  opts: KeepOutOfDepthPassesOptions = {},
): T {
  target.traverse((obj) => {
    obj.userData.cannotReceiveAO = true;
    obj.userData.skipDepthPass = true;
    obj.userData.keepOutOfDepthPasses = true;
    if (!opts.preserveCastShadow) obj.castShadow = false;
    if (opts.preserveDepthWrite || !(obj instanceof THREE.Mesh)) return;
    for (const m of Array.isArray(obj.material) ? obj.material : [obj.material])
      if (m) m.depthWrite = false;
  });
  return target;
}
