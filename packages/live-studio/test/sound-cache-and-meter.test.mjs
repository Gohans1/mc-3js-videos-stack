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
    constructor() {
      this.currentTime = 1;
      this.sampleRate = 48000;
      this.destination = mkNode();
      this.audioWorklet = {
        addModule: () => addModuleGate,
      };
    }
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
        if (mediaElementSources.has(el)) {
          throw new DOMException(
            "HTMLMediaElement already connected previously to a different MediaElementSourceNode.",
            "InvalidStateError",
          );
        }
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
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, new Set());
          listeners.get(type).add(fn);
        },
        removeEventListener(type, fn) {
          listeners.get(type)?.delete(fn);
        },
        emitEnded() {
          for (const fn of Array.from(listeners.get("ended") ?? [])) fn();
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

  globalThis.window = globalThis;
  globalThis.addEventListener = globalThis.addEventListener ?? (() => {});
  globalThis.removeEventListener = globalThis.removeEventListener ?? (() => {});
  globalThis.Audio = class {
    src = "";
    preload = "";
    addEventListener() {}
    removeEventListener() {}
    pause() {}
    play() {
      return Promise.resolve();
    }
  };
  globalThis.EventSource = class {
    addEventListener() {}
    removeEventListener() {}
  };
  globalThis.document = {
    hidden: false,
    addEventListener() {},
    removeEventListener() {},
    createElement: () => ({ canPlayType: () => "probably", style: {} }),
    querySelector: () => null,
    documentElement: { style: { setProperty() {} } },
  };
  globalThis.matchMedia = () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  globalThis.innerWidth = 1440;
  globalThis.innerHeight = 900;
  globalThis.sessionStorage = storage();
  globalThis.localStorage = storage();
  globalThis.location = new URL("http://localhost:4173/");
  globalThis.GainNode = FakeGainNode;
  globalThis.AudioContext = FakeAudioContext;
  globalThis.OfflineAudioContext = FakeOfflineAudioContext;
  globalThis.AudioWorkletNode = class {
    constructor() {
      Object.assign(this, mkNode());
      this.port = {
        onmessage: null,
        postMessage() {},
        addEventListener() {},
        removeEventListener() {},
        start() {},
      };
    }
  };
  globalThis.__STUDIO_BOOT = { features: { sound: true, cam: true }, tags: {}, small: false };
  globalThis.fetch = fetchImpl;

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

test("the live mixer warms sounds near the playhead without decoding distant clips at startup", async () => {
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
          { at: 40, name: "distant-raw", gain: 0, length: 1 },
        ],
      }),
      library: () => [],
      span: ({ i }) => (i < 2 ? [0, 0.62] : [40, 41]),
      voice: () => [],
    });

    await opening.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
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

    globalThis.__live = { t: 0, shot: 0, drawMs: 0 };
    mixer.warmLiveClips();
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.deepEqual(processed, ["opening"]);
    assert.deepEqual(raw, ["/api/sfx/shotgun.wav"]);

    state.S.t = 40;
    mixer.warmLiveClips();
    await later.promise;
    assert.deepEqual(processed, ["opening", "later"]);
    assert.deepEqual(raw, ["/api/sfx/shotgun.wav", "/api/sfx/distant-raw.wav"]);
  } finally {
    env.restore();
  }
});

test("play at a cold seek waits for the transient and pause cancels the pending start", async () => {
  const request = Promise.withResolvers();
  const response = Promise.withResolvers();
  const env = installSoundGlobals(async (url) => {
    assert.equal(url, "/api/sfx/late.wav");
    request.resolve();
    return response.promise;
  });
  try {
    const { film, state, mixer, store, transport } = await loadSoundBundle();
    state.S.el = {
      audio: { paused: true, readyState: 0, currentTime: 0, volume: 1, pause() {} },
    };
    state.S.render = () => {};
    film.setFilmSource({ DURATION: 60, SHOTS: [], SHOTS_OUT: [] });
    store.set({ liveLanes: true });
    mixer.setLive(true, {
      lanes: () => ({ beds: [], sfx: [{ at: 40, name: "late", gain: 0, length: 0.1 }] }),
      library: () => [],
      span: () => [40, 40.1],
      voice: () => [],
    });

    transport.seekExact(40);
    transport.setPlaying(true);
    await request.promise;
    await Bun.sleep(140);
    transport.tick();
    assert.equal(state.S.t, 40);
    assert.equal(env.sources.filter((source) => source.startOffset !== undefined).length, 0);

    transport.togglePlay();
    assert.equal(state.S.playing, false);

    transport.setPlaying(true);
    response.resolve(new Response(new Uint8Array(64)));
    const deadline = performance.now() + 350;
    while (!env.sources.some((source) => source.startOffset !== undefined) && performance.now() < deadline) {
      await Bun.sleep(10);
    }
    assert.ok(env.sources.some((source) => source.startOffset < 0.1));
    transport.setPlaying(false);
  } finally {
    env.restore();
  }
});

