import { afterEach, describe, expect, mock, test } from "bun:test";

const noop = () => {};
const docListeners = new Map();
const fakeDocument = {
  hidden: false,
  addEventListener(type, fn) {
    let set = docListeners.get(type);
    if (!set) {
      set = new Set();
      docListeners.set(type, set);
    }
    set.add(fn);
  },
  removeEventListener(type, fn) {
    docListeners.get(type)?.delete(fn);
  },
  dispatchEvent(event) {
    const type = typeof event === "string" ? event : event?.type;
    for (const fn of docListeners.get(type) ?? []) fn(event);
    return true;
  },
  querySelector: () => null,
  createElement: () => ({
    canPlayType: () => "",
    getContext: () => ({}),
    style: {},
    addEventListener: noop,
    removeEventListener: noop,
    setAttribute: noop,
  }),
  documentElement: { style: {} },
};

const timers = new Set();
if (typeof globalThis.window === "undefined") {
  Object.assign(globalThis, {
    window: globalThis,
    location: { hostname: "localhost", origin: "http://localhost", href: "http://localhost/" },
    innerWidth: 1920,
    innerHeight: 1080,
  });
}
const origSetInterval = globalThis.setInterval;
const origClearInterval = globalThis.clearInterval;
globalThis.window.setInterval = (...args) => {
  const id = origSetInterval(...args);
  timers.add(id);
  return id;
};
globalThis.window.clearInterval = (id) => {
  timers.delete(id);
  return origClearInterval(id);
};
globalThis.document = fakeDocument;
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
let fakeAudioCtxTime = 0;
globalThis.AudioContext = class {
  get currentTime() {
    return fakeAudioCtxTime;
  }
  resume() {
    return Promise.resolve();
  }
  createGain() {
    return {
      gain: {
        value: 1,
        cancelScheduledValues: noop,
        setValueAtTime: noop,
        setTargetAtTime: noop,
      },
      connect() {
        return this;
      },
    };
  }
};

mock.module("loudness-worklet/worklet?url", () => ({ default: "" }));
mock.module("../app/sound/brickwall.worklet.ts?worker&url", () => ({ default: "" }));
mock.module("film/edit", () => ({
  EDIT: { cam: [], fx: {}, text: { items: [], tracks: [] }, look: {}, sound: {}, beats: {} },
  fromSource: (t) => t,
  toSource: (t) => t,
}));
mock.module("film/scene", () => ({
  SHOTS: [{ t: 0 }, { t: 10 }, { t: 20 }],
  SHOTS_OUT: [{ t: 0 }, { t: 10 }, { t: 20 }],
  DURATION: 30,
  applyEdit: noop,
  buildScene: async () => noop,
}));

const { S } = await import("../app/core/state.ts");
const { setFilmSource } = await import("../app/core/filmMeta.ts");
const { set } = await import("../app/core/store.ts");
const { AUDIO_TIME_STEP } = await import("../app/core/time.ts");
const clock = await import("../app/sound/clock.ts");
const {
  resolvePlaybackStallClamp,
  seekExact,
  setPlaying,
  setRate,
  shuttleOn,
  tick,
} = await import("../app/playback/transport.ts");
const { createReviewScrubController } = await import("../app/shell/Transport.tsx");

setFilmSource({
  DURATION: 30,
  SHOTS: [{ t: 0 }, { t: 10 }, { t: 20 }],
  SHOTS_OUT: [{ t: 0 }, { t: 10 }, { t: 20 }],
  applyEdit: noop,
});

const makeFakeAudio = (opts = {}) => {
  const audio = {
    src: opts.src ?? "/api/mix.wav",
    error: null,
    paused: true,
    ended: false,
    seeking: false,
    readyState: opts.readyState ?? 4,
    duration: opts.duration ?? 30,
    currentTime: opts.currentTime ?? 0,
    playbackRate: 1,
    defaultPlaybackRate: 1,
    volume: 1,
    muted: false,
    playCalls: 0,
    pauseCalls: 0,
    addEventListener: noop,
    removeEventListener: noop,
    play() {
      audio.playCalls++;
      audio.paused = false;
      audio.ended = false;
      return Promise.resolve();
    },
    pause() {
      audio.pauseCalls++;
      audio.paused = true;
    },
  };
  return audio;
};

