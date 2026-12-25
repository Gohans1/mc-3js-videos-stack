interface Call {
  on: object;
  name: string;
  args: unknown[];
  out: object | null;
}

const RETURNS = new Set([
  "createCommandEncoder",
  "createRenderBundleEncoder",
  "beginRenderPass",
  "beginComputePass",
  "finish",
]);
const DRAWS = /^(draw|dispatch)/;

const isPlain = (value: object) => Object.prototype.toString.call(value) === "[object Object]";

export class CommandTape {
  readonly #calls: Call[] = [];
  readonly #real = new Map<object, unknown>();
  readonly #shown = new Map<GPUCanvasContext, GPUTexture>();
  readonly #scratch: GPUTexture[] = [];
  readonly #played = Promise.withResolvers<void>();

  constructor(readonly device: GPUDevice) {}

  standIn(): object {
    const stand: object = new Proxy(
      {},
      {
        get: (_target, name) =>
          typeof name === "string" && name !== "then"
            ? (...args: unknown[]) => this.#note(stand, name, args)
            : undefined,
      },
    );
    this.#real.set(stand, undefined);
    return stand;
  }

  settle(stand: object, real: unknown): void {
    this.#real.set(stand, real);
  }

  record(draw: () => void): void {
    const undo: (() => void)[] = [];
    const replace = (owner: object, name: string, value: unknown) => {
      const before = Object.getOwnPropertyDescriptor(owner, name);
      Object.defineProperty(owner, name, { value, configurable: true, writable: true });
      undo.push(() => {
        if (before) Object.defineProperty(owner, name, before);
        else delete (owner as Record<string, unknown>)[name];
      });
    };
    const note = this.#note.bind(this);
    const { device } = this;
    replace(device, "queue", this.#queue(device.queue));
    for (const name of ["createCommandEncoder", "createRenderBundleEncoder"])
      replace(device, name, (...args: unknown[]) => note(device, name, args));
    for (const kind of [GPUBuffer, GPUTexture, GPUQuerySet])
      replace(kind.prototype, "destroy", function (this: object) {
        note(this, "destroy", []);
      });
    const played = this.#played.promise;
    replace(
      GPUBuffer.prototype,
      "mapAsync",
      function (this: GPUBuffer, ...args: Parameters<GPUBuffer["mapAsync"]>) {
        return played.then(() => this.mapAsync(...args));
      },
    );
    const canvasTexture = this.#canvasTexture.bind(this);
    replace(GPUCanvasContext.prototype, "getCurrentTexture", function (this: GPUCanvasContext) {
      return canvasTexture(this);
    });
    try {
      draw();
    } finally {
      for (const back of undo.reverse()) back();
    }
  }

  play(): void {
    const broken = new Set<object>();
    for (const { on, name, args, out } of this.#calls.splice(0)) {
      const target = this.#resolved(on) as Record<string, (...args: unknown[]) => unknown>;
      const given = args.map((arg) => this.#resolved(arg));
      if (name === "setPipeline") {
        if (given[0] === undefined) broken.add(on);
        else broken.delete(on);
      }
      if (broken.has(on) && (name === "setPipeline" || DRAWS.test(name))) continue;
      const result = target[name]!(...given);
      if (out) this.#real.set(out, result);
    }
    for (const texture of [...this.#shown.values(), ...this.#scratch]) texture.destroy();
    this.#played.resolve();
  }

  #note(on: object, name: string, args: unknown[]): object | undefined {
    const out = RETURNS.has(name) ? this.standIn() : null;
    this.#calls.push({ on, name, args: args.map((arg) => this.#kept(arg)), out });
    return out ?? undefined;
  }

  #queue(queue: GPUQueue): GPUQueue {
    return new Proxy(queue, {
      get: (_target, name) => {
        const value = queue[name as keyof GPUQueue] as unknown;
        if (typeof value !== "function") return value;
        if (name === "onSubmittedWorkDone") return () => queue.onSubmittedWorkDone();
        if (name === "copyExternalImageToTexture") return this.#copyImage.bind(this, queue);
        return (...args: unknown[]) => this.#note(queue, String(name), args);
      },
    });
  }

  #copyImage(
    queue: GPUQueue,
    source: GPUCopyExternalImageSourceInfo,
    destination: GPUCopyExternalImageDestInfo,
    size: GPUExtent3D,
  ): void {
    const { texture, mipLevel, origin, premultipliedAlpha, colorSpace } = destination;
    const still = this.device.createTexture({
      size,
      format: texture.format,
      usage:
        GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.#scratch.push(still);
    queue.copyExternalImageToTexture(
      source,
      { texture: still, premultipliedAlpha, colorSpace },
      size,
    );
    const encoder = this.#note(this.device, "createCommandEncoder", []) as GPUCommandEncoder;
    encoder.copyTextureToTexture({ texture: still }, { texture, mipLevel, origin }, size);
    this.#note(queue, "submit", [[encoder.finish()]]);
  }

  #canvasTexture(context: GPUCanvasContext): GPUTexture {
    const made = this.#shown.get(context);
    if (made) return made;
    const { device, format, usage } = context.getConfiguration()!;
    const { width, height } = context.canvas;
    const texture = device.createTexture({ size: [width, height], format, usage });
    this.#shown.set(context, texture);
    return texture;
  }

  #kept(value: unknown): unknown {
    return this.#rebuilt(value, (leaf) => {
      if (leaf instanceof ArrayBuffer) return leaf.slice(0);
      if (leaf instanceof DataView)
        return new DataView(leaf.buffer.slice(leaf.byteOffset, leaf.byteOffset + leaf.byteLength));
      return ArrayBuffer.isView(leaf) ? (leaf as Uint8Array).slice() : leaf;
    });
  }

  #resolved(value: unknown): unknown {
    return this.#rebuilt(value, (leaf) => (this.#real.has(leaf) ? this.#real.get(leaf) : leaf));
  }

  #rebuilt(value: unknown, change: (leaf: object) => unknown): unknown {
    if (typeof value !== "object" || value === null) return value;
    if (this.#real.has(value)) return change(value);
    if (Array.isArray(value)) return value.map((item) => this.#rebuilt(item, change));
    if (!isPlain(value)) return change(value);
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, this.#rebuilt(item, change)]),
    );
  }
}
