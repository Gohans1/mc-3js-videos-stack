import { createElement } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";

import { OpenFilmPreview } from "../../app/openfilm/Preview";
import type { Recipe } from "../../app/openfilm/state";

const waitFor = async (predicate: () => boolean, timeoutMs = 8000): Promise<void> => {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 16));
  }
  throw new Error("Timed out waiting for condition");
};

const flushUi = () => new Promise<void>((r) => setTimeout(r, 40));

function instrumentOpenFilmGl() {
  const origGeoDispose = THREE.BufferGeometry.prototype.dispose;
  const origMatDispose = THREE.Material.prototype.dispose;
  const origTexDispose = THREE.Texture.prototype.dispose;
  const origAdd = HTMLCanvasElement.prototype.addEventListener;
  const origRemove = HTMLCanvasElement.prototype.removeEventListener;
  const origGetExt = WebGL2RenderingContext.prototype.getExtension;

  const wrappedExts = new WeakSet<object>();
  const listenerCounts = new WeakMap<EventTarget, number>();

  const counters = {
    geoDisposes: 0,
    matDisposes: 0,
    texDisposes: 0,
    loseContextCalls: 0,
  };

  THREE.BufferGeometry.prototype.dispose = function (...args) {
    counters.geoDisposes += 1;
    return origGeoDispose.apply(this, args);
  };
  THREE.Material.prototype.dispose = function (...args) {
    counters.matDisposes += 1;
    return origMatDispose.apply(this, args);
  };
  THREE.Texture.prototype.dispose = function (...args) {
    counters.texDisposes += 1;
    return origTexDispose.apply(this, args);
  };
  HTMLCanvasElement.prototype.addEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (type === "webglcontextlost") {
      listenerCounts.set(this, (listenerCounts.get(this) ?? 0) + 1);
    }
    return origAdd.call(this, type, listener, options);
  };
  HTMLCanvasElement.prototype.removeEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (type === "webglcontextlost") {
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
    restore: () => {
      THREE.BufferGeometry.prototype.dispose = origGeoDispose;
      THREE.Material.prototype.dispose = origMatDispose;
      THREE.Texture.prototype.dispose = origTexDispose;
      HTMLCanvasElement.prototype.addEventListener = origAdd;
      HTMLCanvasElement.prototype.removeEventListener = origRemove;
      WebGL2RenderingContext.prototype.getExtension = origGetExt;
    },
  };
}

function mountOpenFilm(recipe: Recipe, props: Record<string, unknown> = {}) {
  const host = document.createElement("div");
  host.style.width = "320px";
  host.style.height = "180px";
  document.body.appendChild(host);
  const root = createRoot(host);
  root.render(createElement(OpenFilmPreview, { recipe, props }));
  return {
    host,
    rerender: (nextRecipe: Recipe, nextProps: Record<string, unknown>) => {
      root.render(createElement(OpenFilmPreview, { recipe: nextRecipe, props: nextProps }));
    },
    unmount: () => {
      root.unmount();
      host.remove();
    },
  };
}

async function testOpenFilmSyncUnmountWhileInflight() {
  const probe = instrumentOpenFilmGl();
  const unhandled: string[] = [];
  const onRejection = (ev: PromiseRejectionEvent) => {
    unhandled.push(String(ev.reason));
  };
  window.addEventListener("unhandledrejection", onRejection);
  const recipe: Recipe = {
    id: "page/wave14-slow",
    title: "Wave14 Slow Page",
    cat: "overlay",
    group: "basic",
    about: "test",
    render: "page",
    path: "wave14-slow.html",
    durationMs: 2000,
  };
  const mounted = mountOpenFilm(recipe);
  try {
    await waitFor(() => {
      const c = mounted.host.querySelector("canvas");
      const iframe = document.querySelector("iframe[src*='wave14-slow.html']");
      return c !== null && iframe !== null;
    });
    await fetch("/_wave14/wait-slow-request");
    const canvas = mounted.host.querySelector("canvas")!;
    const gl = canvas.getContext("webgl2");
    const aliveBeforeUnmount = Boolean(gl && !gl.isContextLost());
    const listenersBeforeUnmount = probe.activeContextLostListeners(canvas);

    mounted.unmount();
    const immediatelyAfterUnmount = {
      contextLost: Boolean(gl?.isContextLost()),
      loseContextCalls: probe.counters.loseContextCalls,
      texDisposes: probe.counters.texDisposes,
      matDisposes: probe.counters.matDisposes,
      geoDisposes: probe.counters.geoDisposes,
      activeContextLostListeners: probe.activeContextLostListeners(canvas),
    };

    await fetch("/_wave14/release-slow", { method: "POST" });
    await waitFor(() => document.querySelectorAll("iframe[src*='wave14-slow.html']").length === 0);
    await flushUi();

    const afterSlowResponseSettled = {
      loseContextCalls: probe.counters.loseContextCalls,
      texDisposes: probe.counters.texDisposes,
      matDisposes: probe.counters.matDisposes,
      geoDisposes: probe.counters.geoDisposes,
      remainingIframes: document.querySelectorAll("iframe[src*='wave14-slow.html']").length,
      unhandledCount: unhandled.length,
    };

    return {
      aliveBeforeUnmount,
      listenersBeforeUnmount,
      immediatelyAfterUnmount,
      afterSlowResponseSettled,
    };
  } finally {
    window.removeEventListener("unhandledrejection", onRejection);
    mounted.unmount();
    probe.restore();
  }
}

