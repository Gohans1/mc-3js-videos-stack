import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";

const STUDIO = join(import.meta.dir, "..");
const tmpDirs = [];
after(() => {
  for (const d of tmpDirs) rmSync(d, { recursive: true, force: true });
});

function installSoundGlobals(fetchImpl, { audioFrames = 4800 } = {}) {
  const keys = [
    "window",
    "document",
    "addEventListener",
    "removeEventListener",
    "Audio",
    "EventSource",
    "sessionStorage",
    "localStorage",
    "location",
    "matchMedia",
    "innerWidth",
    "innerHeight",
    "AudioContext",
    "OfflineAudioContext",
    "AudioWorkletNode",
    "GainNode",
    "fetch",
    "__STUDIO_BOOT",
    "__live",
  ];
  const prev = new Map(keys.map((k) => [k, [k in globalThis, globalThis[k]]]));
  const storage = () => {
    const m = new Map();
    return {
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => void m.set(k, String(v)),
      removeItem: (k) => void m.delete(k),
    };
  };

  let addModuleGate = Promise.resolve();
  const createdSources = [];

  const mkNode = () => ({
    connect() {
      return this;
    },
    disconnect() {},
    gain: {
      value: 1,
      setValueAtTime() {},
      linearRampToValueAtTime() {},
      exponentialRampToValueAtTime() {},
      setValueCurveAtTime() {},
      setTargetAtTime() {},
      cancelScheduledValues() {},
    },
    pan: { value: 0 },
  });
  class FakeGainNode {
    constructor() {
      Object.assign(this, mkNode());
    }
  }
  const mediaElementSources = new WeakSet();
  class FakeAudioContext {
    currentTime = 1;
    sampleRate = 48000;
    destination = mkNode();
    audioWorklet = { addModule: () => addModuleGate };
    resume() {
      return Promise.resolve();
    }
    createGain() {
      return new FakeGainNode();
    }
    createChannelSplitter() {
      return mkNode();
    }
    createAnalyser() {
      return { fftSize: 4096, connect() {}, getFloatTimeDomainData() {} };
    }
    createStereoPanner() {
      return mkNode();
    }
    createIIRFilter() {
      return mkNode();
    }
    createMediaElementSource(el) {
      if (el && typeof el === "object") {
        if (mediaElementSources.has(el))
          throw new DOMException("already connected", "InvalidStateError");
        mediaElementSources.add(el);
      }
      return mkNode();
    }
    createBufferSource() {
      const listeners = new Map();
      const src = {
        buffer: null,
        loop: false,
        loopStart: 0,
        loopEnd: 0,
        playbackRate: { value: 1 },
        connect() {
          return this;
        },
        disconnect() {},
        start(when, offset) {
          this.startWhen = when;
          this.startOffset = offset;
        },
        stop() {},
        addEventListener(t, fn) {
          (listeners.get(t) ?? listeners.set(t, new Set()).get(t)).add(fn);
        },
        removeEventListener(t, fn) {
          listeners.get(t)?.delete(fn);
        },
        emitEnded() {
          for (const fn of listeners.get("ended") ?? []) fn();
        },
      };
      createdSources.push(src);
      return src;
    }
    decodeAudioData() {
      const ch = new Float32Array(audioFrames);
      ch[0] = 0.25;
      return Promise.resolve({
        sampleRate: 48000,
        numberOfChannels: 1,
        length: ch.length,
        duration: ch.length / 48000,
        getChannelData: () => ch,
      });
    }
  }
  class FakeOfflineAudioContext extends FakeAudioContext {
    startRendering() {
      return this.decodeAudioData();
    }
  }
  const noopEv = { addEventListener() {}, removeEventListener() {} };
  Object.assign(globalThis, {
    window: globalThis,
    addEventListener: globalThis.addEventListener ?? (() => {}),
    removeEventListener: globalThis.removeEventListener ?? (() => {}),
    Audio: class {
      src = "";
      preload = "";
      addEventListener() {}
      removeEventListener() {}
      pause() {}
      play() {
        return Promise.resolve();
      }
    },
    EventSource: class {
      addEventListener() {}
      removeEventListener() {}
    },
    document: {
      hidden: false,
      ...noopEv,
      createElement: () => ({ canPlayType: () => "probably", style: {} }),
      querySelector: () => null,
      documentElement: { style: { setProperty() {} } },
    },
    matchMedia: () => ({ matches: false, ...noopEv }),
    innerWidth: 1440,
    innerHeight: 900,
    sessionStorage: storage(),
    localStorage: storage(),
    location: new URL("http://localhost:4173/"),
    GainNode: FakeGainNode,
    AudioContext: FakeAudioContext,
    OfflineAudioContext: FakeOfflineAudioContext,
    AudioWorkletNode: class {
      constructor() {
        Object.assign(this, mkNode());
        this.port = { onmessage: null, postMessage() {}, ...noopEv, start() {} };
      }
    },
    __STUDIO_BOOT: { features: { sound: true, cam: true }, tags: {}, small: false },
    fetch: fetchImpl,
  });

  return {
    setAddModulePromise: (p) => {
      addModuleGate = p;
    },
    sources: createdSources,
    restore: () => {
      for (const [k, [had, val]] of prev) {
        if (had) globalThis[k] = val;
        else delete globalThis[k];
      }
    },
  };
}

