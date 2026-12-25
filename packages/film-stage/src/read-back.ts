import { Fn, instancedArray, instanceIndex, int, ivec2, packUnorm4x8 } from "three/tsl";
import * as THREE from "three/webgpu";

import type { FilmRenderer } from "./renderer.ts";

export class ReadBack {
  readonly #size: number;
  readonly #words: ReturnType<typeof instancedArray>;
  readonly #pack: THREE.ComputeNode;
  readonly #free: THREE.ReadbackBuffer[] = [];
  #closed = false;

  constructor(
    readonly renderer: FilmRenderer,
    picture: THREE.TextureNode,
    readonly width: number,
    readonly height: number,
  ) {
    const pixels = width * height;
    this.#size = pixels * 4;
    const words = instancedArray(pixels, "uint");
    this.#words = words;
    this.#pack = Fn(() => {
      const index = int(instanceIndex);
      const cell = ivec2(index.mod(width), index.div(width));
      words.element(instanceIndex).assign(packUnorm4x8(picture.load(cell)) as never);
    })().compute(pixels);
    this.#pack.name = "read picture";
  }

  async read(): Promise<Uint8Array> {
    const { renderer } = this;
    renderer.compute(this.#pack);
    const buffer = this.#free.pop() ?? new THREE.ReadbackBuffer(this.#size);
    await renderer.getArrayBufferAsync(this.#words.value, buffer);
    const bytes = new Uint8Array(buffer.buffer!).slice();
    buffer.release();
    if (this.#closed) buffer.dispose();
    else this.#free.push(buffer);
    return bytes;
  }

  dispose(): void {
    this.#closed = true;
    for (const buffer of this.#free.splice(0)) buffer.dispose();
    this.#pack.dispose();
    this.#words.value.dispose();
  }
}