async function testOpenFilmSyncInitThrowCleansUpRenderer() {
  const probe = instrumentOpenFilmGl();
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  let createdCanvas: HTMLCanvasElement | null = null;
  let injectedThrow = false;
  const recordCanvas = (canvas: HTMLCanvasElement) => {
    createdCanvas = canvas;
  };

  HTMLCanvasElement.prototype.getContext = function (
    type: string,
    ...rest: unknown[]
  ): RenderingContext | null {
    if (type === "webgl2" || type === "webgl") {
      recordCanvas(this);
    }
    if (type === "2d" && createdCanvas !== null && !injectedThrow) {
      injectedThrow = true;
      throw new Error("Simulated OpenFilm layers init failure");
    }
    return (origGetContext as (...a: unknown[]) => RenderingContext | null).call(
      this,
      type,
      ...rest,
    );
  } as typeof HTMLCanvasElement.prototype.getContext;

  const recipe: Recipe = {
    id: "shader/wave14-init-throw",
    title: "Wave14 Init Throw",
    cat: "transition",
    group: "basic",
    about: "test",
    render: "shader",
    durationMs: 1000,
  };

  const mounted = mountOpenFilm(recipe);
  try {
    await waitFor(() => mounted.host.querySelector('figcaption[role="alert"]') !== null);
    await flushUi();
    const gl = createdCanvas
      ? (origGetContext.call(createdCanvas, "webgl2") as WebGL2RenderingContext | null)
      : null;
    const beforeUnmount = {
      injectedThrow,
      alertText: mounted.host.querySelector('figcaption[role="alert"]')?.textContent?.trim() ?? "",
      contextLost: Boolean(gl?.isContextLost()),
      loseContextCalls: probe.counters.loseContextCalls,
      activeContextLostListeners: createdCanvas
        ? probe.activeContextLostListeners(createdCanvas)
        : -1,
    };

    mounted.unmount();
    await flushUi();

    const afterUnmount = {
      loseContextCalls: probe.counters.loseContextCalls,
      activeContextLostListeners: createdCanvas
        ? probe.activeContextLostListeners(createdCanvas)
        : -1,
    };

    return { beforeUnmount, afterUnmount };
  } finally {
    HTMLCanvasElement.prototype.getContext = origGetContext;
    mounted.unmount();
    probe.restore();
  }
}

async function testOpenFilmWebglContextLostCleanup() {
  const probe = instrumentOpenFilmGl();
  const recipe: Recipe = {
    id: "shader/wave14-context-lost",
    title: "Wave14 Context Lost",
    cat: "transition",
    group: "basic",
    about: "test",
    render: "shader",
    durationMs: 1000,
  };
  const mounted = mountOpenFilm(recipe, { intensity: 0.25 });
  try {
    await waitFor(() => mounted.host.querySelector("canvas") !== null);
    await flushUi();
    const canvas = mounted.host.querySelector("canvas")!;
    const gl = canvas.getContext("webgl2");
    const readyContextAlive = Boolean(gl && !gl.isContextLost());
    const listenersWhileReady = probe.activeContextLostListeners(canvas);

    const lostEvent = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(lostEvent);
    await waitFor(() => mounted.host.querySelector('figcaption[role="alert"]') !== null);
    await flushUi();

    const afterLost = {
      defaultPrevented: lostEvent.defaultPrevented,
      alertText: mounted.host.querySelector('figcaption[role="alert"]')?.textContent?.trim() ?? "",
      loseContextCalls: probe.counters.loseContextCalls,
      texDisposes: probe.counters.texDisposes,
      matDisposes: probe.counters.matDisposes,
      geoDisposes: probe.counters.geoDisposes,
      activeContextLostListeners: probe.activeContextLostListeners(canvas),
    };

    mounted.rerender(recipe, { intensity: 0.85 });
    await flushUi();
    const alertAfterPropChange =
      mounted.host.querySelector('figcaption[role="alert"]')?.textContent?.trim() ?? "";

    mounted.unmount();
    await flushUi();

    const afterUnmount = {
      loseContextCalls: probe.counters.loseContextCalls,
      texDisposes: probe.counters.texDisposes,
      matDisposes: probe.counters.matDisposes,
      geoDisposes: probe.counters.geoDisposes,
      activeContextLostListeners: probe.activeContextLostListeners(canvas),
    };

    const staleEvent = new Event("webglcontextlost", { cancelable: true });
    canvas.dispatchEvent(staleEvent);

    return {
      readyContextAlive,
      listenersWhileReady,
      afterLost,
      alertAfterPropChange,
      afterUnmount,
      staleDefaultPrevented: staleEvent.defaultPrevented,
    };
  } finally {
    mounted.unmount();
    probe.restore();
  }
}

Object.assign(window, {
  testOpenFilmSyncUnmountWhileInflight,
  testOpenFilmSyncInitThrowCleansUpRenderer,
  testOpenFilmWebglContextLostCleanup,
});
