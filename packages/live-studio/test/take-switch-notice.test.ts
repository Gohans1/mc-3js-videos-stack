import { expect, mock, test } from "bun:test";
import { plugin } from "bun";

plugin({
  name: "vite-query-assets-take-switch",
  setup(build) {
    build.onLoad({ filter: /\.worklet\.ts/ }, (args) => ({
      exports: { default: args.path },
      loader: "object",
    }));
  },
});

mock.module("film/edit", () => ({ EDIT: { beats: {} }, fromSource: (t: number) => t, toSource: (t: number) => t }));
mock.module("loudness-worklet/worklet?url", () => ({ default: "/worklet.js" }));

const memStorage = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => m.set(k, String(v)),
    removeItem: (k: string) => m.delete(k),
  };
};
const listen = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });

Object.assign(globalThis, {
  window: globalThis.window ?? globalThis,
  location: globalThis.location ?? new URL("http://localhost:3000/"),
  matchMedia: globalThis.matchMedia ?? listen,
  document: globalThis.document ?? { querySelector: () => null, addEventListener: () => {} },
  Audio:
    globalThis.Audio ??
    class {
      pause() {}
      addEventListener() {}
      removeAttribute() {}
    },
  AudioWorkletNode: globalThis.AudioWorkletNode ?? class {},
  EventSource:
    globalThis.EventSource ??
    class {
      addEventListener() {}
      close() {}
    },
  addEventListener: globalThis.addEventListener ?? (() => {}),
  sessionStorage: globalThis.sessionStorage ?? memStorage(),
  localStorage: globalThis.localStorage ?? memStorage(),
});

const { get, keptTakeWarnings } = await import("../app/core/store");
const { usePlaygroundTakeInFilm } = await import("../app/sound/voice-playground-client");

const lost = ["WARN 2 of 3 words of the take are not heard"];
const entry = { id: "item", voiceName: "Voice", playgroundItem: { scope: "project" } };
const use = async (warnings: string[], usageStatus: number) => {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string) => {
    if (input.includes("/playground/promote"))
      return Response.json({ ok: true, tryFile: "01_item.wav" });
    if (input.includes("/use-try")) return Response.json({ takes: [], warnings });
    if (input.includes("/playground/usage"))
      return Response.json({ usage: [], error: "disk full" }, { status: usageStatus });
    return Response.json({ lines: [], takes: [] });
  }) as typeof fetch;
  try {
    return await usePlaygroundTakeInFilm(entry as never, "01");
  } finally {
    globalThis.fetch = real;
  }
};

test("the words a take switch loses are kept for a reload even when recording its use fails", async () => {
  expect(await use(lost, 500)).toBe(false);

  expect(get().takeWarnings).toEqual(lost);
  expect(keptTakeWarnings()).toEqual(lost);

  expect(await use([], 200)).toBe(true);

  expect(get().takeWarnings).toEqual([]);
  expect(keptTakeWarnings()).toEqual([]);
});