const realPerfNow = performance.now.bind(performance);
let nowMs = 1000;
const setNow = (ms) => {
  nowMs = ms;
  performance.now = () => nowMs;
};

afterEach(() => {
  performance.now = realPerfNow;
  fakeDocument.hidden = false;
  if (S.playing) setPlaying(false);
  S.scrubbing = false;
  S.dragging = null;
  set({ rate: 1, liveLanes: false, muted: true, inOut: null, compareVideoMode: false });
  for (const id of timers) origClearInterval(id);
  timers.clear();
});

describe("resolvePlaybackStallClamp", () => {
  test("passes normal 16ms to 100ms frames through untouched", () => {
    for (const frameMs of [16, 33, 64, 100]) {
      const dt = frameMs / 1000;
      const result = resolvePlaybackStallClamp({
        prevT: 10,
        nextT: 10 + dt,
        lastTickWallMs: 5000,
        nowMs: 5000 + frameMs,
        rate: 1,
        hidden: false,
        playbackEnd: 30,
      });
      expect(result).toEqual({
        nextT: 10 + dt,
        clamped: false,
        resyncAudio: false,
      });
    }
  });

  test("clamps a 15s visible main-thread stall to at most 0.1s * rate and requests audio resync", () => {
    const at1x = resolvePlaybackStallClamp({
      prevT: 12,
      nextT: 27,
      lastTickWallMs: 2000,
      nowMs: 17000,
      rate: 1,
      hidden: false,
      playbackEnd: 30,
    });
    expect(at1x.clamped).toBe(true);
    expect(at1x.resyncAudio).toBe(true);
    expect(at1x.nextT).toBeCloseTo(12.1, 6);
    expect(at1x.nextT - 12).toBeLessThanOrEqual(0.1 * 1 + 1e-9);

    const atHalf = resolvePlaybackStallClamp({
      prevT: 12,
      nextT: 19.5,
      lastTickWallMs: 2000,
      nowMs: 17000,
      rate: 0.5,
      hidden: false,
      playbackEnd: 30,
    });
    expect(atHalf.clamped).toBe(true);
    expect(atHalf.resyncAudio).toBe(true);
    expect(atHalf.nextT).toBeCloseTo(12.05, 6);
    expect(atHalf.nextT - 12).toBeLessThanOrEqual(0.1 * 0.5 + 1e-9);

    const nearEnd = resolvePlaybackStallClamp({
      prevT: 29.95,
      nextT: 45,
      lastTickWallMs: 2000,
      nowMs: 17000,
      rate: 1,
      hidden: false,
      playbackEnd: 30,
    });
    expect(nearEnd.clamped).toBe(true);
    expect(nearEnd.nextT).toBeCloseTo(30 - AUDIO_TIME_STEP, 6);
  });

  test("does not clamp while tab is hidden or before first tick", () => {
    const hiddenResult = resolvePlaybackStallClamp({
      prevT: 10,
      nextT: 25,
      lastTickWallMs: 2000,
      nowMs: 17000,
      rate: 1,
      hidden: true,
      playbackEnd: 30,
    });
    expect(hiddenResult).toEqual({
      nextT: 25,
      clamped: false,
      resyncAudio: false,
    });

    const firstTick = resolvePlaybackStallClamp({
      prevT: 10,
      nextT: 25,
      lastTickWallMs: 0,
      nowMs: 17000,
      rate: 1,
      hidden: false,
      playbackEnd: 30,
    });
    expect(firstTick).toEqual({
      nextT: 25,
      clamped: false,
      resyncAudio: false,
    });
  });

  test("scales shuttle rates > 1x without false clamping normal high-speed frames", () => {
    for (const rate of [2, 4, 8]) {
      const normalFrame = resolvePlaybackStallClamp({
        prevT: 5,
        nextT: 5 + 0.1 * rate,
        lastTickWallMs: 3000,
        nowMs: 3100,
        rate,
        hidden: false,
        playbackEnd: 60,
      });
      expect(normalFrame.clamped).toBe(false);
      expect(normalFrame.resyncAudio).toBe(false);
      expect(normalFrame.nextT).toBeCloseTo(5 + 0.1 * rate, 6);

      const underJumpThreshold = resolvePlaybackStallClamp({
        prevT: 5,
        nextT: 5 + 0.45 * rate,
        lastTickWallMs: 3000,
        nowMs: 3600,
        rate,
        hidden: false,
        playbackEnd: 60,
      });
      expect(underJumpThreshold.clamped).toBe(false);

      const stallFrame = resolvePlaybackStallClamp({
        prevT: 5,
        nextT: 5 + 15 * rate,
        lastTickWallMs: 3000,
        nowMs: 18000,
        rate,
        hidden: false,
        playbackEnd: 60,
      });
      expect(stallFrame.clamped).toBe(true);
      expect(stallFrame.resyncAudio).toBe(true);
      expect(stallFrame.nextT).toBeCloseTo(5.1, 6);
      expect(stallFrame.nextT - 5).toBeLessThanOrEqual(0.1 * rate + 1e-9);
    }
  });
});

