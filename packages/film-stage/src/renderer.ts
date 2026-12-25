import { RectAreaLightTexturesLib } from "three/addons/lights/RectAreaLightTexturesLib.js";
import * as THREE from "three/webgpu";

import { withDepthHooks } from "./material-hooks.ts";
import { Picture } from "./picture.ts";

export interface FilmRendererOptions {
  alpha?: boolean;
  powerPreference?: GPUPowerPreference;
  pixelRatio?: number;
  shadowMap?: boolean;
  toneMappingExposure?: number;
}

export class WebGpuError extends Error {
  override name = "WebGpuError";
}

interface NodeClock {
  _nodes: { nodeFrame: { time: number; frameId: number } };
}

let drawing: FilmRenderer | null = null;

THREE.RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());

THREE.setConsoleFunction((type, message, ...params) => {
  console[type](message, ...params);
  if (type === "error") drawing?.gpuErrors.push([message, ...params].map(String).join(" "));
});

const limitNames = (limits: GPUSupportedLimits) =>
  Object.keys(Object.getPrototypeOf(limits) as object).filter(
    (name) => typeof (limits as unknown as Record<string, unknown>)[name] === "number",
  );

export async function requestFilmDevice(
  powerPreference: GPUPowerPreference = "high-performance",
): Promise<GPUDevice> {
  if (!globalThis.navigator?.gpu)
    throw new WebGpuError(
      "WebGPU is missing: navigator.gpu is undefined. Open the page over https or localhost in Chrome 158 or newer; headless flags are in docs/port/webgpu-guide.md",
    );
  const adapter = await navigator.gpu.requestAdapter({ powerPreference });
  if (!adapter)
    throw new WebGpuError(
      "WebGPU has no adapter: the browser found no usable GPU. Headless flags that give one are in docs/port/webgpu-guide.md",
    );
  if (adapter.info.isFallbackAdapter)
    console.warn(
      "WebGPU runs on a software adapter: pictures are right but very slow. Headless flags for the real GPU are in docs/port/webgpu-guide.md",
    );
  const requiredLimits: Record<string, number> = {};
  for (const name of limitNames(adapter.limits))
    requiredLimits[name] = (adapter.limits as unknown as Record<string, number>)[name]!;
  try {
    return await adapter.requestDevice({
      requiredFeatures: [...adapter.features] as GPUFeatureName[],
      requiredLimits,
    });
  } catch (cause) {
    throw new WebGpuError(`WebGPU adapter refused a device: ${String(cause)}`, { cause });
  }
}

export class FilmRenderer extends THREE.WebGPURenderer {
  readonly device: GPUDevice;
  readonly gpuErrors: string[] = [];
  #lost: string | null = null;
  #held: string | null = null;
  #picture: Picture | null = null;
  #ownPicture: Picture | null = null;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, device: GPUDevice, alpha: boolean) {
    super({ canvas: canvas as HTMLCanvasElement, device, alpha, antialias: false });
    this.device = device;
    this.frameAutoUpdate = false;
    void device.lost.then(({ message, reason }) => {
      this.#lost = `WebGPU device lost (${reason}): ${message}`;
    });
    const popErrorScope = device.popErrorScope.bind(device);
    device.popErrorScope = async () => {
      const error = await popErrorScope();
      if (error) this.gpuErrors.push(`${error.constructor.name}: ${error.message}`);
      return error;
    };
    this.onError = (info: unknown) => {
      const { type, message } = info as { type?: string; message?: string };
      this.gpuErrors.push(`${type ?? "GPUError"}: ${message ?? String(info)}`);
    };
  }

  get picture(): Picture {
    if (this.#picture) return this.#picture;
    const size = this.getDrawingBufferSize(new THREE.Vector2());
    this.#ownPicture ??= new Picture(this, size.x, size.y);
    this.#ownPicture.setSize(size.x, size.y);
    return this.#ownPicture;
  }

  drawInto<T>(picture: Picture, draw: () => T): T {
    const before = this.#picture;
    this.#picture = picture;
    try {
      return draw();
    } finally {
      this.#picture = before;
    }
  }

  beginFrame(t: number): void {
    this.assertSound();
    this.updateFrame(0);
    (this as unknown as NodeClock)._nodes.nodeFrame.time = t;
  }

  assertAlive(): void {
    if (this.#lost) throw new WebGpuError(this.#lost);
    if (this.#held) throw new WebGpuError(this.#held);
  }

  assertSound(): void {
    this.assertAlive();
    if (this.gpuErrors.length > 0) throw new WebGpuError(this.gpuErrors.splice(0).join("\n"));
  }

  async hold<T>(reason: string, work: () => Promise<T>): Promise<T> {
    this.#held = reason;
    try {
      return await work();
    } finally {
      this.#held = null;
    }
  }

  #draw<T>(run: () => T): T {
    this.assertAlive();
    const before = drawing;
    drawing = this;
    try {
      return run();
    } finally {
      drawing = before;
    }
  }

  async settled(): Promise<void> {
    this.assertAlive();
    await this.device.queue.onSubmittedWorkDone();
    this.assertSound();
  }

  override render(scene: THREE.Object3D, camera: THREE.Camera): void {
    this.#draw(() => super.render(scene, camera));
  }

  override renderObject(...args: Parameters<THREE.WebGPURenderer["renderObject"]>): void {
    const [, scene, , , material] = args;
    const override = scene.overrideMaterial;
    if (override && material.allowOverride)
      withDepthHooks(override, material, () => super.renderObject(...args));
    else super.renderObject(...args);
  }

  override compute(...args: Parameters<THREE.WebGPURenderer["compute"]>) {
    return this.#draw(() => super.compute(...args));
  }

  override async dispose(): Promise<void> {
    this.#ownPicture?.dispose();
    await super.dispose();
    this.device.destroy();
  }
}

export async function createFilmRenderer(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  width: number,
  height: number,
  opts: FilmRendererOptions = {},
): Promise<FilmRenderer> {
  const device = await requestFilmDevice(opts.powerPreference);
  const renderer = new FilmRenderer(canvas, device, opts.alpha ?? false);
  await renderer.init();
  if (!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend)
    throw new WebGpuError(`Expected the WebGPU backend, got ${renderer.backend.constructor.name}`);
  if (opts.pixelRatio !== undefined) renderer.setPixelRatio(opts.pixelRatio);
  renderer.setSize(width, height, false);
  renderer.shadowMap.enabled = opts.shadowMap ?? true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;
  if (opts.toneMappingExposure !== undefined)
    renderer.toneMappingExposure = opts.toneMappingExposure;
  return renderer;
}
