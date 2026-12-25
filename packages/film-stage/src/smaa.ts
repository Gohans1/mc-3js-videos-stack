import { smaa } from "three/addons/tsl/display/SMAANode.js";
import * as THREE from "three/webgpu";

import {
  type Color,
  emptyTexture,
  ScreenEffect,
  type ScreenFrame,
  textureSlot,
} from "./screen-effect";

interface Tables {
  _areaTexture: THREE.Texture<HTMLImageElement>;
  _searchTexture: THREE.Texture<HTMLImageElement>;
}

export class SmaaEffect extends ScreenEffect {
  readonly #from = textureSlot();
  readonly #node = smaa(this.#from);
  #width = 1;
  #height = 1;

  constructor() {
    super("SMAA", true);
    const node = this.#node;
    const setSize = node.setSize.bind(node);
    node.setSize = () => setSize(this.#width, this.#height);
    node.updateBeforeType = THREE.NodeUpdateType.RENDER;
  }

  async ready(): Promise<void> {
    const { _areaTexture, _searchTexture } = this.#node as unknown as Tables;
    for (const table of [_areaTexture, _searchTexture]) {
      await table.image.decode();
      table.needsUpdate = true;
    }
  }

  override prepare({ width, height }: ScreenFrame, source: THREE.Texture): void {
    this.#from.value = source;
    this.#width = width;
    this.#height = height;
  }

  color(): Color {
    return this.#node.getTextureNode() as unknown as Color;
  }

  override dispose(): void {
    this.#from.value = emptyTexture();
    this.#node.dispose();
  }
}
