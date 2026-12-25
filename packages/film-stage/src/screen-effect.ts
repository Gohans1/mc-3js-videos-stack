import {
  Fn,
  If,
  screenCoordinate,
  screenSize,
  uniform,
  uniformTexture,
  vec2,
  vec4,
  wgslFn,
} from "three/tsl";
import * as THREE from "three/webgpu";

import type { Painter } from "./painter";
import type { Picture } from "./picture";
import type { FilmRenderer } from "./renderer";
import { isTextureNode, samplerOf, wgslLibrary, wgslParts } from "./wgsl-library";

export type Color = THREE.Node<"vec4">;
export type Inputs = Record<string, THREE.Node>;

export const screen = wgslLibrary(`
fn tap(t: texture_2d<f32>, s: sampler, at: vec2f) -> vec4f {
  return textureSampleLevel(t, s, vec2f(at.x, 1.0 - at.y), 0.0);
}

fn depthAt(t: texture_2d<f32>, at: vec2f) -> f32 {
  let size = vec2f(textureDimensions(t));
  let cell = vec2i(clamp(floor(vec2f(at.x, 1.0 - at.y) * size), vec2f(0.0), size - 1.0));
  return textureLoad(t, cell, 0).r;
}

fn viewPosition(at: vec2f, depth: f32, inverseProjection: mat4x4f) -> vec3f {
  let view = inverseProjection * vec4f(at * 2.0 - 1.0, depth, 1.0);
  return view.xyz / view.w;
}

fn viewDistance(depth: f32, near: f32, far: f32, orthographic: f32) -> f32 {
  return select(near * far / max(far - depth * (far - near), 1e-6), mix(near, far, depth), orthographic > 0.5);
}

fn isBad(x: f32) -> bool {
  return (bitcast<u32>(x) & 0x7f800000u) == 0x7f800000u;
}

fn encodeSrgb(c: vec3f) -> vec3f {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3f(0.0)), vec3f(1.0 / 2.4)) - 0.055, step(vec3f(0.0031308), c));
}

fn decodeSrgb(c: vec3f) -> vec3f {
  return mix(c / 12.92, pow((max(c, vec3f(0.0)) + 0.055) / 1.055, vec3f(2.4)), step(vec3f(0.04045), c));
}
`);

export const clampNumber = (
  value: number | undefined,
  low: number,
  high: number,
  fallback: number,
): number =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(high, Math.max(low, value))
    : fallback;

const EMPTY = new THREE.DataTexture(new Uint8Array(4), 1, 1);
EMPTY.minFilter = EMPTY.magFilter = THREE.LinearFilter;
EMPTY.needsUpdate = true;

export const emptyTexture = (): THREE.Texture => EMPTY;

export const textureSlot = (value: THREE.Texture = EMPTY): THREE.TextureNode =>
  uniformTexture(value) as THREE.TextureNode;

export class ScreenView {
  readonly time = uniform(0);
  readonly near = uniform(0.1);
  readonly far = uniform(100);
  readonly orthographic = uniform(0);
  readonly projection = uniform(new THREE.Matrix4());
  readonly inverseProjection = uniform(new THREE.Matrix4());
  readonly cameraWorld = uniform(new THREE.Matrix4());
  readonly cameraPosition = uniform(new THREE.Vector3());
  readonly depth = textureSlot();

  look(camera: THREE.Camera): void {
    const { near = 0.1, far = 100 } = camera as Partial<THREE.PerspectiveCamera>;
    this.near.value = near;
    this.far.value = far;
    this.orthographic.value = (camera as THREE.OrthographicCamera).isOrthographicCamera ? 1 : 0;
    this.projection.value.copy(camera.projectionMatrix);
    this.inverseProjection.value.copy(camera.projectionMatrixInverse);
    this.cameraWorld.value.copy(camera.matrixWorld);
    this.cameraPosition.value.setFromMatrixPosition(camera.matrixWorld);
  }
}