async function loadSoundBundle() {
  const dir = mkdtempSync(join(tmpdir(), "studio-sound-bundle-"));
  tmpDirs.push(dir);
  const entry = join(dir, "entry.ts");
  writeFileSync(
    entry,
    [
      `export * as state from ${JSON.stringify(join(STUDIO, "app/core/state.ts"))};`,
      `export * as film from ${JSON.stringify(join(STUDIO, "app/core/filmMeta.ts"))};`,
      `export * as clock from ${JSON.stringify(join(STUDIO, "app/sound/clock.ts"))};`,
      `export * as store from ${JSON.stringify(join(STUDIO, "app/core/store.ts"))};`,
      `export * as options from ${JSON.stringify(join(STUDIO, "app/options/options.ts"))};`,
      `export * as transport from ${JSON.stringify(join(STUDIO, "app/playback/transport.ts"))};`,
      `export * as mixer from ${JSON.stringify(join(STUDIO, "app/sound/mixer.ts"))};`,
      `export * as processed from ${JSON.stringify(join(STUDIO, "app/sound/processed.ts"))};`,
      `export * as meter from ${JSON.stringify(join(STUDIO, "app/sound/meter.ts"))};`,
      `export * as sound from ${JSON.stringify(join(STUDIO, "app/sound/sound.ts"))};`,
      `export * as audioMeter from ${JSON.stringify(join(STUDIO, "app/sound/AudioMeter.tsx"))};`,
    ].join("\n"),
  );
  const buildScript = join(dir, "build.mjs");
  writeFileSync(
    buildScript,
    `const plugin = {
  name: "studio-test-stubs",
  setup(build) {
    build.onResolve({ filter: /\\?(?:worker&url|url)$/ }, (args) => ({
      path: args.path,
      namespace: "url-stub",
    }));
    build.onLoad({ filter: /.*/, namespace: "url-stub" }, () => ({
      contents: "export default 'blob:worklet-stub';",
      loader: "js",
    }));
    build.onResolve({ filter: /^film\\/(edit|scene)$/ }, (args) => ({
      path: args.path,
      namespace: "film-stub",
    }));
    build.onLoad({ filter: /.*/, namespace: "film-stub" }, () => ({
      contents: "export const EDIT = { end: 10, beats: {} }; export const fromSource = () => []; export const SCENES = {};",
      loader: "js",
    }));
  },
};
const out = await Bun.build({
  entrypoints: [${JSON.stringify(entry)}],
  outdir: ${JSON.stringify(dir)},
  format: "esm",
  target: "browser",
  plugins: [plugin],
});
if (!out.success) {
  console.error(out.logs.map((l) => l.message).join("\\n"));
  process.exit(1);
}
`,
  );
  const res = spawnSync(process.execPath, [buildScript], { cwd: STUDIO, encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(res.stderr || res.stdout || `build exited ${res.status}`);
  }
  return await import(pathToFileURL(join(dir, "entry.js")).href);
}

test("the live mixer warms opening sounds first and skips raw downloads for processed sounds of known length", async () => {
  const raw = [];
  const processed = [];
  const opening = Promise.withResolvers();
  const later = Promise.withResolvers();
  const env = installSoundGlobals(async (input, options) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.startsWith("/api/sfx/")) raw.push(url);
    if (url === "/api/sound/process?bits=16") {
      const { name } = JSON.parse(options.body);
      processed.push(name);
      (name === "opening" ? opening : later).resolve();
    }
    return new Response(new Uint8Array(64));
  });
  try {
    const { state, mixer } = await loadSoundBundle();
    state.S.el = {
      audio: {
        currentSrc: "/api/mix.wav",
        muted: false,
        volume: 1,
        currentTime: 0,
        readyState: 4,
        playbackRate: 1,
        paused: false,
      },
    };
    mixer.setLive(true, {
      lanes: () => ({
        beds: [],
        sfx: [
          { at: 0, name: "shotgun", gain: 0, start: 0.04, length: 0.62 },
          { at: 0, name: "opening", gain: 0, length: 0.62, dialogue: true },
          { at: 40, name: "later", gain: 0, length: 1, dialogue: true },
        ],
      }),
      library: () => [],
      span: ({ i }) => (i < 2 ? [0, 0.62] : [40, 41]),
      voice: () => [],
    });

    await opening.promise;
    for (let i = 0; i < 6; i++) await Promise.resolve();
    assert.deepEqual(processed, ["opening"]);
    assert.deepEqual(raw, ["/api/sfx/shotgun.wav"]);

    const playedOpening = Promise.withResolvers();
    const stopTracking = state.S.watch("audio", () => {
      if (env.sources.some((source) => source.startOffset === 0.04)) playedOpening.resolve();
    });
    try {
      state.S.playing = true;
      await playedOpening.promise;
    } finally {
      state.S.playing = false;
      stopTracking();
    }

    globalThis.__live = { t: 40, shot: 0, drawMs: 0 };
    state.S.t = 40;
    mixer.warmLiveClips();
    await later.promise;
    assert.deepEqual(processed, ["opening", "later"]);
    assert.deepEqual(raw, ["/api/sfx/shotgun.wav"]);
  } finally {
    env.restore();
  }
});

