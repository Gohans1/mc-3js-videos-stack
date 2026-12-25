const TEXEL = 4;
const ROW = 256;

export class ReadBack {
  readonly #free: GPUBuffer[] = [];
  #closed = false;

  constructor(readonly device: GPUDevice) {}

  async read(texture: GPUTexture, width: number, height: number): Promise<Uint8Array> {
    const { device } = this;
    const tight = width * TEXEL;
    const bytesPerRow = Math.ceil(tight / ROW) * ROW;
    const buffer = this.#take(bytesPerRow * height);
    const encoder = device.createCommandEncoder({ label: "read picture" });
    encoder.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
    device.queue.submit([encoder.finish()]);
    await buffer.mapAsync(GPUMapMode.READ);
    const mapped = new Uint8Array(buffer.getMappedRange());
    const bytes = new Uint8Array(tight * height);
    if (tight === bytesPerRow) bytes.set(mapped);
    else
      for (let row = 0; row < height; row++)
        bytes.set(mapped.subarray(row * bytesPerRow, row * bytesPerRow + tight), row * tight);
    buffer.unmap();
    if (this.#closed) buffer.destroy();
    else this.#free.push(buffer);
    return bytes;
  }

  #take(size: number): GPUBuffer {
    for (let buffer = this.#free.pop(); buffer; buffer = this.#free.pop()) {
      if (buffer.size === size) return buffer;
      buffer.destroy();
    }
    return this.device.createBuffer({
      label: "picture read-back",
      size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
  }

  dispose(): void {
    this.#closed = true;
    for (const buffer of this.#free.splice(0)) buffer.destroy();
  }
}
