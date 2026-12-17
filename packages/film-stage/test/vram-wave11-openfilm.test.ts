import { describe, expect, mock, test } from "bun:test";
import * as THREE from "three";

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
};

function makeDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let toCanvasImpl: () => Promise<unknown> = async () => makeFakeCanvas(64, 36);

void mock.module("html-to-image", () => ({
  getFontEmbedCSS: async () => "",
  toCanvas: () => toCanvasImpl(),
}));

const { makeFade } = await import("../src/fade");
const { createHighlight } = await import("../src/highlight");
const { makeOpenFilmLayers } = await import("../src/openfilm");
import type { OpenFilmRecipe } from "../src/openfilm";

type FakeCanvas = {
  width: number;
  height: number;
  id: string;
  style: Record<string, string>;
  getContext: () => Record<string, unknown>;
};

function makeFakeCanvas(width = 0, height = 0): FakeCanvas {
  const ctx = {
    globalCompositeOperation: "source-over",
    globalAlpha: 1,
    fillStyle: "",
    drawImage() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    fillRect() {},
    reset() {},
    setTransform() {},
    getTransform: () => ({}),
    setLineDash() {},
    getLineDash: () => [],
    beginPath() {},
  };
  return {
    width,
    height,
    id: "",
    style: { cssText: "" },
    getContext: () => ctx,
  };
}

type FakeIframe = {
  src: string;
  tabIndex: number;
  style: Record<string, string>;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  connected: boolean;
  removeCount: number;
  setAttribute: () => void;
  remove: () => void;
  contentDocument: Record<string, unknown>;
  contentWindow: Record<string, unknown>;
};

function installFakeDom() {
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevLocation = (globalThis as { location?: unknown }).location;
  const prevCssRule = (globalThis as { CSSRule?: unknown }).CSSRule;

  const canvases: FakeCanvas[] = [];
  const iframes: FakeIframe[] = [];
  const attachedIframes = new Set<FakeIframe>();
  const pendingLoads: (() => void)[] = [];
  let autoLoad = false;

  const createFakeIframe = (): FakeIframe => {
    const host = {
      film: { frame() {} },
      getComputedStyle: () =>
        Object.assign([], {
          fontFamily: "sans-serif",
          mixBlendMode: "normal",
          getPropertyValue: () => "",
        }),
    };
    const doc = {
      defaultView: host,
      documentElement: { style: { setProperty() {} } },
      fonts: { ready: Promise.resolve() },
      images: [],
      styleSheets: [],
      baseURI: "http://localhost/",
      head: { append() {} },
      body: {
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 64, height: 36 }),
        querySelectorAll: () => [],
        append() {},
      },
      querySelectorAll: () => [],
      getAnimations: () => [],
      contains: () => false,
      createElement: () => makeFakeCanvas(),
      getElementById: () => null,
    };
    const iframe: FakeIframe = {
      src: "",
      tabIndex: 0,
      style: { cssText: "" },
      onload: null,
      onerror: null,
      connected: false,
      removeCount: 0,
      setAttribute() {},
      remove() {
        iframe.removeCount++;
        iframe.connected = false;
        attachedIframes.delete(iframe);
      },
      contentDocument: doc,
      contentWindow: host,
    };
    iframes.push(iframe);
    return iframe;
  };

  (globalThis as { location?: unknown }).location = {
    href: "http://localhost/",
    origin: "http://localhost",
  };
  (globalThis as { CSSRule?: unknown }).CSSRule = { FONT_FACE_RULE: 5 };
  (globalThis as { document?: unknown }).document = {
    createElement(tag: string) {
      if (tag === "canvas") {
        const c = makeFakeCanvas();
        canvases.push(c);
        return c;
      }
      if (tag === "iframe") return createFakeIframe();
      return { style: {}, textContent: "" };
    },
    body: {
      append(node: FakeIframe) {
        node.connected = true;
        attachedIframes.add(node);
        const trigger = () => {
          node.onload?.();
        };
        if (autoLoad) queueMicrotask(trigger);
        else pendingLoads.push(trigger);
      },
    },
  };

  return {
    canvases,
    iframes,
    attachedIframes,
    pendingLoads,
    setAutoLoad(value: boolean) {
      autoLoad = value;
    },
    restore() {
      (globalThis as { document?: unknown }).document = prevDocument;
      (globalThis as { location?: unknown }).location = prevLocation;
      (globalThis as { CSSRule?: unknown }).CSSRule = prevCssRule;
    },
  };
}

function makeStubRenderer(width = 160, height = 90) {
  let renderCalls = 0;
  let lastScene: THREE.Scene | null = null;
  const renderer = {
    domElement: { width, height },
    autoClear: true,
    setRenderTarget() {},
    render(scene: THREE.Scene) {
      renderCalls++;
      lastScene = scene;
    },
  } as unknown as THREE.WebGLRenderer;
  return {
    renderer,
    getRenderCalls: () => renderCalls,
    getLastScene: () => lastScene,
  };
}

