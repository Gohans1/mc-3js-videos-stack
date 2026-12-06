import { expect, mock, test } from "bun:test";

import * as THREE from "three";

const noop = () => {};
const listenerStub = {
  addEventListener: noop,
  removeEventListener: noop,
  dispatchEvent: () => true,
};
if (typeof globalThis.window === "undefined") {
  Object.assign(globalThis, {
    window: globalThis,
    location: { hostname: "localhost", origin: "http://localhost", href: "http://localhost/" },
    innerWidth: 1920,
    innerHeight: 1080,
  });
}
if (typeof globalThis.document === "undefined") {
  Object.assign(globalThis, {
    document: {
      ...listenerStub,
      hidden: false,
      querySelector: () => null,
      createElement: () => ({
        getContext: () => ({}),
        style: {},
        addEventListener: noop,
        setAttribute: noop,
      }),
      documentElement: { style: {} },
    },
  });
}
if (typeof globalThis.localStorage === "undefined") {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  Object.assign(globalThis, { localStorage: storage, sessionStorage: storage });
}
if (typeof globalThis.EventSource === "undefined") {
  Object.assign(globalThis, {
    EventSource: class {
      addEventListener() {}
      close() {}
    },
    AudioWorkletNode: class {},
    Audio: class {
      addEventListener() {}
      removeEventListener() {}
      pause() {}
    },
  });
}
if (typeof globalThis.matchMedia === "undefined") {
  Object.assign(globalThis, {
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  });
}

mock.module("loudness-worklet/worklet?url", () => ({ default: "" }));
mock.module("../app/sound/brickwall.worklet.ts?worker&url", () => ({ default: "" }));
mock.module("film/edit", () => ({
  EDIT: { cam: [], fx: {}, text: { items: [], tracks: [] }, look: {}, sound: {} },
  fromSource: (t) => t,
  toSource: (t) => t,
}));
mock.module("film/scene", () => ({
  SHOTS: [],
  SHOTS_OUT: [],
  DURATION: 10,
  applyEdit: noop,
  buildScene: async () => noop,
}));

const { S } = await import("../app/core/state.ts");
const { guardComposerMatrixWorld, render } = await import("../app/picture/render.ts");

test("guardComposerMatrixWorld refreshes child meshes moved after mid-frame updateMatrixWorld while suppressing redundant pass updates", async () => {
  const scene = new THREE.Scene();
  const sky = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  scene.add(sky);

  const observedAutoUpdate = [];
  const observedSkyX = [];
  const composer = {
    render() {
      observedAutoUpdate.push(scene.matrixWorldAutoUpdate);
      if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
      observedSkyX.push(sky.matrixWorld.elements[12]);
      if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
    },
  };

  const tools = {
    scene,
    composer,
    free: { on: false, p: new THREE.Vector3(), l: new THREE.Vector3(), fov: 45 },
    camera: new THREE.PerspectiveCamera(),
    look: new THREE.Vector3(),
  };

  S.tools = tools;
  S.el = {};
  S.render = () => {
    sky.position.set(1, 0, 0);
    scene.updateMatrixWorld();
    sky.position.set(9, 0, 0);
    composer.render(0);
  };

  await render(0, undefined, null);

  expect(observedAutoUpdate).toEqual([false]);
  expect(observedSkyX).toEqual([9]);
  expect(scene.matrixWorldAutoUpdate).toBe(true);
});

test("guardComposerMatrixWorld is idempotent and restores matrixWorldAutoUpdate on throw", () => {
  const scene = new THREE.Scene();
  let calls = 0;
  const origUpdate = scene.updateMatrixWorld.bind(scene);
  scene.updateMatrixWorld = (force) => {
    calls++;
    return origUpdate(force);
  };

  let shouldThrow = false;
  const composer = {
    render() {
      expect(scene.matrixWorldAutoUpdate).toBe(false);
      if (shouldThrow) throw new Error("boom");
    },
  };

  const tools = { scene, composer };
  guardComposerMatrixWorld(tools);
  guardComposerMatrixWorld(tools);

  composer.render(0);
  expect(calls).toBe(1);
  expect(scene.matrixWorldAutoUpdate).toBe(true);

  shouldThrow = true;
  expect(() => composer.render(0)).toThrow("boom");
  expect(scene.matrixWorldAutoUpdate).toBe(true);
});