test("playing again retries interrupted audio without reloading decoded or missing sounds", async () => {
  let online = false;
  const requests = new Map();
  const env = installSoundGlobals(async (input) => {
    const url = typeof input === "string" ? input : input.url;
    requests.set(url, (requests.get(url) ?? 0) + 1);
    if (url === "/api/sfx/interrupted.wav" && !online)
      return new Response(null, { status: 503, headers: { "retry-after": "6" } });
    if (url === "/api/sfx/missing.wav") return new Response(null, { status: 404 });
    return new Response(new Uint8Array(64));
  });
  try {
    const { mixer, state, transport } = await loadSoundBundle();
    const cached = await mixer.decoded("cached");
    assert.equal(await mixer.decoded("missing"), null);
    assert.equal(await mixer.decoded("interrupted"), null);

    online = true;
    assert.equal(await mixer.decoded("interrupted"), null);
    state.S.el = { audio: { paused: false } };
    state.S.render = () => {};
    transport.setPlaying(true);
    state.S.playing = false;

    assert.ok(await mixer.decoded("interrupted"));
    assert.equal(await mixer.decoded("cached"), cached);
    assert.equal(await mixer.decoded("missing"), null);
    assert.equal(requests.get("/api/sfx/interrupted.wav"), 2);
    assert.equal(requests.get("/api/sfx/cached.wav"), 1);
    assert.equal(requests.get("/api/sfx/missing.wav"), 1);
  } finally {
    env.restore();
  }
});

