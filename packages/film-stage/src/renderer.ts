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

const live = new Set<FilmRenderer>();

THREE.RectAreaLightNode.setLTC(RectAreaLightTexturesLib.init());

THREE.setConsoleFunction((type, message, ...params) => {
  console[type](message, ...params);
  if (type === "error")
    for (const renderer of live)
      renderer.gpuErrors.push([message, ...params].map(String).join(" "));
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
  #picture: Picture | null = null;
  #ownPicture: Picture | null = null;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, device: GPUDevice, alpha: boolean) {
    super({ canvas: canvas as HTMLCanvasElement, device, alpha, antialias: false });
    this.device = device;
    live.add(this);
    this.frameAutoUpdate = false;
    this.onDeviceLost = ({ message, reason }) => {
      this.#lost = `WebGPU device lost${reason ? ` (${String(reason)})` : ""}: ${message}`;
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
    this.assertAlive();
    this.updateFrame(0);
    (this as unknown as NodeClock)._nodes.nodeFrame.time = t;
  }

  assertAlive(): void {
    if (this.#lost) throw new WebGpuError(this.#lost);
  }

  async settled(): Promise<void> {
    this.assertAlive();
    await this.device.queue.onSubmittedWorkDone();
    this.assertAlive();
    if (this.gpuErrors.length > 0) throw new WebGpuError(this.gpuErrors.splice(0).join("\n"));
  }

  override render(scene: THREE.Object3D, camera: THREE.Camera): void {
    this.assertAlive();
    super.render(scene, camera);
  }

  override renderObject(...args: Parameters<THREE.WebGPURenderer["renderObject"]>): void {
    const [, scene, , , material] = args;
    const override = scene.overrideMaterial;
    if (override && material.allowOverride)
      withDepthHooks(override, material, () => super.renderObject(...args));
    else super.renderObject(...args);
  }

  override compute(...args: Parameters<THREE.WebGPURenderer["compute"]>) {
    this.assertAlive();
    return super.compute(...args);
  }

  override async dispose(): Promise<void> {
    live.delete(this);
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
