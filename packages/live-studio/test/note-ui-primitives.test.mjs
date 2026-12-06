import { afterAll, beforeAll, describe, test } from "bun:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import react from "@vitejs/plugin-react";
import { createServer } from "vite";

import { filmPlugin } from "../src/vite_film.mjs";

const STUDIO_DIR = resolve(import.meta.dir, "..");

describe("note compose state & ref undo invariants", { timeout: 60000 }, () => {
  let tempDir;
  let server;
  let storeMod;
  let refsMod;
  let toastMod;
  let notesMod;
  let sliceMod;
  let stateMod;
  let filmMetaMod;
  const savedGlobals = new Map();

  const installDomGlobals = () => {
    const keys = [
      "localStorage",
      "sessionStorage",
      "window",
      "document",
      "location",
      "matchMedia",
      "EventSource",
      "AudioContext",
      "AudioWorkletNode",
      "GainNode",
      "Audio",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ];
    for (const k of keys) savedGlobals.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
    const memStorage = () => {
      const m = new Map();
      return {
        getItem: (k) => m.get(k) ?? null,
        setItem: (k, v) => m.set(k, String(v)),
        removeItem: (k) => m.delete(k),
        clear: () => m.clear(),
      };
    };
    const mm = () => ({
      matches: false,
      media: "",
      addEventListener() {},
      removeEventListener() {},
    });
    const stubNode = () => ({
      gain: { value: 1 },
      fftSize: 2048,
      connect() {
        return this;
      },
    });
    const stubDoc = {
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({
        canPlayType: () => "",
        getContext: () => ({}),
        style: {},
        setAttribute() {},
        addEventListener() {},
        removeEventListener() {},
      }),
      addEventListener() {},
      removeEventListener() {},
      documentElement: { style: { setProperty() {} } },
    };
    const loc = { search: "", pathname: "/", origin: "http://localhost" };
    Object.assign(globalThis, {
      localStorage: memStorage(),
      sessionStorage: memStorage(),
      location: loc,
      matchMedia: mm,
      EventSource: class {
        static CLOSED = 2;
        readyState = 0;
        addEventListener() {}
        removeEventListener() {}
        close() {}
      },
      AudioContext: class {
        currentTime = 0;
        destination = {};
        audioWorklet = { addModule: async () => {} };
        createGain = stubNode;
        createChannelSplitter = stubNode;
        createAnalyser = stubNode;
      },
      AudioWorkletNode: class {
        port = { postMessage() {}, onmessage: null };
        parameters = new Map();
        connect() {
          return this;
        }
      },
      GainNode: class {
        gain = { value: 1 };
        connect() {
          return this;
        }
      },
      Audio: class {
        volume = 1;
        muted = false;
        playbackRate = 1;
        currentTime = 0;
        duration = 0;
        paused = true;
        src = "";
        addEventListener() {}
        removeEventListener() {}
        play() {
          return Promise.resolve();
        }
        pause() {}
      },
      document: stubDoc,
      requestAnimationFrame: () => 0,
      cancelAnimationFrame() {},
      window: Object.assign(globalThis, {
        location: loc,
        document: stubDoc,
        matchMedia: mm,
        addEventListener() {},
        removeEventListener() {},
      }),
    });
  };

  beforeAll(async () => {
    installDomGlobals();
    tempDir = mkdtempSync(join(tmpdir(), "notes-ui-ssr-"));
    const src = join(tempDir, "src");
    mkdirSync(src, { recursive: true });
    writeFileSync(
      join(src, "scene.ts"),
      'export const SHOTS = [{ t: 0, name: "Intro" }], SHOTS_OUT = SHOTS, DURATION = 10; export const applyEdit = () => {}; export const buildScene = async () => Object.assign(() => ({}), { tools: {} });',
    );
    writeFileSync(
      join(src, "edit.ts"),
      "export const EDIT = { beats: {} }; export const fromSource = (t) => t; export const toSource = (t) => t;",
    );
    const loudnessWorklet = {
      find: /^loudness-worklet\/worklet(?=\?|$)/,
      replacement: join(
        dirname(createRequire(join(STUDIO_DIR, "package.json")).resolve("loudness-worklet")),
        "loudness.worklet.js",
      ),
    };
    server = await createServer({
      configFile: false,
      logLevel: "silent",
      root: join(STUDIO_DIR, "app"),
      plugins: [react(), filmPlugin({ SRC: src, threeFrom: STUDIO_DIR })],
      resolve: { alias: [{ find: "@", replacement: join(STUDIO_DIR, "app") }, loudnessWorklet] },
      server: { middlewareMode: true, hmr: false },
    });
    [storeMod, refsMod, toastMod, notesMod, sliceMod, stateMod, filmMetaMod] = await Promise.all([
      server.ssrLoadModule("/core/store.ts"),
      server.ssrLoadModule("/notes/refs.ts"),
      server.ssrLoadModule("/components/ui/toast.tsx"),
      server.ssrLoadModule("/notes/notes.ts"),
      server.ssrLoadModule("/notes/slice.ts"),
      server.ssrLoadModule("/core/state.ts"),
      server.ssrLoadModule("/core/filmMeta.ts"),
    ]);
  }, 60000);

  afterAll(async () => {
    await server?.close();
    if (tempDir) rmSync(tempDir, { recursive: true, force: true });
    for (const [k, desc] of savedGlobals.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  }, 30000);

  test("removeRef undo restores picture and strokes only for the matching Compose session", () => {
    const origAdd = toastMod.toast.add;
    const calls = [];
    toastMod.toast.add = (opts) => (calls.push(opts), `undo-${calls.length}`);
    const picA = {
      id: "ref-a",
      src: "/a.jpg",
      w: 100,
      h: 80,
      strokes: [{ points: [[1, 1, 0.5]], color: "#ff3b30", size: 4 }],
    };
    const picB = { id: "ref-b", src: "/b.jpg", w: 100, h: 80, strokes: [] };
    const ctx = {
      kind: "create",
      t: 0,
      shot: 0,
      shotName: "Intro",
      pin: null,
      resume: false,
      wasPlaying: false,
    };
    const prev = storeMod.get();
    try {
      storeMod.set({
        composeState: { status: "create-editing", compose: ctx, draft: "", refs: [picA, picB] },
      });
      refsMod.removeRef("ref-a");
      assert.deepEqual(
        storeMod.get().composeState.refs.map((x) => x.id),
        ["ref-b"],
      );
      calls[0].actionProps.onClick();
      assert.deepEqual(storeMod.get().composeState.refs, [picA, picB]);

      refsMod.removeRef("ref-a");
      storeMod.set({
        composeState: { status: "create-editing", compose: { ...ctx, t: 4 }, draft: "", refs: [] },
      });
      calls[1].actionProps.onClick();
      assert.equal(storeMod.get().composeState.refs.length, 0);
    } finally {
      toastMod.toast.add = origAdd;
      storeMod.set({ composeState: prev.composeState });
    }
  });

  test("NoteComposeState closes atomically without compose===null && noteSaving===true and isolates overlapping saves", async () => {
    const openNote = {
      id: "n-open",
      at: "2026-11-10T08:00:00Z",
      t: 1,
      time: "00:01.000",
      frame: 30,
      shot: 0,
      shotName: "Intro",
      text: "Brighten rim",
      done: false,
      state: "open",
    };
    const seen = [];
    let overlapStarted = false;
    let overlapPromise = null;
    const unsub = storeMod.studio.subscribe((s) => {
      seen.push({
        status: s.composeState.status,
        hasCompose: sliceMod.noteComposeOf(s) !== null,
        saving: sliceMod.noteSavingOf(s),
      });
      if (
        !overlapStarted &&
        s.composeState.status === "closed" &&
        seen.some((x) => x.status === "edit-saving")
      ) {
        overlapStarted = true;
        storeMod.set({
          composeState: {
            status: "create-editing",
            compose: { kind: "create", t: 2, shot: 0, shotName: "Intro", pin: null, resume: false },
            draft: "Second save",
            refs: [],
          },
        });
        overlapPromise = notesMod.saveNote();
      }
    });
    const origFetch = globalThis.fetch;
    const prevTools = stateMod.S.tools;
    const prevEl = stateMod.S.el;
    const prevW = Object.getOwnPropertyDescriptor(globalThis, "innerWidth");
    const prevH = Object.getOwnPropertyDescriptor(globalThis, "innerHeight");
    globalThis.fetch = async () => new Response("ok", { status: 200 });
    filmMetaMod.setFilmSource({
      DURATION: 10,
      SHOTS: [{ t: 0, name: "Intro" }],
      SHOTS_OUT: [{ t: 0, name: "Intro" }],
      applyEdit() {},
    });
    stateMod.S.tools = {
      free: { on: false },
      camera: { position: { x: 0, y: 2, z: 6 }, fov: 50 },
      look: { x: 0, y: 1, z: 0 },
    };
    stateMod.S.el = {
      canvas: { width: 320, height: 180 },
      audio: { playbackRate: 1, muted: false, volume: 1 },
    };
    Object.defineProperty(globalThis, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1280,
    });
    Object.defineProperty(globalThis, "innerHeight", {
      configurable: true,
      writable: true,
      value: 720,
    });
    const prev = storeMod.get();
    try {
      storeMod.set({
        ready: true,
        notes: [openNote],
        ink: "pen",
        composeState: { status: "closed" },
      });
      await notesMod.editOldNote(openNote);
      assert.equal(storeMod.get().composeState.status, "edit-editing");
      assert.equal(storeMod.get().ink, null);
      notesMod.setDraft("Updated text");
      await notesMod.saveNote();
      assert.equal(overlapStarted, true);
      if (overlapPromise) await Promise.resolve(overlapPromise);
      assert.equal(storeMod.get().composeState.status, "closed");
      assert.equal(sliceMod.noteSavingOf(storeMod.get()), false);
      assert.equal(
        seen.some((x) => !x.hasCompose && x.saving),
        false,
      );
      assert.equal(
        seen.some(
          (x, i) =>
            i > 0 && seen[i - 1].status === "create-saving" && x.status === "create-editing",
        ),
        false,
      );
    } finally {
      unsub();
      globalThis.fetch = origFetch;
      stateMod.S.tools = prevTools;
      stateMod.S.el = prevEl;
      if (prevW) Object.defineProperty(globalThis, "innerWidth", prevW);
      else delete globalThis.innerWidth;
      if (prevH) Object.defineProperty(globalThis, "innerHeight", prevH);
      else delete globalThis.innerHeight;
      storeMod.set({
        ready: prev.ready,
        notes: prev.notes,
        ink: prev.ink,
        composeState: prev.composeState,
      });
    }
  });

  test("virtual-utils ignores 0x0 hidden rects and preserves cached sizes during measurement", async () => {
    const virtualMod = await server.ssrLoadModule("/components/virtual-utils.ts");
    const origRO = globalThis.ResizeObserver;
    const origHtml = globalThis.HTMLElement;
    try {
      const seen = [];
      let trigger;
      globalThis.ResizeObserver = class {
        constructor(cb) {
          trigger = () => cb([], this);
        }
        observe() {}
        disconnect() {}
      };
      const el = { clientWidth: 320, clientHeight: 600 };
      const stop = virtualMod.observeVirtualRect({ scrollElement: el }, (r) => seen.push(r));
      trigger?.();
      el.clientWidth = el.clientHeight = 0;
      trigger?.();
      el.clientWidth = 360;
      el.clientHeight = 640;
      trigger?.();
      stop?.();
      assert.deepEqual(seen, [
        { width: 320, height: 600 },
        { width: 360, height: 640 },
      ]);

      const inst = {
        indexFromElement: () => 2,
        itemSizeCache: new Map([[2, 94]]),
        measurementsCache: [{ size: 40 }, { size: 40 }, { size: 72 }],
        options: { horizontal: false, getItemKey: (i) => i, estimateSize: () => 60 },
      };
      const zeroEl = { getBoundingClientRect: () => ({ width: 0, height: 0 }) };
      const box = { borderBoxSize: [{ inlineSize: 0, blockSize: 0 }] };
      assert.equal(virtualMod.measureVirtualElement(zeroEl, box, inst), 94);
      inst.itemSizeCache.clear();
      assert.equal(virtualMod.measureVirtualElement(zeroEl, box, inst), 72);
      class ZeroHtml {
        offsetWidth = 0;
        offsetHeight = 0;
        getBoundingClientRect = () => ({ width: 0, height: 0 });
      }
      globalThis.HTMLElement = ZeroHtml;
      assert.equal(
        virtualMod.measureVirtualElement(new ZeroHtml(), { borderBoxSize: [] }, inst),
        72,
      );
    } finally {
      globalThis.ResizeObserver = origRO;
      globalThis.HTMLElement = origHtml;
    }
  });
});
