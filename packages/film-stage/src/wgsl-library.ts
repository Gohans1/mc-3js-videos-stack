import { wgsl, wgslFn } from "three/tsl";
import * as THREE from "three/webgpu";

interface NodeTypes {
  f32: "float";
  i32: "int";
  u32: "uint";
  bool: "bool";
  vec2f: "vec2";
  vec3f: "vec3";
  vec4f: "vec4";
  vec2i: "ivec2";
  vec3i: "ivec3";
  vec4i: "ivec4";
  vec2u: "uvec2";
  vec3u: "uvec3";
  vec4u: "uvec4";
  mat2x2f: "mat2";
  mat3x3f: "mat3";
  mat4x4f: "mat4";
}

type ResultOf<W extends string> = W extends keyof NodeTypes ? THREE.Node<NodeTypes[W]> : THREE.Node;

type Input = THREE.Node | number;
type FunctionsIn<S extends string> =
  S extends `${string}fn ${infer Name}(${string}) -> ${infer Result} {${infer Rest}`
    ? { [K in Name]: (...inputs: Input[]) => ResultOf<Result> } & FunctionsIn<Rest>
    : unknown;

export type WgslLibrary<S extends string = string> = FunctionsIn<S>;

type Part = ReturnType<typeof wgslFn>;
const PARTS = new WeakMap<object, Map<string, Part>>();
const WORD = /\w+/g;

export function wgslLibrary<const S extends string>(source: S, ...uses: object[]): WgslLibrary<S> {
  const known = new Map<string, Part>(uses.flatMap((library) => [...PARTS.get(library)!]));
  const parts = new Map<string, Part>();
  const functions: Record<string, Part> = {};
  const text = source.replace(/\r/g, "").trim();
  for (const block of text.split(/\n(?=(?:fn|struct|const|var<private>) )/)) {
    const name = /^(?:fn|struct|const|var<private>) (\w+)/.exec(block)?.[1];
    if (!name) throw new Error(`Not a WGSL declaration: ${block.slice(0, 60)}`);
    const needs = new Set<Part>();
    for (const [word] of block.matchAll(WORD)) {
      const part = parts.get(word) ?? known.get(word);
      if (part && word !== name) needs.add(part);
    }
    const isFunction = /^fn [^{]*->/.test(block);
    const part = (isFunction ? wgslFn : wgsl)(block, [...needs] as never) as Part;
    parts.set(name, part);
    if (isFunction) functions[name] = part;
  }
  PARTS.set(functions, parts);
  return functions as WgslLibrary<S>;
}

export const wgslParts = (text: string, ...libraries: object[]): Part[] => {
  const words = new Set(text.match(WORD));
  return libraries.flatMap((library) =>
    [...PARTS.get(library)!].filter(([name]) => words.has(name)).map(([, part]) => part),
  );
};

export const isTextureNode = (node: THREE.Node): node is THREE.TextureNode =>
  (node as THREE.TextureNode).isTextureNode === true;

class SamplerNode extends THREE.Node {
  constructor(readonly map: THREE.Node) {
    super("sampler");
  }

  override setup(builder: THREE.NodeBuilder): THREE.Node {
    let { map } = this;
    while (!isTextureNode(map)) {
      map.updateReference(builder);
      map = map.setup(builder) as THREE.Node;
    }
    builder.addSamplerNode(map);
    return map.convert("sampler");
  }
}

export const textureIn = (node: THREE.Node, builder: THREE.NodeBuilder): THREE.TextureNode | null => {
  if (isTextureNode(node)) return node;
  const { resolve } = node as { resolve?(builder: THREE.NodeBuilder): THREE.Node };
  return resolve ? textureIn(resolve.call(node, builder), builder) : null;
};

export const samplerOf = (map: THREE.Node): THREE.Node => new SamplerNode(map);

const WGSL_TYPE: Record<string, string> = {
  float: "f32",
  int: "i32",
  uint: "u32",
  vec2: "vec2f",
  vec3: "vec3f",
  color: "vec3f",
  vec4: "vec4f",
  mat3: "mat3x3f",
  mat4: "mat4x4f",
};

export const textureType = (node: THREE.TextureNode): string => {
  const { isTexture3DNode, isCubeTextureNode, value } = node as THREE.TextureNode & {
    isTexture3DNode?: boolean;
    isCubeTextureNode?: boolean;
  };
  const shape = isTexture3DNode ? "3d" : isCubeTextureNode ? "cube" : "2d";
  const { isDepthTexture, isArrayTexture } = value as THREE.DepthTexture;
  const layered = isArrayTexture ? "_array" : "";
  return isDepthTexture ? `texture_depth_${shape}${layered}` : `texture_${shape}${layered}<f32>`;
};

export const wgslTypeOf = (node: THREE.Node): string | undefined => {
  const { nodeType, value } = node as unknown as { nodeType: string | null; value: unknown };
  return WGSL_TYPE[nodeType ?? String(THREE.NodeUtils.getValueType(value))];
};