test("loadSound retains decoded SFX cache on ?used=1 -> full library transition and mixer wakes AudioMeter during paused previews", async () => {
  const wavFetches = [];
  const itemA = {
    name: "sfx_a",
    seconds: 0.5,
    title: "A",
    kind: "sfx",
    source: "mixkit",
    origin: "real",
    category: "hits",
    family: "f1",
    variant: "v1",
    contentId: "id-a",
  };
  const itemB = {
    name: "sfx_b",
    seconds: 0.6,
    title: "B",
    kind: "sfx",
    source: "mixkit",
    origin: "real",
    category: "hits",
    family: "f1",
    variant: "v2",
    contentId: "id-b",
  };
  let soundQueryCount = 0;
  const jsonRes = (body) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  const env = installSoundGlobals(async (input) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.startsWith("/api/sound?used=1")) {
      soundQueryCount++;
      return jsonRes({
        version: "v1",
        live: true,
        data: { beds: [], sfx: [{ at: 0.5, name: "sfx_a", gain: 0, try: ["sfx_b"] }] },
        library: [itemA],
      });
    }
    if (url === "/api/sound" || url.startsWith("/api/sound?v=")) {
      soundQueryCount++;
      return jsonRes({
        version: "v1",
        live: true,
        data: { beds: [], sfx: [{ at: 0.5, name: "sfx_a", gain: 0, try: ["sfx_b"] }] },
        library: [itemA, itemB],
      });
    }
    if (url.startsWith("/api/sfx/")) {
      wavFetches.push(url);
      return new Response(new Uint8Array(64), { status: 200 });
    }
    if (url === "/api/mix.wav") return new Response(new Uint8Array(64), { status: 200 });
    return new Response("null", { status: 200 });
  });

  try {
    const { state, store, mixer, meter, sound, options, audioMeter } = await loadSoundBundle();
    state.S.el = { audio: { currentSrc: "/api/mix.wav", muted: false, volume: 1 } };
    let releaseWorklet;
    env.setAddModulePromise(
      new Promise((res) => {
        releaseWorklet = res;
      }),
    );

    let audioWakes = 0;
    let onNextWake = null;
    const waitWake = () =>
      new Promise((res) => {
        onNextWake = res;
      });
    const offWake = state.onWake("audio", () => {
      audioWakes++;
      onNextWake?.();
      onNextWake = null;
    });

    await sound.loadSound({ usedOnly: true, initial: true });
    assert.ok(soundQueryCount >= 1 && (await mixer.decoded("sfx_a")));
    assert.equal(wavFetches.filter((u) => u.includes("sfx_a")).length, 1);

    await sound.loadSound();
    assert.ok(await mixer.decoded("sfx_a"));
    assert.equal(wavFetches.filter((u) => u.includes("sfx_a")).length, 1);

    const meterStartPromise = meter.startMeter();
    const wakesBeforeWorkletResolve = audioWakes;
    const workletWake = waitWake();
    releaseWorklet();
    await meterStartPromise;
    await workletWake;
    assert.ok(
      audioWakes > wakesBeforeWorkletResolve,
      "connectMeter must wake audio when worklet loads",
    );

    if (!store.get().groups.some((g) => g.name === "sfx_a")) {
      await new Promise((res) => {
        const unsub = store.studio.subscribe((s) => {
          if (s.groups.some((g) => g.name === "sfx_a")) {
            unsub();
            res();
          }
        });
      });
    }
    state.S.playing = false;
    const wakesBeforeAudition = audioWakes;
    const srcCountBeforeAudition = env.sources.length;
    const auditionWake = waitWake();
    options.choose("sfx_a", 0);
    await auditionWake;
    assert.ok(audioWakes > wakesBeforeAudition, "paused audition must wake audio");
    assert.ok(mixer.hasPreviewSounding(), "hasPreviewSounding must be true during audition");
    assert.equal(audioMeter.meterKeepRunning(false, 1000, 0, -Infinity), true);

    for (const s of env.sources.slice(srcCountBeforeAudition)) s.emitEnded();
    assert.equal(mixer.hasPreviewSounding(), false);
    assert.equal(audioMeter.meterKeepRunning(false, 1000, 0, -Infinity), false);

    const srcCountBeforeSlice = env.sources.length;
    await mixer.playSlice(0, 1.5);
    assert.ok(env.sources.length > srcCountBeforeSlice);
    assert.ok(mixer.hasPreviewSounding(), "hasPreviewSounding must be true during playSlice");
    assert.equal(audioMeter.meterKeepRunning(false, 2000, 0, -Infinity), true);

    for (const s of env.sources.slice(srcCountBeforeSlice)) s.emitEnded();
    assert.equal(mixer.hasPreviewSounding(), false);
    offWake();
  } finally {
    env.restore();
  }
});

test("setLive attaches audio graph once when AudioContext is already unlocked before first setLive", async () => {
  const env = installSoundGlobals(async () => new Response("{}", { status: 200 }));
  try {
    const { mixer, meter } = await loadSoundBundle();
    await meter.startMeter();
    const src = {
      lanes: () => ({ beds: [], sfx: [], drive: 0 }),
      library: () => [],
      span: () => [0, 1],
      voice: () => [],
    };
    assert.doesNotThrow(() => {
      mixer.setLive(true, src);
      mixer.setLive(true, src);
      mixer.setLive(false, src);
      mixer.setLive(true, src);
    });
  } finally {
    env.restore();
  }
});

