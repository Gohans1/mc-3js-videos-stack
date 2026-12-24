import { smaa } from "three/addons/tsl/display/SMAANode.js";
import * as THREE from "three/webgpu";

import { type Color, ScreenEffect, type ScreenFrame, type ScreenPixel } from "./screen-effect";

interface Tables {
  _areaTexture: THREE.Texture<HTMLImageElement>;
  _searchTexture: THREE.Texture<HTMLImageElement>;
}

export class SmaaEffect extends ScreenEffect {
  #node: ReturnType<typeof smaa> | null = null;
  #width = 1;
  #height = 1;

  constructor() {
    super("SMAA", true);
  }

  async ready(): Promise<void> {
    if (!this.#node) return;
    const { _areaTexture, _searchTexture } = this.#node as unknown as Tables;
    for (const table of [_areaTexture, _searchTexture]) {
      await table.image.decode();
      table.needsUpdate = true;
    }
  }

  override prepare({ width, height }: ScreenFrame): void {
    this.#width = width;
    this.#height = height;
  }

  color({ source }: ScreenPixel): Color {
    const node = smaa(source);
    const setSize = node.setSize.bind(node);
    node.setSize = () => setSize(this.#width, this.#height);
    node.updateBeforeType = THREE.NodeUpdateType.RENDER;
    this.#node = node;
    return node.getTextureNode() as unknown as Color;
  }

  override dispose(): void {
    this.#node?.dispose();
  }
}
