import type { Draw } from "film/scene";
import * as THREE from "three";

import { S } from "../../app/core/state";
import { set } from "../../app/core/store";
import { withOpenFilm } from "../../app/openfilm/render";
import { buildFinal, disposeFinal, setFinal } from "../../app/picture/render";
import { disposeScopesGpu, measureScopes } from "../../app/picture/scopes";

type BuildHook = (
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
  draft: boolean,
) => unknown;

declare global {
  interface Window {
    __wave5BuildScene?: BuildHook;
  }
}

const deferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flushMicrotasks = async (turns = 8) => {
  for (let i = 0; i < turns; i++) await Promise.resolve();
};

const makeTrackedDraw = (canvas: HTMLCanvasElement, w: number, h: number, order: string[]) => {
  const renderer = new THREE.WebGLRenderer({ canvas, preserveDrawingBuffer: true });
  renderer.setSize(w, h, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 100);
  camera.position.z = 3;
  const origDispose = renderer.dispose.bind(renderer);
  renderer.dispose = () => {
    order.push("renderer.dispose");
    origDispose();
  };
  const origForceContextLoss = renderer.forceContextLoss.bind(renderer);
  renderer.forceContextLoss = () => {
    order.push("forceContextLoss");
    origForceContextLoss();
  };
  const base = Object.assign(
    () => {
      renderer.render(scene, camera);
    },
    {
      dispose: () => {
        order.push("dispose");
      },
      disposeTransitions: () => {
        order.push("disposeTransitions");
      },
      tools: {
        scene,
        camera,
        renderer,
        free: {
          on: false,
          fov: 50,
          p: new THREE.Vector3(),
          l: new THREE.Vector3(),
        },
      },
    },
  );
  const wrapped = withOpenFilm(base as unknown as Draw, { items: [] }, [], () => false);
  const origOpenFilmDispose = wrapped.disposeOpenFilm.bind(wrapped);
  wrapped.disposeOpenFilm = () => {
    order.push("disposeOpenFilm");
    origOpenFilmDispose();
  };
  return { draw: wrapped, gl: renderer.getContext() };
};

const setupFinalHost = () => {
  const host = document.createElement("div");
  const canvas = document.createElement("canvas");
  canvas.hidden = true;
  host.appendChild(canvas);
  document.body.appendChild(host);
  S.el = {
    ...S.el,
    final: canvas,
    shutter: document.createElement("canvas"),
    canvas: document.createElement("canvas"),
  } as typeof S.el;
  S.tools = {
    free: { on: false, fov: 50, p: new THREE.Vector3(), l: new THREE.Vector3() },
  } as unknown as typeof S.tools;
  set({ final: false, filmView: "m", free: false, loading: "" });
  return host;
};

