import { beforeEach, expect, mock, test } from "bun:test";

import { plugin } from "bun";

const EDIT = {};
let docState = { keys: [] };
let docVer = 1;

plugin({
  name: "vite-query-assets",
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
const { flushDocs, undo } = await import("../app/core/doc.ts");
const { refreshTimedDocs } = await import("../app/core/timed-doc.ts");
const { setTiming } = await import("../src/timing-state.mjs");
const {
  addLightKeyAt,
  editTimeAt,
  findLightKeyAt,
  lightsSampleAt,
  loadLights,
  mutateLightAt,
  updateLightKey,
} = await import("../app/lighting/lights.ts");

async function resetLights(doc, timing = {}, duration = 10) {
  await flushDocs();
  docState = structuredClone(doc);
  docVer++;
  setTiming(timing ?? {}, duration);
  setFilmSource({ DURATION: duration, SHOTS: [{ t: 0 }], SHOTS_OUT: [{ t: 0 }], applyEdit() {} });
  await loadLights();
  refreshTimedDocs();
}

beforeEach(() => {
  setTiming({}, 10);
});

test("Keyframe CRUD, freeze editTimeAt dedup, target preservation, updateLightKey, and undo", async () => {
  await resetLights({
    target: [0, 1.5, 0],
    keys: [{ id: "k0", t: 0, preset: "golden-hour", target: [5, 2, 1] }],
  });

  mutateLightAt(0, (s) => {
    s.key.intensity = 7.5;
  });
  expect(EDIT.lights.keys[0]?.target).toEqual([5, 2, 1]);
  expect(EDIT.lights.keys[0]?.preset).toBeUndefined();

  mutateLightAt(
    0,
    (_s, k) => {
      k.preset = "noir-night";
    },
    true,
    false,
  );
  expect(EDIT.lights.keys[0]?.preset).toBe("noir-night");
  updateLightKey(0, 0);
  expect(EDIT.lights.keys[0]?.preset).toBeUndefined();

  addLightKeyAt(4);
  expect(EDIT.lights.keys.length).toBe(2);

  setTiming({ freezes: [{ at: 2, duration: 3 }] }, 10);
  refreshTimedDocs();
  expect(lightsSampleAt(4).key.intensity).toBeCloseTo(lightsSampleAt(2).key.intensity, 4);

  mutateLightAt(2.5, (s) => {
    s.key.intensity = 6.2;
  });
  mutateLightAt(4.2, (s) => {
    s.key.intensity = 8.8;
  });
  expect(EDIT.lights.keys.length).toBe(3);
  expect(editTimeAt(4.2)).toBeCloseTo(editTimeAt(2.5), 4);
  expect(findLightKeyAt(4.2).exactIndex).not.toBeNull();
  expect(lightsSampleAt(2).key.intensity).toBeCloseTo(8.8, 3);

  undo();
  expect(lightsSampleAt(2).key.intensity).toBeCloseTo(6.2, 3);
});

test("editing a Freeze at a lighting cut mutates the cut key shown in the frozen frame", async () => {
  await resetLights(
    {
      keys: [
        { id: "before", t: 4, key: { intensity: 3 } },
        { id: "after", t: 4, cut: true, key: { intensity: 9 } },
      ],
    },
    { freezes: [{ at: 4, duration: 1 }] },
  );
  expect(lightsSampleAt(4.5).key.intensity).toBe(9);
  mutateLightAt(4.5, (s) => {
    s.key.intensity = 7;
  });
  expect(lightsSampleAt(4.5).key.intensity).toBe(7);
  expect(EDIT.lights.keys.map(({ id, t, key }) => [id, t, key.intensity])).toEqual([
    ["before", 4, 3],
    ["after", 4, 7],
  ]);
});

test("editing a detached Freeze updates its held source key and leaves the next shot intact", async () => {
  await resetLights(
    {
      keys: [
        { id: "held", t: 5, cut: true, key: { intensity: 9 } },
        { id: "next", t: 6, key: { intensity: 3 } },
      ],
    },
    {
      main: [
        { id: "a", kind: "clip", sourceFrom: 0, sourceTo: 4 },
        { id: "hold", kind: "freeze", frame: 5, duration: 1 },
        { id: "b", kind: "clip", sourceFrom: 6, sourceTo: 10 },
      ],
    },
  );
  expect(lightsSampleAt(4.5).key.intensity).toBe(9);
  mutateLightAt(4.5, (s) => {
    s.key.intensity = 7;
  });
  expect(lightsSampleAt(4.5).key.intensity).toBe(7);
  expect(EDIT.lights.keys.map(({ id, t, key }) => [id, t, key.intensity])).toEqual([
    ["held", 5, 7],
    ["next", 6, 3],
  ]);
});

test("editing a Freeze after fractional speed leaves the source cut at its authored time", async () => {
  await resetLights(
    {
      keys: [
        { id: "before", t: 0, key: { intensity: 3 } },
        { id: "cut", t: 1, cut: true, key: { intensity: 9 } },
      ],
    },
    { speeds: [{ from: 0, to: 3, rate: 1.5 }], freezes: [{ at: 1, duration: 1 }] },
  );
  expect(lightsSampleAt(1.1).key.intensity).toBe(9);
  mutateLightAt(1.1, (s) => {
    s.key.intensity = 7;
  });
  expect(lightsSampleAt(1.1).key.intensity).toBe(7);
  expect(EDIT.lights.keys[1].t).toBe(1);
});