async function timelinePlayback(at, dialogue = false) {
  const { film, state, mixer, store, transport, clock } = await loadSoundBundle();
  const audio = {
    src: "/api/mix.wav", paused: true, readyState: 4, currentTime: 0, volume: 1,
    play() { this.paused = false; return Promise.resolve(); },
    pause() { this.paused = true; },
  };
  state.S.el = { audio };
  state.S.render = () => {};
  film.setFilmSource({ DURATION: 60, SHOTS: [], SHOTS_OUT: [] });
  store.set({ liveLanes: true });
  mixer.setLive(true, {
    lanes: () => ({ beds: [], sfx: [{ at, name: "late", gain: 0, length: 0.1, dialogue }] }),
    library: () => [],
    span: () => [at, at + 0.1],
    voice: () => [],
  });
  return { audio, clock, state, mixer, store, transport };
}

test("continuous playback never stalls for a late cue and starts it on the next tick once decoded", async () => {
  const response = Promise.withResolvers();
  const env = installSoundGlobals(() => response.promise);
  let transport;
  try {
    const setup = await timelinePlayback(2);
    const { audio, clock, state, mixer } = setup;
    transport = setup.transport;
    transport.setPlaying(true);
    audio.currentTime = 1.79;
    clock.tickAudioClock();
    transport.tick();
    assert.equal(audio.paused, false);
    assert.equal(state.S.t, 1.79);
    audio.currentTime = 2.04;
    clock.tickAudioClock();
    transport.tick();
    assert.equal(audio.paused, false);
    assert.equal(state.S.t, 2.04);
    response.resolve(new Response(new Uint8Array(64)));
    await mixer.decoded("late");
    clock.tickAudioClock();
    assert.equal(audio.paused, false);
    assert.ok(env.sources.some((source) => source.startOffset >= 0.03 && source.startOffset < 0.1));
  } finally {
    transport?.setPlaying(false);
    response.resolve(new Response(new Uint8Array(64)));
    await Bun.sleep(0);
    env.restore();
  }
});

for (const dialogue of [false, true]) {
  test("a retryable " + (dialogue ? "processed" : "raw") + " cue stays at the seek point until retry", async () => {
    let requests = 0;
    const env = installSoundGlobals(async (url) => {
      assert.equal(url, dialogue ? "/api/sound/process?bits=16" : "/api/sfx/late.wav");
      return ++requests === 1
        ? new Response(null, { status: 503, headers: { "Retry-After": "6" } })
        : new Response(new Uint8Array(64));
    });
    let transport;
    try {
      const setup = await timelinePlayback(40, dialogue);
      const { audio, state, store } = setup;
      transport = setup.transport;
      transport.seekExact(40);
      transport.setPlaying(true);
      const deadline = performance.now() + 2000;
      while (audio.paused && state.S.playing && performance.now() < deadline) await Bun.sleep(10);
      assert.equal(audio.paused, true);
      assert.equal(state.S.t, 40);
      assert.match(store.get().status, /Press Play to retry/);
      transport.setPlaying(true);
      const retryDeadline = performance.now() + 2000;
      while (audio.paused && performance.now() < retryDeadline) await Bun.sleep(10);
      assert.equal(audio.paused, false);
      assert.equal(requests, 2);
      assert.ok(env.sources.some((source) => source.startOffset === 0));
    } finally {
      transport?.setPlaying(false);
      env.restore();
    }
  });
}

for (const [out, cue] of [[0.5, 0.75], [1.5, 1.75]]) {
  test("looping to " + out + "s does not wait for audio outside the loop", async () => {
    const response = Promise.withResolvers();
    const env = installSoundGlobals(() => response.promise);
    let transport;
    try {
      const setup = await timelinePlayback(cue);
      const { audio, clock, state, store } = setup;
      transport = setup.transport;
      store.set({ inOut: [0, out] });
      transport.setPlaying(true);
      assert.equal(audio.paused, false);
      audio.currentTime = out - 0.2;
      clock.tickAudioClock();
      transport.tick();
      assert.equal(audio.paused, false);
      audio.currentTime = out;
      transport.tick();
      assert.equal(state.S.t, 0);
      assert.equal(audio.paused, false);
    } finally {
      transport?.setPlaying(false);
      response.resolve(new Response(new Uint8Array(64)));
      await Bun.sleep(0);
      env.restore();
    }
  });
}

