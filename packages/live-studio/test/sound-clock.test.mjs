import assert from "node:assert/strict";
import { test } from "node:test";

test("audio cues start once at their intended clock time through subsecond stalls", async () => {
  const keys = ["window", "sessionStorage", "AudioContext"];
  const previous = keys.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
  let tick;
  globalThis.window = {
    setInterval(fn) {
      tick = fn;
      return setInterval(() => {}, 1000);
    },
  };
  globalThis.sessionStorage = { getItem: () => null };
  globalThis.AudioContext = class {
    currentTime = 0;
    createGain() {
      return {
        gain: {},
        connect() {
          return this;
        },
      };
    }
  };
  try {
    const { S } = await import("../app/core/state.ts");
    const clock = await import("../app/sound/clock.ts?stalled-cues");
    const context = clock.getAudioCtx();
    const audio = { paused: false, currentTime: 0, playbackRate: 1, readyState: 4, volume: 1 };
    const previousElements = S.el;
    S.el = { audio };
    const starts = [];
    let targets = [];
    clock.addPlayer({
      tick(window) {
        for (const at of targets) if (window.due(at)) starts.push(window.when(at));
      },
      reset() {},
    });
    try {
      const offsets = [0, 0.0625, 0.3125, 0.4375, 0.6875, 0.9375, 1.0625, 1.375];
      for (const speed of [0.5, 0.75, 1, 1.25, 2]) {
        for (const gap of [0.0625, 0.4375, 0.75, 0.9375]) {
          targets = offsets.map((offset) => 8 + offset * speed);
          starts.length = 0;
          audio.playbackRate = speed;
          S.playing = true;
          for (let elapsed = 0; elapsed <= 2; elapsed += gap) {
            context.currentTime = 16 + elapsed;
            audio.currentTime = 8 + elapsed * speed;
            tick();
          }
          S.playing = false;
          assert.deepEqual(
            starts,
            offsets.map((offset) => 16 + offset),
            `rate ${speed}, gap ${gap}`,
          );
        }
      }
    } finally {
      S.playing = false;
      S.el = previousElements;
    }
  } finally {
    keys.forEach((key, index) => {
      if (previous[index]) Object.defineProperty(globalThis, key, previous[index]);
      else delete globalThis[key];
    });
  }
});