describe("transport tick stall recovery", () => {
  test("clamps a 15s visible freeze, resyncs audio element, and re-anchors live audioClock", () => {
    const audio = makeFakeAudio({ currentTime: 10, duration: 30 });
    S.el = { audio, compareVideo: null };
    S.render = noop;
    set({ rate: 1, muted: true, liveLanes: false, compareVideoMode: false, inOut: null });

    let resets = 0;
    const seenNows = [];
    clock.addPlayer({
      reset() {
        resets++;
      },
      tick(w) {
        seenNows.push(w.now);
      },
    });

    setNow(1000);
    fakeAudioCtxTime = 10;
    seekExact(10);
    setPlaying(true);

    setNow(1032);
    fakeAudioCtxTime = 10.032;
    audio.currentTime = 10.032;
    tick();
    expect(S.t).toBeCloseTo(10.032, 4);
    expect(S.playing).toBe(true);

    const resetsBeforeStall = resets;
    setNow(16032);
    fakeAudioCtxTime = 25.032;
    audio.currentTime = 25.032;
    tick();

    expect(S.playing).toBe(true);
    expect(S.t).toBeCloseTo(10.132, 4);
    expect(audio.currentTime).toBeCloseTo(10.132, 4);
    expect(resets).toBeGreaterThan(resetsBeforeStall);
    expect(seenNows.at(-1)).toBeCloseTo(10.132, 3);
  });

  test("re-anchors liveLanes timeline fallback clock cleanly after a visible stall", () => {
    const audio = makeFakeAudio({ src: "", readyState: 0, duration: 0 });
    S.el = { audio, compareVideo: null };
    S.render = noop;
    set({ rate: 1, muted: true, liveLanes: true, compareVideoMode: false, inOut: null });

    const seenNows = [];
    clock.addPlayer({
      reset() {},
      tick(w) {
        seenNows.push(w.now);
      },
    });

    setNow(2000);
    fakeAudioCtxTime = 5;
    seekExact(8);
    setPlaying(true);

    setNow(2050);
    fakeAudioCtxTime = 5.05;
    tick();
    expect(S.t).toBeCloseTo(8.05, 4);

    setNow(17050);
    fakeAudioCtxTime = 20.05;
    tick();

    expect(S.playing).toBe(true);
    expect(S.t).toBeCloseTo(8.15, 4);
    expect(seenNows.at(-1)).toBeCloseTo(8.15, 3);
  });

  test("does not clamp in background tab and does not snap back on visibility return", () => {
    const audio = makeFakeAudio({ currentTime: 4, duration: 30 });
    S.el = { audio, compareVideo: null };
    S.render = noop;
    set({ rate: 1, muted: true, liveLanes: false, compareVideoMode: false, inOut: null });

    setNow(1000);
    seekExact(4);
    setPlaying(true);

    setNow(1033);
    audio.currentTime = 4.033;
    tick();
    expect(S.t).toBeCloseTo(4.033, 4);

    fakeDocument.hidden = true;
    fakeDocument.dispatchEvent({ type: "visibilitychange" });

    setNow(16033);
    audio.currentTime = 19.033;
    tick();
    expect(S.t).toBeCloseTo(19.033, 4);

    fakeDocument.hidden = false;
    fakeDocument.dispatchEvent({ type: "visibilitychange" });

    setNow(17533);
    audio.currentTime = 20.533;
    tick();
    expect(S.t).toBeCloseTo(20.533, 4);
  });

  test("handles 4x forward shuttle frames cleanly without false clamping and still clamps stalls", () => {
    const audio = makeFakeAudio({ currentTime: 2, duration: 30 });
    S.el = { audio, compareVideo: null };
    S.render = noop;
    set({ rate: 1, muted: true, liveLanes: false, compareVideoMode: false, inOut: null });

    setNow(1000);
    seekExact(2);
    shuttleOn(1);
    shuttleOn(1);
    shuttleOn(1);

    setNow(1050);
    audio.currentTime = 2.2;
    tick();
    expect(S.t).toBeCloseTo(2.2, 4);

    setNow(1150);
    audio.currentTime = 2.6;
    tick();
    expect(S.t).toBeCloseTo(2.6, 4);

    setNow(16150);
    audio.currentTime = 29.5;
    tick();
    expect(S.playing).toBe(true);
    expect(S.t).toBeCloseTo(2.7, 4);
    expect(audio.currentTime).toBeCloseTo(2.7, 4);

    setRate(1);
  });

  test("resumes audio if the media element hit EOF during a long visible freeze", () => {
    const audio = makeFakeAudio({ currentTime: 12, duration: 30 });
    S.el = { audio, compareVideo: null };
    S.render = noop;
    set({ rate: 1, muted: true, liveLanes: false, compareVideoMode: false, inOut: null });

    setNow(1000);
    seekExact(12);
    setPlaying(true);

    setNow(1033);
    audio.currentTime = 12.033;
    tick();
    expect(S.t).toBeCloseTo(12.033, 4);

    const playsBefore = audio.playCalls;
    setNow(21033);
    audio.currentTime = 30;
    audio.ended = true;
    audio.paused = true;
    tick();

    expect(S.playing).toBe(true);
    expect(S.t).toBeCloseTo(12.033, 4);
    expect(audio.paused).toBe(false);
    expect(audio.currentTime).toBeCloseTo(12.033, 4);
    expect(audio.playCalls).toBeGreaterThan(playsBefore);
  });

  test("clamps pause position if user pauses immediately after a visible stall", () => {
    const audio = makeFakeAudio({ currentTime: 10, duration: 30 });
    S.el = { audio, compareVideo: null };
    S.render = noop;
    set({ rate: 1, muted: true, liveLanes: false, compareVideoMode: false, inOut: null });

    setNow(1000);
    seekExact(10);
    setPlaying(true);

    setNow(1032);
    audio.currentTime = 10.032;
    tick();

    setNow(16032);
    audio.currentTime = 25.032;
    setPlaying(false);

    expect(S.playing).toBe(false);
    expect(S.t).toBeCloseTo(10.132, 4);
    expect(audio.currentTime).toBeCloseTo(10.132, 4);
  });
});