for (const muteFirst of [true, false]) {
  test("muting " + (muteFirst ? "before Play" : "while audio is loading") + " keeps playback moving", async () => {
    const request = Promise.withResolvers();
    const response = Promise.withResolvers();
    const env = installSoundGlobals(() => {
      request.resolve();
      return response.promise;
    });
    let transport;
    try {
      const setup = await timelinePlayback(40);
      const { audio, state, mixer } = setup;
      transport = setup.transport;
      transport.seekExact(40);
      if (muteFirst) transport.setVolume(0);
      transport.setPlaying(true);
      await request.promise;
      if (!muteFirst) {
        assert.equal(audio.paused, true);
        transport.setVolume(0);
        transport.tick();
      }
      assert.equal(audio.muted, true);
      assert.equal(audio.paused, false);
      audio.currentTime = 40.2;
      transport.tick();
      assert.equal(state.S.t, 40.2);
      response.resolve(new Response(new Uint8Array(64)));
      await mixer.decoded("late");
      await Bun.sleep(0);
      assert.equal(audio.currentTime, 40.2);
    } finally {
      transport?.setPlaying(false);
      response.resolve(new Response(new Uint8Array(64)));
      await Bun.sleep(130);
      env.restore();
    }
  });
}

test("decoded audio reuses recent sources and releases older buffers above its memory budget", async () => {
  const requests = [];
  const env = installSoundGlobals(async (url) => {
    requests.push(url);
    return new Response(new Uint8Array(64));
  }, { audioFrames: 9_000_000 });
  try {
    const { mixer } = await loadSoundBundle();
    assert.ok(await mixer.decoded("old"));
    const recent = await mixer.decoded("recent");
    assert.ok(recent);
    assert.equal(await mixer.decoded("recent"), recent);
    assert.ok(await mixer.decoded("old"));
    assert.deepEqual(requests, ["/api/sfx/old.wav", "/api/sfx/recent.wav", "/api/sfx/old.wav"]);
  } finally {
    env.restore();
  }
});

test("the offline loudness mix only acquires sources used for the rendered film", async () => {
  const raw = [];
  const processed = [];
  const env = installSoundGlobals(async (url, options) => {
    if (url.startsWith("/api/sfx/")) raw.push(url);
    if (url === "/api/sound/process?bits=16") processed.push(JSON.parse(options.body).name);
    return new Response(new Uint8Array(64));
  });
  try {
    const { film, mixer, state, store } = await loadSoundBundle();
    state.S.el = { audio: { muted: false, volume: 1 } };
    film.setFilmSource({ DURATION: 20, SHOTS: [], SHOTS_OUT: [] });
    store.set({ liveLanes: true, solo: ["voice"] });
    const lanes = {
      tracks: [{ id: "muted-track", mute: true }],
      beds: [],
      sfx: [
        { at: 10, name: "untrimmed", gain: 0 },
        { at: 11, name: "used", gain: 0, length: 0.1 },
        { at: 12, name: "voice-fx", gain: 0, length: 0.1, track: "voice", dialogue: true },
        { at: 13, name: "muted-clip", gain: 0, length: 0.1, muted: true },
        { at: 14, name: "muted-lane", gain: 0, length: 0.1, track: "muted-track" },
        { at: 21, name: "past-picture", gain: 0, length: 0.1 },
      ],
    };
    mixer.setLive(true, { lanes: () => lanes, library: () => [], span: () => [0, 0], voice: () => [] });

    assert.equal(await mixer.renderFilm(async (context) => context.destination), lanes);
    assert.deepEqual(
      raw.toSorted((a, b) => a.localeCompare(b)),
      ["/api/sfx/untrimmed.wav", "/api/sfx/used.wav"],
    );
    assert.deepEqual(processed, ["voice-fx"]);
    assert.deepEqual(env.sources.map((source) => source.startWhen), [10, 11, 12]);
  } finally {
    env.restore();
  }
});