test("continuous late cues, loop boundaries, LRU headroom/eviction, offline filtering, loadProcessed immediate, and dirty skipping work", async () => {
  const resGate = Promise.withResolvers();
  const env = installSoundGlobals(() => resGate.promise);
  let trRef;
  try {
    const { film, state, mixer, store, transport, clock } = await loadSoundBundle();
    trRef = transport;
    const audio = {
      src: "/api/mix.wav",
      paused: true,
      readyState: 4,
      currentTime: 0,
      volume: 1,
      play() {
        this.paused = false;
        return Promise.resolve();
      },
      pause() {
        this.paused = true;
      },
    };
    state.S.el = { audio };
    state.S.render = () => {};
    film.setFilmSource({ DURATION: 60, SHOTS: [], SHOTS_OUT: [] });
    store.set({ liveLanes: true });
    mixer.setLive(true, {
      lanes: () => ({ beds: [], sfx: [{ at: 2, name: "late", gain: 0, length: 0.1 }] }),
      library: () => [],
      span: () => [2, 2.1],
      voice: () => [],
    });
    transport.setPlaying(true);
    audio.currentTime = 1.79;
    clock.tickAudioClock();
    transport.tick();
    assert.equal(audio.paused, false);
    audio.currentTime = 2.04;
    clock.tickAudioClock();
    transport.tick();
    resGate.resolve(new Response(new Uint8Array(64)));
    await mixer.decoded("late");
    clock.tickAudioClock();
    assert.ok(env.sources.some((s) => s.startOffset >= 0.03 && s.startOffset < 0.1));

    transport.setPlaying(false);
    transport.seekExact(0);
    store.set({ inOut: [0, 0.5] });
    transport.setPlaying(true);
    audio.currentTime = 0.3;
    clock.tickAudioClock();
    transport.tick();
    audio.currentTime = 0.5;
    transport.tick();
    assert.equal(state.S.t, 0);

    state.S.tracksDirty = false;
    state.S.dirty = false;
    audio.currentTime = 1;
    transport.tick();
    assert.equal(state.S.dirty, true);
    state.S.dirty = false;
    transport.tick();
    assert.equal(state.S.dirty, false);
  } finally {
    trRef?.setPlaying(false);
    resGate.resolve(new Response(new Uint8Array(64)));
    await Promise.resolve();
    env.restore();
  }

  const reqs = [];
  const envMem = installSoundGlobals(
    async (u, o) => {
      reqs.push(o?.body ? JSON.parse(o.body).name : u);
      return new Response(new Uint8Array(64));
    },
    { audioFrames: 9_000_000 },
  );
  try {
    const { mixer, processed, state, film, store } = await loadSoundBundle();
    assert.ok(await mixer.decoded("old"));
    const rec = await mixer.decoded("recent");
    assert.equal(await mixer.decoded("recent"), rec);
    assert.ok(await mixer.decoded("old"));
    assert.deepEqual(reqs.slice(0, 3), [
      "/api/sfx/old.wav",
      "/api/sfx/recent.wav",
      "/api/sfx/old.wav",
    ]);

    const sOld = processed.processSpec({ name: "p-old", dialogue: true }, 60, false);
    const sRec = processed.processSpec({ name: "p-rec", dialogue: true }, 60, false);
    const fOld = await processed.loadProcessed(sOld);
    const fRec = await processed.loadProcessed(sRec);
    processed.retainProcessed([sOld, sRec]);
    assert.equal(processed.processed(sOld, false), null);
    assert.deepEqual(processed.processedPeaks(sOld), fOld.peaks);
    assert.equal(processed.processed(sRec, false), fRec);

    const fast = processed.processSpec({ name: "immediate", dialogue: true }, 1, false);
    await processed.loadProcessed(fast, { immediate: true });
    assert.equal(reqs.at(-1), "immediate");

    reqs.length = 0;
    state.S.el = { audio: { currentSrc: "/api/mix.wav", muted: false, volume: 1 } };
    film.setFilmSource({ DURATION: 20, SHOTS: [], SHOTS_OUT: [] });
    store.set({ liveLanes: true, solo: ["voice"] });
    mixer.setLive(true, {
      lanes: () => ({
        voice: false,
        beds: [],
        sfx: [
          { at: 10, name: "u", gain: 0, length: 0.1 },
          { at: 12, name: "v", gain: 0, length: 0.1, track: "voice", dialogue: true },
          { at: 13, name: "m", gain: 0, length: 0.1, muted: true },
          { at: 25, name: "past", gain: 0, length: 0.1 },
        ],
      }),
      library: () => [{ name: "u", seconds: 120 }],
      durationOf: () => 120,
      span: () => [0, 0],
      voice: () => [],
    });
    await mixer.renderFilm(async (c) => c.destination);
    assert.deepEqual(reqs, ["/api/sfx/u.wav?start=0&dur=6", "v"]);
  } finally {
    envMem.restore();
  }
});
