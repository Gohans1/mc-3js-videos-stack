import { CONTEXTS } from "./blood";
import type { Target } from "./types";

const label = (text: string) => `$q('#access [aria-label^="${text}"]')`;
const field = `$q('#access input')`;

/** Only a sound: open the app, find it, hear it. Needs a vault with the sound "Chest open". */
const sound: Target = {
  id: "sound",
  url: "http://127.0.0.1:8792/",
  screen: `document.documentElement.dataset.ready && ${field}`,
  usable: `document.documentElement.dataset.ready && ${field}`,
  appReady: `document.documentElement.dataset.ready`,
  // The element that plays is never in the page, so nothing in the page can be asked about it.
  inject: `${CONTEXTS} (() => {
    window.__sounding = 0;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      this.addEventListener('playing', () => { window.__sounding += 1 }, { once: true });
      return play.call(this);
    };
  })();`,
  scenarios: [
    {
      id: "findSound",
      reps: 1,
      prepare: [{ tap: `${field}.getBoundingClientRect()` }],
      step: () => ({ type: "chest open", done: { result: label("Chest open") } }),
    },
    {
      id: "playSound",
      reps: 1,
      step: () => ({ tap: `${label("Chest open")}?.getBoundingClientRect()`, done: { heard: `window.__sounding > 0`, result: `$q('#access [aria-label="Copy for AI"]')` } }),
      after: {
        webglContexts: `window.__contexts()`,
        fetchedKB: `performance.getEntriesByType('resource').filter((e) => /\\.(js|wasm)$/.test(new URL(e.name).pathname)).reduce((sum, e) => sum + e.decodedBodySize, 0) / 1024`,
      },
    },
  ],
};

export default sound;