test("processed audio keeps peaks when its PCM budget evicts an older clip", async () => {
  const requests = [];
  const env = installSoundGlobals(async (_url, options) => {
    requests.push(JSON.parse(options.body).name);
    return new Response(new Uint8Array(64));
  }, { audioFrames: 9_000_000 });
  try {
    const { processed } = await loadSoundBundle();
    const old = processed.processSpec({ name: "old", dialogue: true }, 60, false);
    const recent = processed.processSpec({ name: "recent", dialogue: true }, 60, false);
    const first = await processed.loadProcessed(old);
    const latest = await processed.loadProcessed(recent);
    assert.ok(first && latest);
    processed.retainProcessed([old, recent]);

    assert.equal(processed.processStatus(old)?.status, "ready");
    assert.equal(processed.processed(old, false), null);
    assert.deepEqual(processed.processedPeaks(old), first.peaks);
    assert.equal(processed.processed(recent, false), latest);
    assert.deepEqual(requests, ["old", "recent"]);

    const reload = processed.loadProcessed(old);
    assert.equal(processed.loadProcessed(old), reload);
    assert.equal(processed.processStatus(old)?.status, "ready");
    const reloaded = await reload;
    assert.ok(reloaded?.buf);

    processed.planProcessed([old]);
    const recentAgain = await processed.loadProcessed(recent);
    assert.ok(recentAgain?.buf);
    assert.equal(processed.processed(old, false), reloaded);
    assert.equal(processed.processed(recent, false), recentAgain);

    const extra = processed.processSpec({ name: "extra", dialogue: true }, 60, false);
    const extraLoaded = await processed.loadProcessed(extra);
    assert.ok(extraLoaded?.buf);
    assert.equal(processed.processed(old, false), reloaded);
    assert.equal(processed.processed(recent, false), null);
    assert.equal(processed.processed(extra, false), extraLoaded);
    assert.deepEqual(requests, ["old", "recent", "old", "recent", "extra"]);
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
  const env = installSoundGlobals(async (input) => {
    const url = typeof input === "string" ? input : input.url;
    if (url.startsWith("/api/sound?used=1")) {
      soundQueryCount++;
      return new Response(
        JSON.stringify({
          version: "v1",
          live: true,
          data: { beds: [], sfx: [{ at: 0.5, name: "sfx_a", gain: 0, try: ["sfx_b"] }] },
          library: [itemA],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url === "/api/sound" || url.startsWith("/api/sound?v=")) {
      soundQueryCount++;
      return new Response(
        JSON.stringify({
          version: "v1",
          live: true,
          data: { beds: [], sfx: [{ at: 0.5, name: "sfx_a", gain: 0, try: ["sfx_b"] }] },
          library: [itemA, itemB],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.startsWith("/api/sfx/")) {
      wavFetches.push(url);
      return new Response(new Uint8Array(64), { status: 200 });
    }
    if (url === "/api/mix.wav") {
      return new Response(new Uint8Array(64), { status: 200 });
    }
    return new Response("null", { status: 200 });
  });

  try {
    const mod = await loadSoundBundle();
    const { state, store, mixer, meter, sound, options, audioMeter } = mod;
    state.S.el = { audio: { currentSrc: "/api/mix.wav", muted: false, volume: 1 } };

    let releaseWorklet;
    env.setAddModulePromise(
      new Promise((res) => {
        releaseWorklet = res;
      }),
    );

    let audioWakes = 0;
    const offWake = state.onWake("audio", () => {
      audioWakes++;
    });

    await sound.loadSound({ usedOnly: true, initial: true });
    assert.ok(soundQueryCount >= 1);
    assert.ok(await mixer.decoded("sfx_a"));
    const fetchesAfterUsed = wavFetches.filter((u) => u.includes("sfx_a")).length;
    assert.equal(fetchesAfterUsed, 1);

    await sound.loadSound();
    assert.ok(await mixer.decoded("sfx_a"));
    assert.equal(wavFetches.filter((u) => u.includes("sfx_a")).length, 1);

    const meterStartPromise = meter.startMeter();
    const wakesBeforeWorkletResolve = audioWakes;
    releaseWorklet();
    await meterStartPromise;
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(
      audioWakes > wakesBeforeWorkletResolve,
      "connectMeter must wake audio when loudness worklet finishes loading",
    );

    for (let i = 0; i < 20 && !store.get().groups.some((g) => g.name === "sfx_a"); i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.ok(
      store.get().groups.some((g) => g.name === "sfx_a"),
      "expected lane group sfx_a",
    );
    state.S.playing = false;
    const wakesBeforeAudition = audioWakes;
    const srcCountBeforeAudition = env.sources.length;
    options.choose("sfx_a", 0);
    await new Promise((r) => setTimeout(r, 20));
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

test("cold Play-start only blocks on clips within 0.25s and preserves warm lookahead pins", async () => {
  const requests = [];
  const gates = new Map();
  const env = installSoundGlobals(async (input) => {
    const url = typeof input === "string" ? input : input.url;
    requests.push(url);
    const gate = gates.get(url);
    if (gate) return gate.promise;
    return new Response(new Uint8Array(64));
  });
  let transport;
  try {
    const { film, state, mixer, store, transport: tr } = await loadSoundBundle();
    transport = tr;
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
    globalThis.__live = { t: 0, shot: 0, drawMs: 0 };
    film.setFilmSource({ DURATION: 60, SHOTS: [], SHOTS_OUT: [] });
    store.set({ liveLanes: true });
    gates.set("/api/sfx/upcoming.wav", Promise.withResolvers());
    mixer.setLive(true, {
      lanes: () => ({
        beds: [],
        sfx: [
          { at: 0, name: "active", gain: 0, length: 10 },
          { at: 0.6, name: "upcoming", gain: 0, length: 0.5 },
          { at: 12, name: "horizon", gain: 0, length: 0.5 },
        ],
      }),
      library: () => [],
      span: () => [0, 1],
      voice: () => [],
    });
    await mixer.decoded("active");
    await mixer.decoded("horizon");
    transport.setPlaying(true);
    assert.equal(audio.paused, false);
    assert.ok(requests.includes("/api/sfx/upcoming.wav"));
    assert.equal(requests.filter((u) => u === "/api/sfx/horizon.wav").length, 1);
    transport.setPlaying(false);
  } finally {
    transport?.setPlaying(false);
    for (const gate of gates.values()) gate.resolve(new Response(new Uint8Array(64)));
    await Bun.sleep(0);
    env.restore();
  }
});

test("unpinned LRU headroom stays available when pinned active tracks exceed 64 MiB", async () => {
  const requests = [];
  const env = installSoundGlobals(async (url) => {
    requests.push(url);
    return new Response(new Uint8Array(64));
  }, { audioFrames: 9_000_000 });
  try {
    const { state, mixer } = await loadSoundBundle();
    state.S.el = { audio: { currentSrc: "/api/mix.wav", muted: false, volume: 1 } };
    mixer.setLive(true, {
      lanes: () => ({
        beds: [],
        sfx: [
          { at: 0, name: "bgm", gain: 0, length: 60 },
          { at: 0, name: "voice", gain: 0, length: 60 },
        ],
      }),
      library: () => [],
      span: () => [0, 60],
      voice: () => [],
    });
    const bgm = await mixer.decoded("bgm");
    const voice = await mixer.decoded("voice");
    assert.ok(bgm && voice);
    const hit1 = await mixer.decoded("hit1");
    assert.ok(hit1);
    mixer.warmLiveClips();
    assert.equal(await mixer.decoded("hit1"), hit1);
    assert.equal(requests.filter((u) => u === "/api/sfx/hit1.wav").length, 1);
    const hit2 = await mixer.decoded("hit2");
    assert.ok(hit2);
    assert.equal(await mixer.decoded("bgm"), bgm);
    assert.equal(await mixer.decoded("voice"), voice);
    assert.ok(await mixer.decoded("hit1"));
    assert.equal(requests.filter((u) => u === "/api/sfx/hit1.wav").length, 2);
  } finally {
    env.restore();
  }
});

test("loadProcessed immediate option skips the 180ms edit debounce", async () => {
  const order = [];
  const env = installSoundGlobals(async (_url, options) => {
    order.push(JSON.parse(options.body).name);
    return new Response(new Uint8Array(64));
  });
  try {
    const { processed } = await loadSoundBundle();
    const slowSpec = processed.processSpec({ name: "debounced", dialogue: true }, 1, false);
    const fastSpec = processed.processSpec({ name: "immediate", dialogue: true }, 1, false);
    const pSlow = processed.loadProcessed(slowSpec);
    const pFast = processed.loadProcessed(fastSpec, { immediate: true });
    await pFast;
    assert.deepEqual(order, ["immediate"]);
    await pSlow;
    assert.deepEqual(order, ["immediate", "debounced"]);
  } finally {
    env.restore();
  }
});

test("mixer resolves untrimmed clips from durationOf and skips mixBuffer when voice is false", async () => {
  const fetched = [];
  const env = installSoundGlobals(async (url) => {
    fetched.push(url);
    return new Response(new Uint8Array(64));
  });
  try {
    const { film, mixer, state, store } = await loadSoundBundle();
    state.S.el = { audio: { currentSrc: "/api/mix.wav", muted: false, volume: 1 } };
    film.setFilmSource({ DURATION: 20, SHOTS: [], SHOTS_OUT: [] });
    store.set({ liveLanes: true });
    const lanes = {
      voice: false,
      beds: [],
      sfx: [{ at: 0, name: "long_bed", gain: 0 }],
    };
    mixer.setLive(true, {
      lanes: () => lanes,
      library: () => [{ name: "long_bed", seconds: 120 }],
      durationOf: (name) => (name === "long_bed" ? 120 : undefined),
      span: () => [0, 120],
      voice: () => [],
    });
    assert.equal(await mixer.renderFilm(async (ctx) => ctx.destination), lanes);
    assert.equal(fetched.includes("/api/mix.wav"), false);
  } finally {
    env.restore();
  }
});

test("measureFinal defers while playing, skips identical audible mixes, and releases off-window buffers", async () => {
  const fetched = [];
  const env = installSoundGlobals(async (url) => {
    fetched.push(url);
    return new Response(new Uint8Array(64));
  });
  try {
    const { film, mixer, meter, state, store } = await loadSoundBundle();
    state.S.el = { audio: { currentSrc: "/api/mix.wav", muted: false, volume: 1 } };
    film.setFilmSource({ DURATION: 50, SHOTS: [], SHOTS_OUT: [] });
    store.set({ liveLanes: true, meter: true, ready: true });
    const lanes = {
      voice: false,
      beds: [],
      sfx: [
        { at: 0, name: "opening", gain: 0, length: 1 },
        { at: 40, name: "distant", gain: 0, length: 1 },
      ],
    };
    mixer.setLive(true, {
      lanes: () => lanes,
      library: () => [],
      span: () => [0, 1],
      voice: () => [],
    });
    await mixer.decoded("opening");
    fetched.length = 0;

    state.S.playing = true;
    meter.measureFinal();
    await Bun.sleep(160);
    assert.equal(fetched.includes("/api/sfx/distant.wav"), false);
    assert.equal(meter.getLoudnessStatus(), "idle");

    meter.measureFinal({ demand: true });
    await Bun.sleep(180);
    assert.equal(fetched.includes("/api/sfx/distant.wav"), false);
    assert.equal(meter.getLoudnessStatus(), "deferred");

    state.S.playing = false;
    const deadline = performance.now() + 3000;
    while (!fetched.includes("/api/sfx/distant.wav") && performance.now() < deadline) {
      await Bun.sleep(20);
    }
    assert.equal(fetched.includes("/api/sfx/distant.wav"), true);
    const settleDeadline = performance.now() + 3000;
    while (meter.getLoudnessStatus() === "measuring" && performance.now() < settleDeadline) {
      await Bun.sleep(20);
    }

    const distantCountAfterFirst = fetched.filter((u) => u === "/api/sfx/distant.wav").length;
    meter.measureFinal({ demand: true });
    await Bun.sleep(200);
    assert.equal(fetched.filter((u) => u === "/api/sfx/distant.wav").length, distantCountAfterFirst);

    const openingBefore = fetched.filter((u) => u === "/api/sfx/opening.wav").length;
    await mixer.decoded("opening");
    assert.equal(fetched.filter((u) => u === "/api/sfx/opening.wav").length, openingBefore);

    await mixer.decoded("distant");
    assert.equal(
      fetched.filter((u) => u === "/api/sfx/distant.wav").length,
      distantCountAfterFirst + 1,
    );
  } finally {
    env.restore();
  }
});

test("measureFinal does not poison fingerprint cache on transient clip failure or abort race", async () => {
  let distantCalls = 0;
  let mode = "fail";
  let gate = null;
  const env = installSoundGlobals(async (url) => {
    if (url === "/api/sfx/distant.wav") {
      distantCalls++;
      if (mode === "fail") return new Response(null, { status: 503, headers: { "retry-after": "6" } });
      if (mode === "gate" && gate) {
        const p = gate.promise;
        gate = null;
        return p;
      }
    }
    return new Response(new Uint8Array(64));
  });
  try {
    const { film, mixer, meter, state, store } = await loadSoundBundle();
    state.S.el = { audio: { currentSrc: "/api/mix.wav", muted: false, volume: 1 } };
    film.setFilmSource({ DURATION: 50, SHOTS: [], SHOTS_OUT: [] });
    store.set({ liveLanes: true, meter: true, ready: true });
    const lanes = {
      voice: false,
      beds: [],
      sfx: [{ at: 40, name: "distant", gain: 0, length: 1 }],
    };
    mixer.setLive(true, {
      lanes: () => lanes,
      library: () => [],
      span: () => [40, 41],
      voice: () => [],
    });

    meter.measureFinal({ demand: true });
    const failDeadline = performance.now() + 2500;
    while (distantCalls < 1 && performance.now() < failDeadline) await Bun.sleep(15);
    const settle1 = performance.now() + 2500;
    while (meter.getLoudnessStatus() === "measuring" && performance.now() < settle1) await Bun.sleep(15);
    assert.equal(distantCalls, 1);

    mixer.releaseFailedAudioReads();
    mode = "gate";
    const currentGate = Promise.withResolvers();
    gate = currentGate;
    meter.measureFinal({ demand: true });
    const gateDeadline = performance.now() + 2500;
    while (distantCalls < 2 && performance.now() < gateDeadline) await Bun.sleep(15);
    assert.equal(distantCalls, 2);

    state.S.playing = true;
    mode = "ok";
    currentGate.resolve(new Response(new Uint8Array(64)));
    await Bun.sleep(0);
    state.S.playing = false;

    const retryDeadline = performance.now() + 3000;
    while (distantCalls < 3 && performance.now() < retryDeadline) await Bun.sleep(15);
    assert.equal(distantCalls, 3);
    const settle2 = performance.now() + 3000;
    while (meter.getLoudnessStatus() === "measuring" && performance.now() < settle2) await Bun.sleep(15);
  } finally {
    env.restore();
  }
});

test("transport tick skips S.dirty when playback time has not changed", async () => {
  const env = installSoundGlobals(async () => new Response(new Uint8Array(64)));
  let transport;
  try {
    const setup = await timelinePlayback(40);
    const { audio, state } = setup;
    transport = setup.transport;
    transport.setPlaying(true);
    state.S.tracksDirty = false;
    audio.currentTime = 1;
    transport.tick();
    assert.equal(state.S.t, 1);
    assert.equal(state.S.dirty, true);
    assert.equal(state.S.tracksDirty, false);
    state.S.dirty = false;
    transport.tick();
    assert.equal(state.S.dirty, false);
    audio.currentTime = 1.04;
    transport.tick();
    assert.equal(state.S.dirty, true);
    assert.equal(state.S.tracksDirty, false);
    transport.seekExact(2);
    assert.equal(state.S.tracksDirty, false);
  } finally {
    transport?.setPlaying(false);
    await Bun.sleep(0);
    env.restore();
  }
});

test("mixer slices long WAV clips with margin, subtracts sliceStart, re-slices on trim expansion, and renders offline accurately", async () => {
  const fetched = [];
  const env = installSoundGlobals(async (input) => {
    const url = typeof input === "string" ? input : input.url;
    fetched.push(url);
    const parsed = new URL(url, "http://localhost");
    const startParam = parsed.searchParams.get("start");
    const durParam = parsed.searchParams.get("dur");
    if (startParam !== null && durParam !== null) {
      const frames = Math.round(Number(durParam) * 48000);
      const body = new Uint8Array(4);
      new DataView(body.buffer).setUint32(0, frames, true);
      return new Response(body, {
        status: 200,
        headers: {
          "x-audio-slice-start": startParam,
          "x-audio-full-duration": "200",
        },
      });
    }
    const body = new Uint8Array(4);
    new DataView(body.buffer).setUint32(0, 200 * 48000, true);
    return new Response(body, { status: 200 });
  });
  const origDecode = globalThis.AudioContext.prototype.decodeAudioData;
  globalThis.AudioContext.prototype.decodeAudioData = function (arrayBuffer) {
    const frames = arrayBuffer?.byteLength === 4 ? new DataView(arrayBuffer).getUint32(0, true) : 4800;
    const ch = new Float32Array(Math.min(frames, 4800));
    ch[0] = 0.25;
    return Promise.resolve({
      sampleRate: 48000,
      numberOfChannels: 1,
      length: frames,
      duration: frames / 48000,
      getChannelData: () => ch,
    });
  };
  try {
    const { film, mixer, state, store, clock } = await loadSoundBundle();
    const audio = {
      src: "/api/mix.wav",
      currentSrc: "/api/mix.wav",
      muted: false,
      volume: 1,
      currentTime: 0,
      readyState: 4,
      playbackRate: 1,
      paused: false,
    };
    state.S.el = { audio };
    film.setFilmSource({ DURATION: 60, SHOTS: [], SHOTS_OUT: [] });
    store.set({ liveLanes: true });

    let currentLanes = {
      voice: false,
      beds: [{ name: "long_bgm", from: 0, to: 10, start: 30, gain: 0, fadeIn: 0, fadeOut: 0 }],
      sfx: [],
    };
    mixer.setLive(true, {
      lanes: () => currentLanes,
      library: () => [{ name: "long_bgm", seconds: 200 }],
      durationOf: (name) => (name === "long_bgm" ? 200 : undefined),
      span: () => [0, 10],
      voice: () => [],
    });

    await Bun.sleep(20);
    assert.deepEqual(fetched, ["/api/sfx/long_bgm.wav?start=25&dur=20"]);

    state.S.playing = true;
    clock.tickAudioClock();
    const firstSource = env.sources.find((s) => s.startOffset !== undefined);
    assert.ok(firstSource);
    assert.equal(firstSource.startOffset, 5);
    state.S.playing = false;

    currentLanes = {
      voice: false,
      beds: [{ name: "long_bgm", from: 0, to: 15, start: 27, gain: 0, fadeIn: 0, fadeOut: 0 }],
      sfx: [],
    };
    mixer.replan();
    await Bun.sleep(80);
    mixer.warmLiveClips();
    await Bun.sleep(20);
    assert.equal(fetched.length, 1);

    const beforeTrimSources = env.sources.length;
    state.S.playing = true;
    clock.tickAudioClock();
    const trimmedSource = env.sources.slice(beforeTrimSources).find((s) => s.startOffset !== undefined);
    assert.ok(trimmedSource);
    assert.equal(trimmedSource.startOffset, 2);
    state.S.playing = false;

    currentLanes = {
      voice: false,
      beds: [{ name: "long_bgm", from: 0, to: 30, start: 27, gain: 0, fadeIn: 0, fadeOut: 0 }],
      sfx: [],
    };
    mixer.replan();
    await Bun.sleep(80);
    mixer.warmLiveClips();
    await Bun.sleep(20);
    assert.deepEqual(fetched, [
      "/api/sfx/long_bgm.wav?start=25&dur=20",
      "/api/sfx/long_bgm.wav?start=22&dur=40",
    ]);

    const beforeExpandSources = env.sources.length;
    state.S.playing = true;
    clock.tickAudioClock();
    const expandedSource = env.sources.slice(beforeExpandSources).find((s) => s.startOffset !== undefined);
    assert.ok(expandedSource);
    assert.equal(expandedSource.startOffset, 5);
    state.S.playing = false;

    const beforeOfflineSources = env.sources.length;
    const rendered = await mixer.renderFilm(async (ctx) => ctx.destination);
    assert.equal(rendered, currentLanes);
    const offlineSource = env.sources.slice(beforeOfflineSources).find((s) => s.startOffset !== undefined);
    assert.ok(offlineSource);
    assert.equal(offlineSource.startOffset, 5);

    const fullBuf = await mixer.decoded("long_bgm");
    assert.ok(fullBuf);
    assert.equal(fullBuf.duration, 200);
    assert.ok(fetched.includes("/api/sfx/long_bgm.wav"));
  } finally {
    globalThis.AudioContext.prototype.decodeAudioData = origDecode;
    env.restore();
  }
});

test("mixer keeps disjoint slices for multiple clips referencing different ranges of the same long WAV", async () => {
  const fetched = [];
  const env = installSoundGlobals(async (input) => {
    const url = typeof input === "string" ? input : input.url;
    fetched.push(url);
    const parsed = new URL(url, "http://localhost");
    const startParam = parsed.searchParams.get("start");
    const durParam = parsed.searchParams.get("dur");
    const frames = Math.round(Number(durParam ?? 200) * 48000);
    const body = new Uint8Array(4);
    new DataView(body.buffer).setUint32(0, frames, true);
    return new Response(body, {
      status: 200,
      headers:
        startParam !== null && durParam !== null
          ? { "x-audio-slice-start": startParam, "x-audio-full-duration": "200" }
          : undefined,
    });
  });
  const origDecode = globalThis.AudioContext.prototype.decodeAudioData;
  globalThis.AudioContext.prototype.decodeAudioData = function (arrayBuffer) {
    const frames = arrayBuffer?.byteLength === 4 ? new DataView(arrayBuffer).getUint32(0, true) : 4800;
    const ch = new Float32Array(Math.min(frames, 4800));
    ch[0] = 0.25;
    return Promise.resolve({
      sampleRate: 48000,
      numberOfChannels: 1,
      length: frames,
      duration: frames / 48000,
      getChannelData: () => ch,
    });
  };
  try {
    const { film, mixer, state, store, clock } = await loadSoundBundle();
    state.S.el = {
      audio: {
        src: "/api/mix.wav",
        currentSrc: "/api/mix.wav",
        muted: false,
        volume: 1,
        currentTime: 0,
        readyState: 4,
        playbackRate: 1,
        paused: false,
      },
    };
    film.setFilmSource({ DURATION: 60, SHOTS: [], SHOTS_OUT: [] });
    store.set({ liveLanes: true });
    mixer.setLive(true, {
      lanes: () => ({
        voice: false,
        beds: [],
        sfx: [
          { at: 0, name: "long_bgm", start: 10, length: 5, gain: 0 },
          { at: 0, name: "long_bgm", start: 150, length: 5, gain: 0 },
        ],
      }),
      library: () => [{ name: "long_bgm", seconds: 200 }],
      durationOf: (name) => (name === "long_bgm" ? 200 : undefined),
      span: () => [0, 5],
      voice: () => [],
    });
    await Bun.sleep(30);
    assert.deepEqual(fetched, [
      "/api/sfx/long_bgm.wav?start=5&dur=15",
      "/api/sfx/long_bgm.wav?start=145&dur=15",
    ]);
    state.S.playing = true;
    clock.tickAudioClock();
    const offsets = env.sources.map((s) => s.startOffset).filter((o) => o !== undefined);
    assert.deepEqual(offsets, [5, 5]);
    state.S.playing = false;
  } finally {
    globalThis.AudioContext.prototype.decodeAudioData = origDecode;
    env.restore();
  }
});
