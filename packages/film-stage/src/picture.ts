import {
  context,
  premultiplyAlpha,
  sRGBTransferOETF,
  uniformTexture,
  unpremultiplyAlpha,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import type { Painter } from "./painter.ts";
import { ReadBack } from "./read-back.ts";
import type { FilmRenderer } from "./renderer.ts";

type Output = THREE.Node<"vec4">;

const encodeOutput = context({
  getOutput: (color: Output, builder: { material: THREE.Material }) => {
    const premultiplied = builder.material.premultipliedAlpha;
    const straight = premultiplied ? (unpremultiplyAlpha(color) as Output) : color;
    const encoded = vec4(
      sRGBTransferOETF(straight.rgb.clamp(0, 1)) as THREE.Node<"vec3">,
      straight.a,
    );
    return premultiplied ? (premultiplyAlpha(encoded) as Output) : encoded;
  },
} as never);

const target = (width: number, height: number) => {
  const made = new THREE.RenderTarget(width, height, {
    type: THREE.UnsignedByteType,
    colorSpace: THREE.NoColorSpace,
    depthBuffer: true,
  });
  made.texture.name = "output";
  return made;
};

export class Picture {
  readonly node: THREE.TextureNode;
  #front: THREE.RenderTarget;
  #back: THREE.RenderTarget;
  readonly #show: THREE.QuadMesh;
  readonly #showMaterial: THREE.NodeMaterial;
  #readBack: ReadBack | null = null;
  #drawn = false;

  constructor(
    readonly renderer: FilmRenderer,
    width: number,
    height: number,
  ) {
    this.#front = target(width, height);
    this.#back = target(width, height);
    this.node = uniformTexture(this.#front.texture) as THREE.TextureNode;
    const material = new THREE.NodeMaterial();
    material.name = "picture to canvas";
    material.depthTest = material.depthWrite = false;
    material.fragmentNode = this.node;
    this.#showMaterial = material;
    this.#show = new THREE.QuadMesh(material);
  }

  get width(): number {
    return this.#front.width;
  }
  get height(): number {
    return this.#front.height;
  }
  get texture(): THREE.Texture {
    return this.#front.texture;
  }

  pass(quad: THREE.QuadMesh, painter: Painter = this.renderer): void {
    const { renderer } = this;
    const before = renderer.getRenderTarget();
    painter.drawScene(quad, quad.camera, this.#back);
    renderer.setRenderTarget(before);
    if (painter !== renderer) return;
    this.#drawn = true;
    [this.#front, this.#back] = [this.#back, this.#front];
    this.node.value = this.#front.texture;
  }

  over(scene: THREE.Scene, camera: THREE.Camera, painter: Painter = this.renderer): void {
    const { renderer } = this;
    const before = renderer.getRenderTarget();
    const { autoClear, contextNode } = renderer;
    renderer.setRenderTarget(this.#front);
    renderer.autoClear = false;
    renderer.contextNode = encodeOutput as typeof contextNode;
    renderer.clearDepth();
    try {
      painter.drawScene(scene, camera, this.#front);
      if (painter === renderer) this.#drawn = true;
    } finally {
      renderer.autoClear = autoClear;
      renderer.contextNode = contextNode;
      renderer.setRenderTarget(before);
    }
  }

  clear(color = 0x000000, alpha = 1): void {
    const { renderer } = this;
    const before = renderer.getRenderTarget();
    const wasColor = renderer.getClearColor(new THREE.Color());
    const wasAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.#front);
    renderer.setClearColor(new THREE.Color().setHex(color, THREE.LinearSRGBColorSpace), alpha);
    renderer.clear();
    this.#drawn = true;
    renderer.setClearColor(wasColor, wasAlpha);
    renderer.setRenderTarget(before);
  }

  present(painter: Painter = this.renderer): void {
    const { renderer } = this;
    const before = renderer.getRenderTarget();
    const { outputColorSpace, toneMapping } = renderer;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    painter.drawScene(this.#show, this.#show.camera, null);
    renderer.outputColorSpace = outputColorSpace;
    renderer.toneMapping = toneMapping;
    renderer.setRenderTarget(before);
  }

  async read(): Promise<Uint8Array> {
    const { renderer, width, height } = this;
    if (!this.#drawn) throw new Error("Nothing was drawn into this picture before read()");
    this.#readBack ??= new ReadBack(renderer, this.node, width, height);
    const bytes = await this.#readBack.read();
    renderer.assertSound();
    return bytes;
  }

  setSize(width: number, height: number): void {
    if (width === this.width && height === this.height) return;
    this.#front.setSize(width, height);
    this.#back.setSize(width, height);
    this.#drawn = false;
    this.#readBack?.dispose();
    this.#readBack = null;
  }

  dispose(): void {
    this.#front.dispose();
    this.#back.dispose();
    this.#showMaterial.dispose();
    this.#readBack?.dispose();
  }
}