export interface ScreenPixel {
  color: Color;
  uv: THREE.Node<"vec2">;
  pixel: THREE.Node<"vec2">;
  texel: THREE.Node<"vec2">;
  aspect: THREE.Node<"float">;
  source: THREE.TextureNode;
  view: ScreenView;
}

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

const textureType = (node: THREE.TextureNode): string => {
  const { isTexture3DNode, isCubeTextureNode, value } = node as THREE.TextureNode & {
    isTexture3DNode?: boolean;
    isCubeTextureNode?: boolean;
  };
  const shape = isTexture3DNode ? "3d" : isCubeTextureNode ? "cube" : "2d";
  const isDepth = (value as THREE.DepthTexture).isDepthTexture === true;
  return isDepth ? `texture_depth_${shape}` : `texture_${shape}<f32>`;
};

const typeOf = (node: THREE.Node): string => {
  const { nodeType, value } = node as unknown as { nodeType: string | null; value: unknown };
  return nodeType ?? String(THREE.NodeUtils.getValueType(value));
};

export type ScreenShader = (pixel: ScreenPixel, inputs?: Inputs) => Color;

export function screenShader(name: string, body: string, ...uses: object[]): ScreenShader {
  let shader: ((values: Inputs) => Color) | null = null;
  const filtered = new Set([...body.matchAll(/(\w+)Sampler\b/g)].map(([, key]) => key!));
  return ({ color, uv, pixel, texel, aspect, source }, inputs = {}) => {
    const values: Inputs = { color, uv, pixel, texel, aspect, source, ...inputs };
    if (!shader) {
      const params = Object.entries(values).flatMap(([key, node]) => {
        if (isTextureNode(node)) {
          const declared = `${key}: ${textureType(node)}`;
          return filtered.has(key) ? [declared, `${key}Sampler: sampler`] : [declared];
        }
        const fixed = { color: "vec4", aspect: "float" }[key] ?? "vec2";
        const kind = key in inputs ? typeOf(node) : fixed;
        const type = WGSL_TYPE[kind];
        if (!type) throw new Error(`${name}: ${key} has no WGSL type (${kind})`);
        return [`${key}: ${type}`];
      });
      const text = `fn ${name}(${params.join(", ")}) -> vec4f {\n${body.trim()}\n}`;
      shader = wgslFn(text, wgslParts(text, screen, ...uses) as never) as never;
    }
    for (const [key, node] of Object.entries(values))
      if (filtered.has(key)) values[`${key}Sampler`] = samplerOf(node);
    return shader!(values).toVar() as Color;
  };
}

export class ScreenPass {
  readonly source = textureSlot();
  readonly #material = new THREE.NodeMaterial();
  readonly #quad: THREE.QuadMesh;

  constructor(name: string, view: ScreenView, build: (pixel: ScreenPixel) => Color) {
    const material = this.#material;
    material.name = name;
    material.depthTest = material.depthWrite = false;
    material.toneMapped = false;
    material.fragmentNode = Fn(() => {
      const pixel = vec2(screenCoordinate.x, screenSize.y.sub(screenCoordinate.y)).toVar();
      const texel = vec2(1).div(screenSize).toVar();
      return build({
        color: vec4(this.source).toVar() as Color,
        uv: pixel.mul(texel).toVar(),
        pixel,
        texel,
        aspect: screenSize.x.div(screenSize.y),
        source: this.source,
        view,
      });
    })();
    this.#quad = new THREE.QuadMesh(material);
  }

  get quad(): THREE.QuadMesh {
    return this.#quad;
  }

