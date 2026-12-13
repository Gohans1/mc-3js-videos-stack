import { beforeEach, expect, mock, test } from "bun:test";
import { plugin } from "bun";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const EDIT = {};
let docState = { keys: [] };
let docVer = 1;

plugin({
  name: "vite-query-assets-lights-ui",
  setup(build) {
    build.onLoad({ filter: /\.worklet\.ts/ }, (args) => ({
      exports: { default: args.path },
      loader: "object",
    }));
  },
});

mock.module("film/edit", () => ({ EDIT, fromSource: (t) => t, toSource: (t) => t }));
mock.module("loudness-worklet/worklet?url", () => ({ default: "/worklet.js" }));

const memStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

Object.assign(globalThis, {
  window: globalThis,
  location: new URL("http://localhost:3000/"),
  innerWidth: 1920,
  innerHeight: 1080,
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  document: { querySelector: () => null, addEventListener: () => {} },
  Audio: class {
    pause() {}
    addEventListener() {}
    removeAttribute() {}
  },
  AudioWorkletNode: class {},
  EventSource: class {
    addEventListener() {}
    close() {}
  },
  addEventListener: () => {},
  sessionStorage: globalThis.sessionStorage ?? memStorage(),
  localStorage: globalThis.localStorage ?? memStorage(),
});

globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/api/lights") && (init?.method ?? "GET") === "POST") {
    const body = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
    docState = structuredClone(body?.data ?? body);
    docVer++;
    return Response.json({ version: `v${docVer}` });
  }
  return Response.json({ version: `v${docVer}`, data: docState });
};

const { setFilmSource } = await import("../app/core/filmMeta.ts");
const { flushDocs } = await import("../app/core/doc.ts");
const { refreshTimedDocs } = await import("../app/core/timed-doc.ts");
const { setTiming } = await import("../src/timing-state.mjs");
const { get } = await import("../app/core/store.ts");
const { changePreview } = await import("../app/picture/preview-state.ts");
const { loadLights, lightsSampleAt, shiftExposureStops } = await import("../app/lighting/lights.ts");
const { LightPanel, LightPanelBody } = await import("../app/lighting/LightPanel.tsx");
const { PracticalSection } = await import("../app/lighting/PracticalSection.tsx");

async function resetLights(doc) {
  await flushDocs();
  docState = structuredClone(doc);
  docVer++;
  setTiming({}, 10);
  setFilmSource({ DURATION: 10, SHOTS: [{ t: 0 }], SHOTS_OUT: [{ t: 0 }], applyEdit() {} });
  await loadLights();
  refreshTimedDocs();
}

beforeEach(() => {
  setTiming({}, 10);
});

test("shiftExposureStops adjusts key exposure in EV stops", async () => {
  await resetLights({
    keys: [{ id: "k0", t: 0, preset: "photoreal-office", exposure: 1 }],
  });
  expect(typeof shiftExposureStops).toBe("function");
  shiftExposureStops(1, 0);
  expect(lightsSampleAt(0).exposure).toBeCloseTo(2, 4);
  shiftExposureStops(-1.5, 0);
  expect(lightsSampleAt(0).exposure).toBeCloseTo(Math.SQRT1_2, 3);
});

test("LightPanel exposes photoreal presets, exposure EV stops, IBL env, and EL Zone false color toggle", async () => {
  await resetLights({
    keys: [
      {
        id: "k0",
        t: 0,
        preset: "photoreal-office",
        exposure: 1,
        world: { environmentIntensity: 0.14 },
        practicals: [],
      },
    ],
  });
  expect(get().lights).toBe(true);
  changePreview({ layers: "falseColor" });
  expect(get().preview.layers).toBe("falseColor");
  const html = renderToStaticMarkup(
    createElement(LightPanelBody, { t: 0, saved: null, falseColorOn: true }),
  );
  expect(html).toContain("Photoreal");
  expect(html).toContain("Photoreal Thriller Interior");
  expect(html).toContain("IBL env");
  expect(html).toContain("Exposure");
  expect(html).toContain("-1 EV");
  expect(html).toContain("+1 EV");
  expect(html).toContain("False color");
  expect(renderToStaticMarkup(createElement(LightPanel))).toContain("Lighting unavailable");
});

test("PracticalSection exposes area dimensions/target and spot gobo/castShadow controls", () => {
  const html = renderToStaticMarkup(
    createElement(PracticalSection, {
      t: 0,
      practicals: [
        {
          id: "panel-1",
          name: "Ceiling Panel",
          kind: "area",
          at: [0, 2.8, 0],
          target: [0, 0, 0],
          color: "#fff4e6",
          intensity: 4,
          distance: 0,
          decay: 2,
          width: 2.2,
          height: 1.1,
        },
        {
          id: "win-1",
          name: "Window Spot",
          kind: "spot",
          at: [3, 2.4, 0],
          target: [0, 0.9, 0],
          color: "#ffd9b3",
          intensity: 24,
          distance: 14,
          decay: 2,
          angle: 44,
          penumbra: 0.5,
          castShadow: true,
          gobo: "blinds",
        },
      ],
    }),
  );
  expect(html).toContain("Width");
  expect(html).toContain("Height");
  expect(html).toContain("Target");
  expect(html).toContain("Cast shadow");
  expect(html).toContain("Gobo");
  expect(html).toContain("blinds");
});
