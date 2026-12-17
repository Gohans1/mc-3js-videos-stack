import { createElement } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";

import PropModelPreview from "../../app/objects/PropModelPreview";

const waitFor = async (predicate: () => boolean, timeoutMs = 8000): Promise<void> => {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 16));
  }
  throw new Error("Timed out waiting for condition");
};

const flushUi = () => new Promise<void>((r) => setTimeout(r, 40));

function mountPreview(url: string) {
  const host = document.createElement("div");
  host.style.width = "320px";
  host.style.height = "240px";
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(createElement(PropModelPreview, { url }));
  return {
    host,
    unmount: () => {
      root.unmount();
      host.remove();
    },
  };
}

function instrumentGlAndCanvas() {
  const origKtx2Dispose = KTX2Loader.prototype.dispose;
  const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const origMatDispose = THREE.Material.prototype.dispose;
  const origAdd = HTMLCanvasElement.prototype.addEventListener;
  const origRemove = HTMLCanvasElement.prototype.removeEventListener;
  const origGetExt = WebGL2RenderingContext.prototype.getExtension;

  const wrappedExts = new WeakSet<object>();
  const listenerCounts = new WeakMap<EventTarget, number>();

  const counters = {
    ktx2Disposes: 0,
    geoDisposes: 0,
    matDisposes: 0,
    loseContextCalls: 0,
    contextLostAdded: 0,
    contextLostRemoved: 0,
  };

  KTX2Loader.prototype.dispose = function (...args) {
    counters.ktx2Disposes += 1;
    return origKtx2Dispose.apply(this, args);
  };
  THREE.BufferGeometry.prototype.dispose = function (...args) {
    counters.geoDisposes += 1;
    return origGeoDispose.apply(this, args);
  };
  THREE.Material.prototype.dispose = function (...args) {
    counters.matDisposes += 1;
    return origMatDispose.apply(this, args);
  };
  HTMLCanvasElement.prototype.addEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (type === "webglcontextlost") {
      counters.contextLostAdded += 1;
      listenerCounts.set(this, (listenerCounts.get(this) ?? 0) + 1);
    }
    return origAdd.call(this, type, listener, options);
  };
  HTMLCanvasElement.prototype.removeEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ) {
    if (type === "webglcontextlost") {
      counters.contextLostRemoved += 1;
      listenerCounts.set(this, Math.max(0, (listenerCounts.get(this) ?? 0) - 1));
    }
    return origRemove.call(this, type, listener, options);
  };
  WebGL2RenderingContext.prototype.getExtension = function (name: string) {
    const ext = origGetExt.call(this, name);
    if (name === "WEBGL_lose_context" && ext && typeof ext === "object" && !wrappedExts.has(ext)) {
      wrappedExts.add(ext);
      const loseExt = ext as WEBGL_lose_context;
      const origLose = loseExt.loseContext.bind(loseExt);
      loseExt.loseContext = () => {
        counters.loseContextCalls += 1;
        origLose();
      };
    }
    return ext;
  } as typeof WebGL2RenderingContext.prototype.getExtension;

  return {
    counters,
    activeContextLostListeners: (canvas: HTMLCanvasElement) => listenerCounts.get(canvas) ?? 0,
    reset: () => {
      counters.ktx2Disposes = 0;
      counters.geoDisposes = 0;
      counters.matDisposes = 0;
      counters.loseContextCalls = 0;
      counters.contextLostAdded = 0;
      counters.contextLostRemoved = 0;
    },
    restore: () => {
      KTX2Loader.prototype.dispose = origKtx2Dispose;
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      THREE.Material.prototype.dispose = origMatDispose;
      HTMLCanvasElement.prototype.addEventListener = origAdd;
      HTMLCanvasElement.prototype.removeEventListener = origRemove;
      WebGL2RenderingContext.prototype.getExtension = origGetExt;
    },
  };
}