describe("review-mode PlaybackScrubBar scrubbing", () => {
  const makeRafQueue = () => {
    let nextId = 1;
    const queued = new Map();
    return {
      scheduleFrame(cb) {
        const id = nextId++;
        queued.set(id, cb);
        return id;
      },
      cancelFrame(id) {
        queued.delete(id);
      },
      pending() {
        return queued.size;
      },
      flush() {
        const entries = Array.from(queued.entries());
        queued.clear();
        for (const [, cb] of entries) cb(0);
      },
    };
  };

  test("toggles S.scrubbing during drag, coalesces pointermove via rAF, flushes final seek, and resumes playback", () => {
    const audio = makeFakeAudio({ currentTime: 2, duration: 30 });
    S.el = { audio, compareVideo: null };
    S.render = noop;
    seekExact(2);
    setPlaying(true);

    const raf = makeRafQueue();
    const hovers = [];
    const seeks = [];
    const skims = [];

    const scrub = createReviewScrubController({
      onHover: (pt) => hovers.push(pt),
      scheduleFrame: raf.scheduleFrame,
      cancelFrame: raf.cancelFrame,
      onSeek: (t) => {
        seeks.push(t);
        seekExact(t);
      },
      onSkim: (t) => skims.push(t),
    });

    scrub.start({ t: 5, pct: 16.6 });
    expect(S.scrubbing).toBe(true);
    expect(S.dragging).toEqual({ resume: true });
    expect(S.playing).toBe(false);
    expect(seeks).toEqual([5]);
    expect(skims).toEqual([5]);

    scrub.move({ t: 6, pct: 20 });
    scrub.move({ t: 8, pct: 26.6 });
    scrub.move({ t: 10, pct: 33.3 });
    expect(raf.pending()).toBe(1);
    expect(seeks).toEqual([5]);
    expect(skims).toEqual([5]);
    expect(hovers.length).toBe(1);

    raf.flush();
    expect(seeks).toEqual([5, 10]);
    expect(skims).toEqual([5, 10]);
    expect(hovers.at(-1)).toEqual({ t: 10, pct: 33.3 });

    scrub.move({ t: 14, pct: 46.6 });
    expect(raf.pending()).toBe(1);
    S.dirty = false;
    expect(scrub.finish()).toBe(true);
    expect(scrub.finish()).toBe(false);

    expect(raf.pending()).toBe(0);
    expect(seeks).toEqual([5, 10, 14]);
    expect(S.t).toBeCloseTo(14, 4);
    expect(S.scrubbing).toBe(false);
    expect(S.dragging).toBeNull();
    expect(S.dirty).toBe(true);
    expect(S.playing).toBe(true);
  });

  test("clears S.scrubbing and cancels pending rAF on unmount mid-drag and cancels hover rAF on leave", () => {
    const audio = makeFakeAudio({ currentTime: 0, duration: 30 });
    S.el = { audio, compareVideo: null };
    S.render = noop;
    const raf = makeRafQueue();
    const hovers = [];
    const scrub = createReviewScrubController({
      onHover: (pt) => hovers.push(pt),
      scheduleFrame: raf.scheduleFrame,
      cancelFrame: raf.cancelFrame,
      onSeek: (t) => seekExact(t),
      onSkim: noop,
    });

    scrub.move({ t: 3, pct: 10 });
    expect(raf.pending()).toBe(1);
    scrub.leave();
    expect(raf.pending()).toBe(0);
    expect(hovers.at(-1)).toBeNull();

    scrub.start({ t: 7, pct: 23.3 });
    scrub.move({ t: 9, pct: 30 });
    expect(S.scrubbing).toBe(true);
    expect(raf.pending()).toBe(1);

    scrub.dispose();
    expect(raf.pending()).toBe(0);
    expect(S.scrubbing).toBe(false);
    expect(S.dragging).toBeNull();

    const externalDrag = { resume: false };
    S.dragging = externalDrag;
    scrub.move({ t: 12, pct: 40 });
    raf.flush();
    expect(scrub.finish()).toBe(false);
    expect(S.dragging).toBe(externalDrag);
    scrub.leave();
    expect(hovers.at(-1)).toBeNull();
  });
});