  draw(painter: Painter, source: THREE.Texture, target: THREE.RenderTarget): void {
    this.source.value = source;
    painter.drawScene(this.#quad, this.#quad.camera, target);
  }

  dispose(): void {
    this.source.value = EMPTY;
    this.#material.dispose();
  }
}

const output = screenShader(
  "encodeAndDither",
  `
  let shown = encodeSrgb(saturate(color.rgb));
  let u1 = fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
  let u2 = fract(52.9829189 * fract(dot(pixel + vec2f(17.0, 29.0), vec2f(0.00583715, 0.06711056))));
  let light = dot(shown, vec3f(0.2126, 0.7152, 0.0722));
  let gate = smoothstep(0.0, 0.015, light) * (1.0 - smoothstep(0.985, 1.0, light));
  return vec4f(saturate(shown + (u1 + u2 - 1.0) * uAmount * gate), color.a);
`,
);

export interface TargetOptions {
  type?: THREE.TextureDataType;
  format?: THREE.PixelFormat;
  filter?: THREE.MagnificationTextureFilter;
}

export class TargetPool {
  readonly #free = new Map<string, THREE.RenderTarget[]>();
  readonly #keys = new Map<THREE.RenderTarget, string>();
  readonly #touched = new Set<THREE.RenderTarget>();

  get size(): number {
    return this.#keys.size;
  }

  take(width: number, height: number, options: TargetOptions = {}): THREE.RenderTarget {
    const { type = THREE.HalfFloatType, format = THREE.RGBAFormat } = options;
    const filter = options.filter ?? THREE.LinearFilter;
    const w = Math.max(1, Math.floor(width));
    const h = Math.max(1, Math.floor(height));
    const key = [w, h, type, format, filter].join(":");
    let made = this.#free.get(key)?.pop();
    if (!made) {
      made = new THREE.RenderTarget(w, h, {
        type,
        format,
        minFilter: filter,
        magFilter: filter,
        depthBuffer: false,
      });
      this.#keys.set(made, key);
    }
    this.#touched.add(made);
    return made;
  }

  give(target: THREE.RenderTarget): void {
    const key = this.#keys.get(target);
    if (key === undefined) throw new Error("This render target did not come from the pool");
    const free = this.#free.get(key) ?? [];
    if (!free.includes(target)) free.push(target);
    this.#free.set(key, free);
  }

  endFrame(): void {
    for (const [key, free] of this.#free) {
      const kept = free.filter((target) => this.#touched.has(target) || !this.#drop(target));
      if (kept.length > 0) this.#free.set(key, kept);
      else this.#free.delete(key);
    }
    this.#touched.clear();
  }

  #drop(target: THREE.RenderTarget): true {
    target.dispose();
    this.#keys.delete(target);
    return true;
  }

  dispose(): void {
    for (const target of this.#keys.keys()) target.dispose();
    this.#keys.clear();
    this.#free.clear();
    this.#touched.clear();
  }
}

export class ScreenFrame {
  readonly #held = new Set<THREE.RenderTarget>();
  constructor(
    readonly renderer: FilmRenderer,
    readonly pool: TargetPool,
    readonly view: ScreenView,
    readonly scene: THREE.Scene,
    readonly camera: THREE.Camera,
    readonly width: number,
    readonly height: number,
    readonly painter: Painter = renderer,
  ) {}

  take(width: number, height: number, options?: TargetOptions): THREE.RenderTarget {
    const made = this.pool.take(width, height, options);
    this.#held.add(made);
    return made;
  }