async function testPropModelPreviewErrorPathsReleaseGlImmediately() {
  const probe = instrumentGlAndCanvas();
  try {
    const invalidMount = mountPreview("/models/invalid.glb");
    try {
      await waitFor(() =>
        (invalidMount.host.textContent ?? "").includes("Could not open this 3D preview."),
      );
      await flushUi();
      const canvas = invalidMount.host.querySelector("canvas")!;
      const gl = canvas.getContext("webgl2");
      const invalidBeforeUnmount = {
        statusText: invalidMount.host.textContent?.trim() ?? "",
        ktx2Disposes: probe.counters.ktx2Disposes,
        loseContextCalls: probe.counters.loseContextCalls,
        activeContextLostListeners: probe.activeContextLostListeners(canvas),
        contextLost: Boolean(gl?.isContextLost()),
      };

      invalidMount.unmount();
      await flushUi();

      const invalidAfterUnmount = {
        ktx2Disposes: probe.counters.ktx2Disposes,
        loseContextCalls: probe.counters.loseContextCalls,
        activeContextLostListeners: probe.activeContextLostListeners(canvas),
      };

      probe.reset();

      const emptyMount = mountPreview("/models/empty.gltf");
      try {
        await waitFor(() =>
          (emptyMount.host.textContent ?? "").includes("Could not open this 3D preview."),
        );
        await flushUi();
        const emptyCanvas = emptyMount.host.querySelector("canvas")!;
        const emptyGl = emptyCanvas.getContext("webgl2");
        const emptyBeforeUnmount = {
          statusText: emptyMount.host.textContent?.trim() ?? "",
          ktx2Disposes: probe.counters.ktx2Disposes,
          loseContextCalls: probe.counters.loseContextCalls,
          activeContextLostListeners: probe.activeContextLostListeners(emptyCanvas),
          contextLost: Boolean(emptyGl?.isContextLost()),
        };

        emptyMount.unmount();
        await flushUi();

        const emptyAfterUnmount = {
          ktx2Disposes: probe.counters.ktx2Disposes,
          loseContextCalls: probe.counters.loseContextCalls,
          activeContextLostListeners: probe.activeContextLostListeners(emptyCanvas),
        };

        return {
          invalidBeforeUnmount,
          invalidAfterUnmount,
          emptyBeforeUnmount,
          emptyAfterUnmount,
        };
      } finally {
        emptyMount.unmount();
      }
    } finally {
      invalidMount.unmount();
    }
  } finally {
    probe.restore();
  }
}

async function testPropModelPreviewWebglContextLostCleanup() {
  const probe = instrumentGlAndCanvas();
  const validMount = mountPreview("/models/valid.gltf");
  try {
    await waitFor(() => {
      const c = validMount.host.querySelector("canvas");
      return (
        c !== null && c.tabIndex === 0 && validMount.host.querySelector('p[role="status"]') === null
      );
    });
    await flushUi();
    const canvas = validMount.host.querySelector("canvas")!;
    const gl = canvas.getContext("webgl2");
    const readyContextAlive = Boolean(gl && !gl.isContextLost());
    const listenersWhileReady = probe.activeContextLostListeners(canvas);

    const lostEvent = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lostEvent);
    await waitFor(() => validMount.host.querySelector('p[role="status"]') !== null);
    await flushUi();

    const afterLost = {
      defaultPrevented: lostEvent.defaultPrevented,
      statusText: validMount.host.querySelector('p[role="status"]')?.textContent?.trim() ?? "",
      ktx2Disposes: probe.counters.ktx2Disposes,
      loseContextCalls: probe.counters.loseContextCalls,
      geoDisposes: probe.counters.geoDisposes,
      matDisposes: probe.counters.matDisposes,
      activeContextLostListeners: probe.activeContextLostListeners(canvas),
    };

    validMount.unmount();
    await flushUi();

    const afterUnmount = {
      ktx2Disposes: probe.counters.ktx2Disposes,
      loseContextCalls: probe.counters.loseContextCalls,
      geoDisposes: probe.counters.geoDisposes,
      matDisposes: probe.counters.matDisposes,
      activeContextLostListeners: probe.activeContextLostListeners(canvas),
    };

    const staleEvent = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(staleEvent);

    return {
      readyContextAlive,
      listenersWhileReady,
      afterLost,
      afterUnmount,
      staleDefaultPrevented: staleEvent.defaultPrevented,
    };
  } finally {
    validMount.unmount();
    probe.restore();
  }
}

Object.assign(window, {
  testPropModelPreviewErrorPathsReleaseGlImmediately,
  testPropModelPreviewWebglContextLostCleanup,
});
