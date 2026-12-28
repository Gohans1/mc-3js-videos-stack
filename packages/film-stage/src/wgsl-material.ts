import {
  attribute,
  cubeTexture,
  modelViewProjection,
  nodeObject,
  outputStruct,
  positionGeometry,
  referenceAttribute,
  screenSize,
  texture3D,
  uniform,
  uniformArray,
  uniformTexture,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import {
  samplerOf,
  textureIn,
  textureType,
  wgslLibrary,
} from "./wgsl-library";

export type NodeUniform<T = any> = THREE.Node & { value: T };
export type NodeUniforms = Record<string, NodeUniform>;
type Inputs = Record<string, THREE.Node>;

const isNode = (value: unknown): value is THREE.Node =>
  (value as { isNode?: boolean } | null)?.isNode === true;

function uniformNode(value: unknown): NodeUniform {
  let node: unknown;
  if (value instanceof THREE.Data3DTexture) node = texture3D(value);
  else if ((value as THREE.CubeTexture | null)?.isCubeTexture)
    node = cubeTexture(value as THREE.CubeTexture);
  else if (value instanceof THREE.Texture) node = uniformTexture(value);
  else if (Array.isArray(value)) node = uniformArray(value);
  else node = uniform(value as never);
  if (value instanceof THREE.Texture) (node as THREE.TextureNode).mergeable = false;
  return node as NodeUniform;
}

export const nodeUniforms = <K extends string>(
  table: Record<K, { value: unknown }>,
): Record<K, NodeUniform> =>
  Object.fromEntries(
    Object.entries<{ value: unknown }>(table).map(([name, entry]) => [
      name,
      isNode(entry) ? entry : uniformNode(entry.value),
    ]),
  ) as Record<K, NodeUniform>;

const WORD = /\w+/g;
const wordsOf = (text: string) => new Set(text.match(WORD));

function closing(text: string, open: number): number {
  for (let i = open, depth = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  throw new Error(`Unclosed ( at: ${text.slice(open, open + 60)}`);
}

function texturePasser(functions: string, declared: Map<string, string>) {
  const blocks = functions.split(/\n(?=(?:fn|struct|const) )/);
  const nameOf = (block: string) => /^fn (\w+)/.exec(block)?.[1];
  const needs = new Map<string, Set<string>>();
  for (const block of blocks) {
    const name = nameOf(block);
    const words = wordsOf(block);
    if (name) needs.set(name, new Set([...declared.keys()].filter((key) => words.has(key))));
  }
  for (let grew = true; grew; ) {
    grew = false;
    for (const block of blocks) {
      const own = needs.get(nameOf(block) ?? "");
      if (!own) continue;
      for (const word of wordsOf(block))
        for (const key of needs.get(word) ?? [])
          if (!own.has(key)) {
            own.add(key);
            grew = true;
          }
    }
  }
  return (code: string) => {
    let text = code;
    for (const [name, keys] of needs) {
      if (keys.size === 0) continue;
      for (const { index } of [...text.matchAll(new RegExp(`\\b${name}\\s*\\(`, "g"))].reverse()) {
        const open = text.indexOf("(", index);
        const end = closing(text, open);
        const isDeclaration = text.slice(0, index).endsWith("fn ");
        const added = [...keys].map((key) => (isDeclaration ? declared.get(key)! : key));
        const list = text.slice(open + 1, end).trim() ? ["", ...added] : added;
        text = text.slice(0, end) + list.join(", ") + text.slice(end);
      }
    }
    return text;
  };
}

export interface WgslShaderOptions {
  name: string;
  result?: keyof typeof TSL_TYPE;
  functions?: string;
  uses?: readonly object[];
  body: string;
}

const TSL_TYPE = {
  f32: "float",
  vec2f: "vec2",
  vec3f: "vec3",
  vec4f: "vec4",
  mat3x3f: "mat3",
  mat4x4f: "mat4",
} as const;

class ArrayArgument extends THREE.Node {
  static get type() {
    return "ArrayArgument";
  }
  readonly items: THREE.Node[];

  constructor(readonly list: THREE.UniformArrayNode<string>) {
    super("array");
    this.items = list.array!.map((_, i) => list.element(i) as unknown as THREE.Node);
  }

  wgslType(builder: THREE.NodeBuilder): string {
    const { array, elementType } = this.list as unknown as { array: unknown[]; elementType: string };
    return `array<${(builder as unknown as TypeNames).getType(elementType)}, ${array.length}>`;
  }

  override generate(builder: THREE.NodeBuilder): string {
    return `${this.wgslType(builder)}(${this.items.map((item) => item.build(builder)).join(", ")})`;
  }
}

interface TypeNames {
  getType(type: string): string;
}

export class WgslShaderNode extends THREE.Node {
  static get type(): string {
    return "WgslShaderNode";
  }

  constructor(
    readonly shader: WgslShaderOptions,
    readonly inputs: Inputs,
  ) {
    super(TSL_TYPE[shader.result ?? "vec4f"]);
  }

  override setup(builder: THREE.NodeBuilder): THREE.Node {
    const { name, result = "vec4f", functions = "", uses = [], body } = this.shader;
    const words = wordsOf(`${functions}\n${body}`);
    const inFunctions = wordsOf(functions);
    const values: THREE.Node[] = [];
    const maps: THREE.Node[] = [];
    const samplers: THREE.Node[] = [];
    const params: string[] = [];
    const shared: [name: string, type: string][] = [];
    const textures = new Map<string, string>();
    const samplerParams = new Map<string, string>();
    for (const [key, node] of Object.entries(this.inputs)) {
      if (!words.has(key)) continue;
      const map = textureIn(node, builder);
      if (map) {
        textures.set(key, `${key}: ${textureType(map)}`);
        maps.push(node);
        if (!words.has(`${key}Sampler`)) continue;
        samplerParams.set(`${key}Sampler`, `${key}Sampler: sampler`);
        samplers.push(samplerOf(node));
        continue;
      }
      const list = node instanceof THREE.UniformArrayNode ? new ArrayArgument(node as never) : null;
      const type =
        list?.wgslType(builder) ??
        (builder as unknown as TypeNames).getType(node.getNodeType(builder)!);
      values.push(list ?? node);
      params.push(`${key}: ${type}`);
      if (inFunctions.has(key)) shared.push([key, type]);
    }
    const bound = new Map([...textures, ...samplerParams]);
    const share = `fn ${name}Share(${shared.map(([key, type]) => `${key}In: ${type}`).join(", ")}) {\n${shared.map(([key]) => `  ${key} = ${key}In;`).join("\n")}\n}`;
    const passTextures = texturePasser(functions, bound);
    const text = [
      ...shared.map(([key, type]) => `var<private> ${key}: ${type};`),
      ...(shared.length > 0 ? [share] : []),
      ...(functions.trim() ? [passTextures(functions.trim())] : []),
      `fn ${name}(${[...params, ...bound.values()].join(", ")}) -> ${result} {`,
      ...(shared.length > 0 ? [`  ${name}Share(${shared.map(([key]) => key).join(", ")});`] : []),
      `${passTextures(body)}\n}`,
    ].join("\n");
    const library = wgslLibrary(text, ...uses) as Record<string, (...all: THREE.Node[]) => THREE.Node>;
    return library[name]!(...values, ...maps, ...samplers);
  }
}

export type SurfaceSample = [THREE.Node<"vec3">, THREE.Node<"vec3">, THREE.Node<"vec3">];

export function wgslSurface(shader: WgslShaderOptions, inputs: Inputs) {
  let sample: SurfaceSample | null = null;
  return (base: THREE.Node = vec3(1)): SurfaceSample => {
    if (!sample) {
      const result = new WgslShaderNode({ ...shader, result: "mat3x3f" }, { ...inputs, base });
      const columns = nodeObject(result as unknown as THREE.Node<"mat3">).toVar() as unknown as {
        element(column: number): THREE.Node<"vec3">;
      };
      sample = [columns.element(0), columns.element(1), columns.element(2)];
    }
    return sample;
  };
}

const WIDTH: Record<string, number> = { f32: 1, vec2f: 2, vec3f: 3, vec4f: 4 };

export interface VertexShader<K extends string = string> {
  varyings: Record<string, string>;
  inputs?(uniforms: Record<K, any>): Inputs;
  functions?: string;
  uses?: readonly object[];
  body: string;
}

function vertexStage<K extends string>(name: string, shader: VertexShader<K>, uniforms: Record<K, NodeUniform>) {
  const varyings = Object.entries(shader.varyings);
  const slots = varyings.flatMap(([key, type]) =>
    WIDTH[type]! === 1 ? [key] : [..."xyzw"].slice(0, WIDTH[type]!).map((axis) => `${key}.${axis}`),
  );
  if (slots.length > 12) throw new Error(`${name} passes ${slots.length} floats to its pixels, and a matrix carries 12`);
  const packed = Array.from({ length: 12 }, (_, i) => slots[i] ?? "0.0");
  const node = new WgslShaderNode(
    {
      name: `${name}Vertex`,
      result: "mat4x4f",
      uses: shader.uses,
      functions: `${shader.functions ?? ""}
var<private> clip: vec4f;
${varyings.map(([key, type]) => `var<private> ${key}: ${type};`).join("\n")}
fn ${name}Place() {
${shader.body.trim()}
}`,
      body: `  ${name}Place();
  return mat4x4f(clip, ${[0, 4, 8].map((at) => `vec4f(${packed.slice(at, at + 4).join(", ")})`).join(", ")});`,
    },
    { ...(uniforms as Inputs), ...shader.inputs?.(uniforms) },
  );
  const columns = (nodeObject(node as THREE.Node) as THREE.Node<"mat4">).toVar() as unknown as {
    element(column: number): Record<string, THREE.Node>;
  };
  let slot = 0;
  const outputs = varyings.map(([key, type]) => {
    const parts = Array.from({ length: WIDTH[type]! }, () => {
      const at = slot++;
      return columns.element(1 + (at >> 2))["xyzw"[at & 3]!]!;
    });
    const value = parts.length === 1 ? parts[0]! : [vec2, vec3, vec4][parts.length - 2]!(...(parts as [never]));
    return [key, varying(value as never) as THREE.Node] as const;
  });
  return { clip: columns.element(0) as unknown as THREE.Node, varyings: Object.fromEntries(outputs) };
}

export interface WgslMaterialOptions<K extends string = string> extends WgslShaderOptions {
  uniforms?: Record<K, { value: unknown }>;
  inputs?(uniforms: Record<K, any>): Inputs;
  position?(uniforms: Record<K, any>): THREE.Node;
  vertex?(uniforms: Record<K, any>): THREE.Node;
  vertexShader?: VertexShader<K>;
  outputs?(columns: { element(index: number): THREE.Node }): THREE.Node[];
  settings?: THREE.MaterialParameters;
}

export class WgslMaterial<K extends string = string> extends THREE.NodeMaterial {
  readonly uniforms: Record<K, NodeUniform>;

  constructor(readonly shader: WgslMaterialOptions<K>) {
    super();
    const { name, uniforms, inputs, position, vertex, vertexShader, outputs, settings } =
      shader;
    this.name = name;
    this.fog = false;
    this.uniforms = nodeUniforms(uniforms ?? ({} as Record<K, { value: unknown }>));
    if (position) this.positionNode = position(this.uniforms) as never;
    if (vertex) this.vertexNode = vertex(this.uniforms) as never;
    const placed = vertexShader && vertexStage(name, vertexShader, this.uniforms);
    if (placed) this.vertexNode = placed.clip as never;
    const drawn = new WgslShaderNode(shader, {
      ...(this.uniforms as Inputs),
      ...placed?.varyings,
      ...inputs?.(this.uniforms),
    });
    this.fragmentNode = outputs
      ? outputStruct(...outputs((nodeObject(drawn as THREE.Node) as THREE.Node<"mat4">).toVar() as never))
      : drawn;
    if (settings) this.setValues(settings);
  }

  override setupPremultipliedAlpha(_builder: THREE.NodeBuilder, output: THREE.Node): never {
    return output as never;
  }

  override clone(): this {
    const uniforms = Object.fromEntries(
      Object.entries<NodeUniform>(this.uniforms).map(([name, { value }]) => [
        name,
        { value: value?.isTexture || !value?.clone ? value : value.clone() },
      ]),
    ) as Record<K, { value: unknown }>;
    const copy = new WgslMaterial<K>({ ...this.shader, uniforms });
    const { positionNode, vertexNode, fragmentNode, uniforms: own } = copy;
    copy.copy(this);
    return Object.assign(copy, { positionNode, vertexNode, fragmentNode, uniforms: own }) as this;
  }
}

const isTexture = (value: unknown): value is THREE.Texture => value instanceof THREE.Texture;

export const texturesOf = (material: THREE.Material): THREE.Texture[] => [
  ...Object.values(material).filter(isTexture),
  ...(material instanceof WgslMaterial
    ? Object.values(material.uniforms)
        .map(({ value }) => value as unknown)
        .filter(isTexture)
    : []),
];

export const atFarPlane = (): THREE.Node<"vec4"> =>
  (modelViewProjection as unknown as THREE.Node<"vec4">).xyww;

export function pointGeometry(points: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  for (const [name, { array, itemSize, normalized, usage }] of Object.entries(
    points.attributes as Record<string, THREE.BufferAttribute>,
  )) {
    const instanced = new THREE.InstancedBufferAttribute(array, itemSize, normalized);
    instanced.usage = usage;
    geometry.setAttribute(name === "position" ? "center" : name, instanced);
  }
  geometry.instanceCount = points.getAttribute("position").count;
  return geometry;
}

export const instancePlace = () =>
  referenceAttribute("instanceMatrix", "mat4") as unknown as THREE.Node<"mat4">;
export const pointCenter = () => attribute("center", "vec3");
export const pointCoord = () => vec2(positionGeometry.x.add(0.5), positionGeometry.y.oneMinus().sub(0.5));

export const pointClip = (center: THREE.Node, pixels: THREE.Node) => {
  const at = vec4(center as never).toVar() as unknown as THREE.Node<"vec4">;
  const corner = positionGeometry.xy.mul(pixels as THREE.Node<"float">).mul(2).div(screenSize).mul(at.w);
  return vec4(at.xy.add(corner), at.zw);
};