function countDispose(obj: { dispose: () => void }): () => number {
  let count = 0;
  const orig = obj.dispose.bind(obj);
  obj.dispose = () => {
    count++;
    orig();
  };
  return () => count;
}

const TEST_RECIPES: OpenFilmRecipe[] = [
  {
    id: "fx/first",
    title: "First",
    cat: "effect",
    group: "test",
    render: "page",
    path: "first.html",
  },
  {
    id: "fx/second",
    title: "Second",
    cat: "effect",
    group: "test",
    render: "page",
    path: "second.html",
  },
];

async function flushMicrotasks(turns = 12) {
  for (let i = 0; i < turns; i++) await Promise.resolve();
}

describe("Wave-11 OpenFilm, highlight, and fade lifecycle fixes", () => {
  test("makeOpenFilmLayers disposes in-flight page loads, zeroes canvases, and blocks post-dispose draw", async () => {
    const dom = installFakeDom();
    const { renderer, getRenderCalls } = makeStubRenderer(160, 90);
    const disposedTextures: THREE.Texture[] = [];
    const origTexDispose = THREE.Texture.prototype.dispose;
    THREE.Texture.prototype.dispose = function () {
      disposedTextures.push(this);
      origTexDispose.call(this);
    };
    toCanvasImpl = async () => makeFakeCanvas(160, 90);

    try {
      const layers = makeOpenFilmLayers(renderer, TEST_RECIPES);
      expect(dom.canvases).toHaveLength(2);
      expect([
        dom.canvases[0]!.width,
        dom.canvases[0]!.height,
        dom.canvases[1]!.width,
        dom.canvases[1]!.height,
      ]).toEqual([160, 90, 160, 90]);

      const renderPromise = layers.render(
        [
          { id: "a", asset: "fx/first", from: 0, to: 5 },
          { id: "b", asset: "fx/second", from: 0, to: 5 },
        ],
        1,
      );
      await flushMicrotasks();
      expect(dom.iframes).toHaveLength(1);
      expect(dom.attachedIframes.size).toBe(1);

      layers.dispose();
      expect(disposedTextures).toHaveLength(1);
      const screenTex = disposedTextures[0]!;
      const versionAtDispose = screenTex.version;
      expect([
        dom.canvases[0]!.width,
        dom.canvases[0]!.height,
        dom.canvases[1]!.width,
        dom.canvases[1]!.height,
      ]).toEqual([0, 0, 0, 0]);

      dom.pendingLoads.shift()!();
      await renderPromise;

      expect(dom.iframes).toHaveLength(1);
      expect(dom.attachedIframes.size).toBe(0);
      expect(dom.iframes[0]!.removeCount).toBe(1);
      expect(getRenderCalls()).toBe(0);
      expect(screenTex.version).toBe(versionAtDispose);
      expect(layers.inspect()).toEqual([]);

      await layers.render([{ id: "c", asset: "fx/first", from: 0, to: 5 }], 1);
      expect(dom.iframes).toHaveLength(1);
      expect(getRenderCalls()).toBe(0);
    } finally {
      THREE.Texture.prototype.dispose = origTexDispose;
      dom.restore();
    }
  });

  test("makeOpenFilmLayers aborts mid-seek on dispose without leaking later iframes or re-uploading texture", async () => {
    const dom = installFakeDom();
    dom.setAutoLoad(true);
    const { renderer, getRenderCalls } = makeStubRenderer(160, 90);
    const disposedTextures: THREE.Texture[] = [];
    const origTexDispose = THREE.Texture.prototype.dispose;
    THREE.Texture.prototype.dispose = function () {
      disposedTextures.push(this);
      origTexDispose.call(this);
    };
    const seekGate = makeDeferred<FakeCanvas>();
    const seekEntered = makeDeferred<void>();
    toCanvasImpl = () => {
      seekEntered.resolve();
      return seekGate.promise;
    };

    try {
      const layers = makeOpenFilmLayers(renderer, TEST_RECIPES);
      const renderPromise = layers.render(
        [
          { id: "a", asset: "fx/first", from: 0, to: 5 },
          { id: "b", asset: "fx/second", from: 0, to: 5 },
        ],
        1,
      );
      await Promise.race([
        seekEntered.promise,
        renderPromise.then(() => {
          throw new Error("render finished before seek");
        }),
      ]);
      expect(dom.iframes).toHaveLength(1);

      layers.dispose();
      const screenTex = disposedTextures[0]!;
      const versionAtDispose = screenTex.version;

      seekGate.resolve(makeFakeCanvas(160, 90));
      await renderPromise;

      expect(dom.iframes).toHaveLength(1);
      expect(dom.attachedIframes.size).toBe(0);
      expect(getRenderCalls()).toBe(0);
      expect(screenTex.version).toBe(versionAtDispose);
      expect(layers.inspect()).toEqual([]);
    } finally {
      THREE.Texture.prototype.dispose = origTexDispose;
      dom.restore();
    }
  });

  test("makeOpenFilmLayers clears inspected entries and releases canvases on teardown after a completed render", async () => {
    const dom = installFakeDom();
    dom.setAutoLoad(true);
    const { renderer, getRenderCalls } = makeStubRenderer(160, 90);
    toCanvasImpl = async () => makeFakeCanvas(160, 90);

    try {
      const layers = makeOpenFilmLayers(renderer, TEST_RECIPES);
      await layers.render([{ id: "a", asset: "fx/first", from: 0, to: 5 }], 1);
      expect(getRenderCalls()).toBe(1);
      expect(layers.inspect().map((entry) => entry.id)).toEqual(["a"]);
      expect(dom.attachedIframes.size).toBe(1);

      layers.dispose();
      await flushMicrotasks();

      expect(layers.inspect()).toEqual([]);
      expect(dom.attachedIframes.size).toBe(0);
      expect([
        dom.canvases[0]!.width,
        dom.canvases[0]!.height,
        dom.canvases[1]!.width,
        dom.canvases[1]!.height,
      ]).toEqual([0, 0, 0, 0]);
    } finally {
      dom.restore();
    }
  });

  test("createHighlight.dispose restores original materials onto meshes before disposing clones", () => {
    const geo = new THREE.BoxGeometry();
    const stdA = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x112233 });
    const stdB = new THREE.MeshStandardMaterial({ color: 0xaaaaaa, emissive: 0x223344 });
    const basic = new THREE.MeshBasicMaterial({ color: 0x445566 });
    const origArray: THREE.Material[] = [stdB, basic];
    const meshA = new THREE.Mesh(geo, stdA);
    const meshB = new THREE.Mesh(geo, origArray);
    const root = new THREE.Group();
    root.add(meshA, meshB);

    const hl = createHighlight(root, { color: 0xff0000, intensity: 1.5 });
    const cloneA = meshA.material as THREE.MeshStandardMaterial;
    const cloneB = (meshB.material as THREE.Material[])[0] as THREE.MeshStandardMaterial;
    expect(cloneA).not.toBe(stdA);
    expect(cloneB).not.toBe(stdB);

    const restoredBeforeCloneDispose: boolean[] = [];
    const origDisposeA = cloneA.dispose.bind(cloneA);
    let cloneADisposes = 0;
    cloneA.dispose = () => {
      cloneADisposes++;
      restoredBeforeCloneDispose.push(meshA.material === stdA);
      origDisposeA();
    };
    const origDisposeB = cloneB.dispose.bind(cloneB);
    let cloneBDisposes = 0;
    cloneB.dispose = () => {
      cloneBDisposes++;
      restoredBeforeCloneDispose.push(meshB.material === origArray);
      origDisposeB();
    };
    const stdADisposed = countDispose(stdA);
    const stdBDisposed = countDispose(stdB);
    const basicDisposed = countDispose(basic);

    hl.set(1);
    hl.dispose();

    expect(meshA.material).toBe(stdA);
    expect(meshB.material).toBe(origArray);
    expect(restoredBeforeCloneDispose).toEqual([true, true]);
    expect([cloneADisposes, cloneBDisposes, stdADisposed(), stdBDisposed(), basicDisposed()]).toEqual(
      [1, 1, 0, 0, 0],
    );

    hl.dispose();
    hl.set(1);
    expect([cloneADisposes, cloneBDisposes]).toEqual([1, 1]);
    expect(stdA.emissive.getHex()).toBe(0x112233);

    geo.dispose();
    stdA.dispose();
    stdB.dispose();
    basic.dispose();
  });

  test("makeFade exposes backwards-compatible dispose() that frees geometry and material", () => {
    const { renderer, getRenderCalls, getLastScene } = makeStubRenderer(160, 90);
    const fade = makeFade(renderer);

    fade(0.5);
    expect(getRenderCalls()).toBe(1);
    expect(renderer.autoClear).toBe(true);
    const scene = getLastScene()!;
    const quad = scene.children[0] as THREE.Mesh;
    const mat = quad.material as THREE.MeshBasicMaterial;
    expect(quad.geometry).toBeInstanceOf(THREE.PlaneGeometry);
    expect(mat.opacity).toBeCloseTo(0.5, 6);

    const geoDisposed = countDispose(quad.geometry);
    const matDisposed = countDispose(mat);

    expect(typeof fade.dispose).toBe("function");
    fade.dispose();
    expect([geoDisposed(), matDisposed()]).toEqual([1, 1]);

    fade.dispose();
    fade(1);
    expect([geoDisposed(), matDisposed(), getRenderCalls()]).toEqual([1, 1, 1]);
  });
});
