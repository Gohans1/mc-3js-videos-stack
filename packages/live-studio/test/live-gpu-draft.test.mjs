import { describe, expect, mock, test } from "bun:test";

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
  SHOTS: [{ t: 0 }, { t: 5 }],
  SHOTS_OUT: [{ t: 0 }, { t: 5 }],
  DURATION: 10,
  applyEdit: noop,
  buildScene: async () => noop,
}));

const { withLiveGpuDraft } = await import("../app/picture/live-gpu-draft.ts");
const { S } = await import("../app/core/state.ts");
const { set } = await import("../app/core/store.ts");
const { render, readSceneFrame } = await import("../app/picture/render.ts");

const makeSpot = (opts = {}) => {
  const light = new THREE.SpotLight(0xffffff, opts.intensity ?? 4);
  light.castShadow = opts.castShadow ?? true;
  light.visible = opts.visible ?? true;
  light.shadow.autoUpdate = opts.autoUpdate ?? true;
  light.shadow.needsUpdate = opts.needsUpdate ?? true;
  if (opts.hasMap !== false) light.shadow.map = {};
  return light;
};

describe("withLiveGpuDraft", () => {
  test("bypasses heavy screen-space passes while keeping look passes enabled, and restores even on throw", () => {
    const passes = [
      { name: "RenderPass", enabled: true },
      { name: "N8AOPostPass", enabled: true },
      { name: "N8AOPass", enabled: true },
      { name: "CustomAO", enabled: true, configuration: { aoRadius: 2 } },
      { name: "GodraysPass", enabled: true },
      { name: "CustomRays", enabled: true, illumPass: {}, compositorPass: {} },
      { name: "EffectPass", enabled: true, effects: [{ name: "DepthOfFieldEffect" }] },
      { name: "EffectPass", enabled: true, effects: [{ name: "SMAAEffect" }] },
      {
        name: "EffectPass",
        enabled: true,
        renderToScreen: true,
        effects: [{ name: "SMAAEffect" }],
      },
      { name: "EffectPass", enabled: false, effects: [{ name: "SMAAEffect" }] },
      {
        name: "EffectPass",
        enabled: true,
        effects: [{ name: "ToneMappingEffect" }, { name: "BloomEffect" }],
      },
      { name: "GradePass", enabled: true },
      { name: "TitlesPass", enabled: true },
    ];
    const composer = { passes };
    const scene = new THREE.Scene();

    let insideStates = [];
    withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, () => {
      insideStates = passes.map((p) => p.enabled);
    });

    expect(insideStates).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      false,
      true,
      true,
      true,
    ]);
    expect(passes.map((p) => p.enabled)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
      true,
    ]);

    expect(() =>
      withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, () => {
        expect(passes[1].enabled).toBe(false);
        expect(passes[4].enabled).toBe(false);
        throw new Error("render boom");
      }),
    ).toThrow("render boom");

    expect(passes.map((p) => p.enabled)).toEqual([
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
      false,
      true,
      true,
      true,
    ]);
  });

  test("does nothing when inactive and resets shot memory so next active frame updates all shadows", () => {
    const passes = [{ name: "N8AOPostPass", enabled: true }];
    const composer = { passes };
    const scene = new THREE.Scene();
    const spots = [makeSpot(), makeSpot(), makeSpot()];
    const practicals = spots.map((light) => ({ light }));

    const observed = [];
    const snap = () => observed.push(spots.map((l) => l.shadow.autoUpdate));

    withLiveGpuDraft(composer, scene, { active: true, shot: 0, practicals }, snap);
    withLiveGpuDraft(composer, scene, { active: true, shot: 0, practicals }, snap);
    withLiveGpuDraft(composer, scene, { active: false, shot: 0, practicals }, () => {
      expect(passes[0].enabled).toBe(true);
      snap();
    });
    withLiveGpuDraft(composer, scene, { active: true, shot: 0, practicals }, snap);

    expect(observed[0]).toEqual([true, true, true]);
    expect(observed[1].filter(Boolean)).toHaveLength(1);
    expect(observed[2]).toEqual([true, true, true]);
    expect(observed[3]).toEqual([true, true, true]);
  });

  test("staggers practical shadows round-robin, refreshes on shot cuts and missing shadow.map, and restores on throw", () => {
    const composer = { passes: [] };
    const scene = new THREE.Scene();
    const s0 = makeSpot({ hasMap: true });
    const s1 = makeSpot({ hasMap: true });
    const s2 = makeSpot({ hasMap: true });
    const dir = new THREE.DirectionalLight(0xffffff, 2);
    dir.castShadow = true;
    const offSpot = makeSpot({ intensity: 0 });
    scene.add(s0, s1, s2, dir, offSpot);

    const frames = [];
    const record = () => frames.push([s0, s1, s2].map((l) => l.shadow.autoUpdate));

    withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, record);
    withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, record);
    withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, record);
    withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, record);

    expect(frames[0]).toEqual([true, true, true]);
    expect(frames[1].filter(Boolean)).toHaveLength(1);
    expect(frames[2].filter(Boolean)).toHaveLength(1);
    expect(frames[3].filter(Boolean)).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      expect([frames[1][i], frames[2][i], frames[3][i]].filter(Boolean)).toHaveLength(1);
    }

    s1.shadow.map = null;
    let missingMapSnap = [];
    withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, () => {
      missingMapSnap = [s0, s1, s2].map((l) => l.shadow.autoUpdate);
    });
    expect(missingMapSnap[1]).toBe(true);
    s1.shadow.map = {};

    let cutSnap = [];
    withLiveGpuDraft(composer, scene, { active: true, shot: 1 }, () => {
      cutSnap = [s0, s1, s2].map((l) => l.shadow.autoUpdate);
    });
    expect(cutSnap).toEqual([true, true, true]);

    expect(() =>
      withLiveGpuDraft(composer, scene, { active: true, shot: 1 }, () => {
        expect([s0, s1, s2].filter((l) => l.shadow.autoUpdate)).toHaveLength(1);
        throw new Error("shadow boom");
      }),
    ).toThrow("shadow boom");

    for (const light of [s0, s1, s2]) {
      expect(light.shadow.autoUpdate).toBe(true);
      expect(light.shadow.needsUpdate).toBe(true);
    }
    expect(dir.shadow.autoUpdate).toBe(true);
  });

  test("caps round-robin stride at 6 when more than 6 shadow-casting practicals are active", () => {
    const composer = { passes: [] };
    const scene = new THREE.Scene();
    const spots = Array.from({ length: 8 }, () => makeSpot());
    const practicals = spots.map((light) => ({ light }));

    withLiveGpuDraft(composer, scene, { active: true, shot: 0, practicals }, noop);

    const activeCounts = [];
    for (let f = 0; f < 6; f++) {
      withLiveGpuDraft(composer, scene, { active: true, shot: 0, practicals }, () => {
        activeCounts.push(spots.filter((l) => l.shadow.autoUpdate).length);
      });
    }
    expect(activeCounts.every((c) => c >= 1 && c <= 2)).toBe(true);
    expect(activeCounts.reduce((a, b) => a + b, 0)).toBe(8);
  });

  test("traverses nested visible groups to throttle scene practicals and deduplicates with opts.practicals", () => {
    const composer = { passes: [] };
    const scene = new THREE.Scene();
    const roomGroup = new THREE.Group();
    const hiddenGroup = new THREE.Group();
    hiddenGroup.visible = false;

    const topSpot = makeSpot({ hasMap: true });
    const nestedSpot = makeSpot({ hasMap: true });
    const nestedPoint = new THREE.PointLight(0xffcc88, 4);
    nestedPoint.castShadow = true;
    nestedPoint.shadow.autoUpdate = true;
    nestedPoint.shadow.needsUpdate = true;
    nestedPoint.shadow.map = {};
    const hiddenSpot = makeSpot({ hasMap: true });

    scene.add(topSpot);
    roomGroup.add(nestedSpot, nestedPoint);
    hiddenGroup.add(hiddenSpot);
    scene.add(roomGroup, hiddenGroup);

    const practicals = [{ light: topSpot }];
    const observed = [];
    const snap = () =>
      observed.push({
        active: [topSpot, nestedSpot, nestedPoint].map((l) => l.shadow.autoUpdate),
        hidden: hiddenSpot.shadow.autoUpdate,
      });

    withLiveGpuDraft(composer, scene, { active: true, shot: 0, practicals }, snap);
    withLiveGpuDraft(composer, scene, { active: true, shot: 0, practicals }, snap);
    withLiveGpuDraft(composer, scene, { active: true, shot: 0, practicals }, snap);
    withLiveGpuDraft(composer, scene, { active: true, shot: 0, practicals }, snap);

    expect(observed[0].active).toEqual([true, true, true]);
    expect(observed[1].active.filter(Boolean)).toHaveLength(1);
    expect(observed[2].active.filter(Boolean)).toHaveLength(1);
    expect(observed[3].active.filter(Boolean)).toHaveLength(1);
    for (let i = 0; i < 3; i++) {
      expect([observed[1].active[i], observed[2].active[i], observed[3].active[i]].filter(Boolean)).toHaveLength(1);
    }
    expect(observed.every((o) => o.hidden === true)).toBe(true);
  });

  test("throttles directional key shadows every 2nd frame within a shot, refreshes on cuts and missing map, and restores on throw", () => {
    const composer = { passes: [] };
    const scene = new THREE.Scene();
    const key = new THREE.DirectionalLight(0xffffff, 2.5);
    key.castShadow = true;
    key.shadow.intensity = 1;
    key.shadow.autoUpdate = true;
    key.shadow.needsUpdate = true;
    key.shadow.map = {};
    scene.add(key);

    const updates = [];
    const record = () => updates.push(key.shadow.autoUpdate);

    withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, record);
    withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, record);
    withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, record);
    withLiveGpuDraft(composer, scene, { active: true, shot: 0 }, record);
    withLiveGpuDraft(composer, scene, { active: true, shot: 1 }, record);
    withLiveGpuDraft(composer, scene, { active: true, shot: 1 }, record);

    expect(updates).toEqual([true, false, true, false, true, false]);

    key.shadow.map = null;
    let missingMapAuto = false;
    withLiveGpuDraft(composer, scene, { active: true, shot: 1 }, () => {
      missingMapAuto = key.shadow.autoUpdate;
    });
    expect(missingMapAuto).toBe(true);
    key.shadow.map = {};

    expect(() =>
      withLiveGpuDraft(composer, scene, { active: true, shot: 1 }, () => {
        expect(key.shadow.autoUpdate).toBe(false);
        expect(key.shadow.needsUpdate).toBe(false);
        throw new Error("dir boom");
      }),
    ).toThrow("dir boom");

    expect(key.shadow.autoUpdate).toBe(true);
    expect(key.shadow.needsUpdate).toBe(true);
  });

  test("render.ts activates draft pass bypass during playback/scrubbing, debounces pause settle, and keeps offscreen captures full quality", async () => {
    const scene = new THREE.Scene();
    const aoPass = { name: "N8AOPostPass", enabled: true };
    const bloomPass = { name: "EffectPass", enabled: true, effects: [{ name: "BloomEffect" }] };
    const observed = [];
    const ratios = [];
    let pixelRatio = 1;
    const composer = {
      passes: [aoPass, bloomPass],
      render() {
        observed.push({ ao: aoPass.enabled, bloom: bloomPass.enabled, ratio: pixelRatio });
      },
    };
    const tools = {
      scene,
      composer,
      renderer: {
        getPixelRatio: () => pixelRatio,
        setPixelRatio: (r) => {
          pixelRatio = r;
          ratios.push(r);
        },
      },
      free: { on: false, p: new THREE.Vector3(), l: new THREE.Vector3(), fov: 45 },
      camera: new THREE.PerspectiveCamera(),
      look: new THREE.Vector3(),
    };

    S.tools = tools;
    S.el = {};
    S.t = 99;
    S.render = () => {
      composer.render(0);
    };

    S.playing = true;
    S.scrubbing = false;
    set({ final: false, livePreviewMode: "draft", previewResolution: "full" });
    await render(0);
    expect(observed.at(-1)).toEqual({ ao: false, bloom: true, ratio: 0.5 });
    expect(aoPass.enabled).toBe(true);

    S.playing = false;
    S.dirty = false;
    const ratiosBeforePause = ratios.length;
    await render(0);
    expect(observed.at(-1)).toEqual({ ao: false, bloom: true, ratio: 0.5 });
    expect(ratios.length).toBe(ratiosBeforePause);

    await readSceneFrame(0, noop);
    expect(observed.at(-1).ao).toBe(true);
    expect(observed.at(-1).bloom).toBe(true);

    S.dirty = false;
    await Bun.sleep(170);
    expect(S.dirty).toBe(true);
    await render(0);
    expect(observed.at(-1)).toEqual({ ao: true, bloom: true, ratio: 1 });

    S.playing = true;
    set({ livePreviewMode: "full" });
    await render(0);
    expect(observed.at(-1)).toEqual({ ao: true, bloom: true, ratio: 1 });

    set({ livePreviewMode: "draft", final: true });
    await render(0);
    expect(observed.at(-1)).toEqual({ ao: true, bloom: true, ratio: 0.5 });

    set({ final: false });
    S.playing = false;
    S.scrubbing = true;
    await render(0);
    expect(observed.at(-1)).toEqual({ ao: false, bloom: true, ratio: 0.5 });
    expect(aoPass.enabled).toBe(true);

    S.scrubbing = false;
    await render(0);
    expect(observed.at(-1)).toEqual({ ao: false, bloom: true, ratio: 0.5 });
    set({ livePreviewMode: "full" });
    await render(0);
    expect(observed.at(-1)).toEqual({ ao: true, bloom: true, ratio: 1 });
    set({ livePreviewMode: "draft", previewResolution: "half" });
  });

  test("render.ts ignores cold first-visit shot frames when tracking slowScrubFrames", async () => {
    const scene = new THREE.Scene();
    const ratios = [];
    let pixelRatio = 1;
    let fakeNow = 1000;
    const origNow = performance.now;
    let simulatedFrameMs = 0;

    const tools = {
      scene,
      composer: { passes: [], render: noop },
      renderer: {
        getPixelRatio: () => pixelRatio,
        setPixelRatio: (r) => {
          pixelRatio = r;
          ratios.push(r);
        },
      },
      free: { on: false, p: new THREE.Vector3(), l: new THREE.Vector3(), fov: 45 },
      camera: new THREE.PerspectiveCamera(),
      look: new THREE.Vector3(),
    };

    S.tools = tools;
    S.el = {};
    S.t = 99;
    S.playing = false;
    S.scrubbing = true;
    set({ final: false, livePreviewMode: "draft", previewResolution: "full" });
    S.render = () => {
      fakeNow += simulatedFrameMs;
    };

    performance.now = () => fakeNow;
    try {
      simulatedFrameMs = 400;
      await render(0);
      await render(6);
      await render(0);
      await render(0.1);
      expect(pixelRatio).toBe(0.5);

      simulatedFrameMs = 50;
      await render(0.2);
      await render(0.3);
      await render(0.4);
      expect(pixelRatio).toBe(0.35);
    } finally {
      performance.now = origNow;
      S.scrubbing = false;
      set({ livePreviewMode: "full" });
      await render(0);
      set({ livePreviewMode: "draft", previewResolution: "half" });
    }
  });
});