  give(target: THREE.RenderTarget): void {
    if (this.#held.delete(target)) this.pool.give(target);
  }

  release(): void {
    for (const target of this.#held) this.pool.give(target);
    this.#held.clear();
  }
}

export type Knob = readonly [
  value: number | undefined,
  fallback: number,
  low: number,
  high: number,
  whole?: "whole",
];

export function withKnobs(owner: object, inputs: Inputs, knobs: Record<string, Knob>): void {
  for (const [name, [value, fallback, low, high, whole]] of Object.entries(knobs)) {
    const settle = (next: number | undefined, last: number) => {
      const kept = clampNumber(next, low, high, last);
      return whole ? Math.round(kept) : kept;
    };
    const node = uniform(settle(value, fallback));
    inputs[`u${name[0]!.toUpperCase()}${name.slice(1)}`] = node;
    Object.defineProperty(owner, name, {
      enumerable: true,
      get: () => node.value,
      set: (next: number) => {
        node.value = settle(next, node.value);
      },
    });
  }
}

export class OutputPass {
  readonly #amount = uniform(0);
  readonly #pass: ScreenPass;

  constructor(view: ScreenView) {
    this.#pass = new ScreenPass("output", view, (pixel) =>
      output(pixel, { uAmount: this.#amount }),
    );
  }

  draw(picture: Picture, source: THREE.Texture, dither: number, painter?: Painter): void {
    this.#amount.value = Math.max(0, dither) / 50 / 255;
    this.#pass.source.value = source;
    picture.pass(this.#pass.quad, painter);
  }

  dispose(): void {
    this.#pass.dispose();
  }
}

export abstract class ScreenEffect {
  enabled = true;
  opacity = 1;
  readonly inputs: Inputs = {};

  constructor(
    readonly name: string,
    readonly neighbours = false,
  ) {}

  get active(): boolean {
    return this.enabled && this.opacity > 0;
  }

  abstract color(pixel: ScreenPixel): Color;

  prepare(_frame: ScreenFrame, _source: THREE.Texture): void {}

  dispose(): void {}

  protected knobs(knobs: Record<string, Knob>): void {
    withKnobs(this, this.inputs, knobs);
  }
}

export interface ScreenStep {
  readonly name: string;
  readonly active: boolean;
  draw(frame: ScreenFrame, source: THREE.Texture, target: THREE.RenderTarget): void;
  dispose(): void;
}

const blend = wgslLibrary(`
fn blendOver(before: vec4f, after: vec4f, strength: f32) -> vec4f {
  if (strength >= 1.0) { return after; }
  return mix(before, after, strength);
}
`);

export class EffectStep implements ScreenStep {
  readonly name: string;
  readonly #strengths: THREE.UniformNode<"float", number>[];
  readonly #pass: ScreenPass;

  constructor(
    readonly effects: readonly ScreenEffect[],
    view: ScreenView,
  ) {
    this.name = effects.map((effect) => effect.name).join(" + ");
    this.#strengths = effects.map(() => uniform(1));
    this.#pass = new ScreenPass(this.name, view, (pixel) => {
      const color = vec4(pixel.color).toVar() as Color;
      for (const [i, effect] of effects.entries()) {
        const strength = this.#strengths[i]!;
        If(strength.greaterThan(0), () => {
          const drawn = effect.color({ ...pixel, color });
          color.assign(blend.blendOver(color, drawn, strength) as Color);
        });
      }
      return color;
    });
  }

  get active(): boolean {
    return this.effects.some((effect) => effect.active);
  }

  draw(frame: ScreenFrame, source: THREE.Texture, target: THREE.RenderTarget): void {
    this.effects.forEach((effect, i) => {
      this.#strengths[i]!.value = effect.active ? effect.opacity : 0;
      if (effect.active) effect.prepare(frame, source);
    });
    this.#pass.draw(frame.painter, source, target);
  }

  dispose(): void {
    this.#pass.dispose();
    for (const effect of this.effects) effect.dispose();
  }
}

export function fuse(effects: readonly ScreenEffect[], view: ScreenView): EffectStep[] {
  const batches: ScreenEffect[][] = [];
  for (const effect of effects) {
    if (effect.neighbours || batches.length === 0) batches.push([effect]);
    else batches.at(-1)!.push(effect);
  }
  return batches.map((batch) => new EffectStep(batch, view));
}

export function runSteps(
  frame: ScreenFrame,
  steps: readonly ScreenStep[],
  source: THREE.RenderTarget,
): THREE.RenderTarget {
  let read = source;
  for (const step of steps) {
    if (!step.active) continue;
    const write = frame.pool.take(frame.width, frame.height);
    step.draw(frame, read.texture, write);
    frame.release();
    if (read !== source) frame.pool.give(read);
    read = write;
  }
  return read;
}