Object.assign(window, {
  async testReleaseFinalDrawOpenFilmAndTransitions() {
    const host = setupFinalHost();
    try {
      const toggleOrder: string[] = [];
      let toggleGl: WebGLRenderingContextBase | null = null;
      window.__wave5BuildScene = (canvas, w, h) => {
        const built = makeTrackedDraw(canvas, Math.min(w, 64), Math.min(h, 64), toggleOrder);
        toggleGl = built.gl;
        return built.draw;
      };
      await setFinal(true);
      await setFinal(false);

      const splitOrder: string[] = [];
      window.__wave5BuildScene = (canvas, w, h) =>
        makeTrackedDraw(canvas, Math.min(w, 64), Math.min(h, 64), splitOrder).draw;
      set({ free: true, filmView: "split", final: false });
      await buildFinal();
      set({ free: false });

      const cancelOrder: string[] = [];
      const entered = deferred();
      const gate = deferred();
      window.__wave5BuildScene = async (canvas, w, h) => {
        entered.resolve();
        await gate.promise;
        return makeTrackedDraw(canvas, Math.min(w, 64), Math.min(h, 64), cancelOrder).draw;
      };
      const pending = buildFinal();
      await entered.promise;
      disposeFinal();
      gate.resolve();
      let cancelled = false;
      try {
        await pending;
      } catch (err) {
        cancelled = err instanceof Error && err.name === "AbortError";
      }

      return {
        toggleOrder,
        toggleContextLost: Boolean(toggleGl && (toggleGl as WebGLRenderingContextBase).isContextLost()),
        splitOrder,
        cancelOrder,
        cancelled,
      };
    } finally {
      disposeFinal();
      set({ free: false, filmView: "m", final: false, loading: "" });
      host.remove();
    }
  },

  async testScopesRunIdOwnership() {
    const g = globalThis as Record<string, unknown>;
    const savedMapMode = g.GPUMapMode;
    const savedTexUsage = g.GPUTextureUsage;
    const savedBufUsage = g.GPUBufferUsage;
    const savedGpuDesc = Object.getOwnPropertyDescriptor(navigator, "gpu");
    const origCreateImageBitmap = globalThis.createImageBitmap;

    if (!g.GPUMapMode) g.GPUMapMode = { READ: 1 };
    if (!g.GPUTextureUsage)
      g.GPUTextureUsage = { COPY_DST: 1, COPY_SRC: 2, RENDER_ATTACHMENT: 4 };
    if (!g.GPUBufferUsage) g.GPUBufferUsage = { COPY_DST: 1, MAP_READ: 2 };

    type DeviceStats = {
      activeMaps: number;
      totalMaps: number;
      concurrentMapErrors: number;
      destroyed: boolean;
      firstMapEntered: ReturnType<typeof deferred>;
      firstMapGate: ReturnType<typeof deferred>;
      secondMapDone: ReturnType<typeof deferred>;
    };

    const devices: DeviceStats[] = [];
    const deviceWaiters = new Map<number, (stats: DeviceStats) => void>();
    const waitForDevice = (index: number) =>
      devices[index]
        ? Promise.resolve(devices[index]!)
        : new Promise<DeviceStats>((res) => {
            deviceWaiters.set(index, res);
          });
    const fakeGpu = {
      requestAdapter: async () => ({
        requestDevice: async () => {
          const stats: DeviceStats = {
            activeMaps: 0,
            totalMaps: 0,
            concurrentMapErrors: 0,
            destroyed: false,
            firstMapEntered: deferred(),
            firstMapGate: deferred(),
            secondMapDone: deferred(),
          };
          const idx = devices.length;
          devices.push(stats);
          const waiter = deviceWaiters.get(idx);
          if (waiter) {
            deviceWaiters.delete(idx);
            waiter(stats);
          }
          const data = new ArrayBuffer(256 * 144 * 4);
          return {
            lost: new Promise(() => {}),
            queue: {
              copyExternalImageToTexture: () => {},
              submit: () => {},
            },
            createTexture: () => ({ destroy: () => {} }),
            createCommandEncoder: () => ({
              copyTextureToBuffer: () => {},
              finish: () => ({}),
            }),
            createBuffer: () => ({
              mapAsync: async () => {
                stats.totalMaps++;
                if (stats.activeMaps > 0) {
                  stats.concurrentMapErrors++;
                  throw new DOMException("Buffer already has a pending map", "OperationError");
                }
                stats.activeMaps++;
                const callNum = stats.totalMaps;
                if (callNum === 1) {
                  stats.firstMapEntered.resolve();
                  await stats.firstMapGate.promise;
                }
              },
              getMappedRange: () => data,
              unmap: () => {
                stats.activeMaps = Math.max(0, stats.activeMaps - 1);
                if (stats.totalMaps >= 2) stats.secondMapDone.resolve();
              },
              destroy: () => {
                stats.activeMaps = 0;
              },
            }),
            destroy: () => {
              stats.destroyed = true;
            },
          };
        },
      }),
    };

    let bitmapsCreated = 0;
    let bitmapsClosed = 0;
    const bitmapWaiters = new Map<number, () => void>();
    const waitForBitmapCount = (target: number) =>
      bitmapsCreated >= target
        ? Promise.resolve()
        : new Promise<void>((res) => {
            bitmapWaiters.set(target, res);
          });

    globalThis.createImageBitmap = (async (...args: Parameters<typeof origCreateImageBitmap>) => {
      const bmp = await origCreateImageBitmap(...args);
      const origClose = bmp.close.bind(bmp);
      let closed = false;
      bmp.close = () => {
        if (!closed) {
          closed = true;
          bitmapsClosed++;
        }
        origClose();
      };
      bitmapsCreated++;
      const waiter = bitmapWaiters.get(bitmapsCreated);
      if (waiter) {
        bitmapWaiters.delete(bitmapsCreated);
        waiter();
      }
      return bmp;
    }) as typeof origCreateImageBitmap;

    Object.defineProperty(navigator, "gpu", {
      configurable: true,
      value: fakeGpu,
    });

    const src = document.createElement("canvas");
    src.width = 32;
    src.height = 32;
    src.getContext("2d")!.fillRect(0, 0, 32, 32);
    const scopesEl = document.createElement("div");
    scopesEl.hidden = false;
    const parade = document.createElement("canvas");
    const wave = document.createElement("canvas");
    const vector = document.createElement("canvas");
    S.el = { ...S.el, scopes: scopesEl, parade, wave, vector } as typeof S.el;
    S.playing = false;
    S.scrubbing = false;
    set({ scopes: true });

    try {
      disposeScopesGpu();

      measureScopes(src);
      await waitForBitmapCount(1);
      const d0 = await waitForDevice(0);
      await d0.firstMapEntered.promise;

      disposeScopesGpu();

      measureScopes(src);
      await waitForBitmapCount(2);
      const d1 = await waitForDevice(1);
      await d1.firstMapEntered.promise;

      measureScopes(src);
      await waitForBitmapCount(3);
      await flushMicrotasks();

      d0.firstMapGate.resolve();
      await flushMicrotasks();

      const afterStaleResumeWithQueued = {
        d2ActiveMaps: d1.activeMaps,
        d2TotalMaps: d1.totalMaps,
        d2ConcurrentErrors: d1.concurrentMapErrors,
      };

      d1.firstMapGate.resolve();
      await d1.secondMapDone.promise;
      await flushMicrotasks();
      const afterD2Finished = {
        d2TotalMaps: d1.totalMaps,
        d2ConcurrentErrors: d1.concurrentMapErrors,
      };

      disposeScopesGpu();

      measureScopes(src);
      await waitForBitmapCount(4);
      const d2 = await waitForDevice(2);
      await d2.firstMapEntered.promise;

      disposeScopesGpu();

      measureScopes(src);
      await waitForBitmapCount(5);
      const d3 = await waitForDevice(3);
      await d3.firstMapEntered.promise;

      d2.firstMapGate.resolve();
      await flushMicrotasks();

      measureScopes(src);
      await waitForBitmapCount(6);
      await flushMicrotasks();

      const afterStaleFinallyClobberCheck = {
        d4ActiveMaps: d3.activeMaps,
        d4TotalMaps: d3.totalMaps,
        d4ConcurrentErrors: d3.concurrentMapErrors,
      };

      d3.firstMapGate.resolve();
      await d3.secondMapDone.promise;
      await flushMicrotasks();

      const afterD4Finished = {
        d4TotalMaps: d3.totalMaps,
        d4ConcurrentErrors: d3.concurrentMapErrors,
      };

      disposeScopesGpu();
      await flushMicrotasks();

      return {
        afterStaleResumeWithQueued,
        afterD2Finished,
        afterStaleFinallyClobberCheck,
        afterD4Finished,
        bitmapsCreated,
        bitmapsClosed,
      };
    } finally {
      disposeScopesGpu();
      set({ scopes: false });
      globalThis.createImageBitmap = origCreateImageBitmap;
      if (savedGpuDesc) Object.defineProperty(navigator, "gpu", savedGpuDesc);
      else delete (navigator as unknown as Record<string, unknown>).gpu;
      if (savedMapMode === undefined) delete g.GPUMapMode;
      else g.GPUMapMode = savedMapMode;
      if (savedTexUsage === undefined) delete g.GPUTextureUsage;
      else g.GPUTextureUsage = savedTexUsage;
      if (savedBufUsage === undefined) delete g.GPUBufferUsage;
      else g.GPUBufferUsage = savedBufUsage;
    }
  },
});
