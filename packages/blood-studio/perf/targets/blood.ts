import type { Target } from "./types";

const label = (text: string) => `$q('#access [aria-label="${text}"]')`;
const rect = (text: string) => `${label(text)}?.getBoundingClientRect()`;
const pressed = (text: string) => `${label(text)}?.getAttribute('aria-pressed') === 'true'`;
const cards = `$all('#access button').filter((e) => e.offsetHeight > 100 && e.offsetWidth < 400)`;
const images = `$visibleImagesDone('#portals > img')`;
const field = `$q('#access input')`;
const go = (path: string, ready: string) => ({ eval: `location.hash = '#/${path}'`, done: { ready } });

/** Counts the WebGL contexts that are alive: a room that was left has to give its own back. */
export const CONTEXTS = `(() => {
  const made = [];
  for (const { prototype } of [HTMLCanvasElement, OffscreenCanvas]) {
    const get = prototype.getContext;
    prototype.getContext = function (type, ...rest) {
      const context = get.call(this, type, ...rest);
      if (context && /webgl/.test(type) && !made.includes(context)) made.push(context);
      return context;
    };
  }
  window.__contexts = () => made.filter((context) => !context.isContextLost()).length;
})();`;

const FOLDERS = ["Camera", "People", "Motion", "Animals", "Everything"];
const DANCES = ["The Floss", "Take the L", "Fresh", "Hype", "Scenario"];

const blood: Target = {
  id: "blood",
  url: "http://127.0.0.1:8791/",
  screen: `document.documentElement.dataset.ready && ${cards}.length >= 12`,
  usable: `document.documentElement.dataset.ready && ${cards}.length >= 12 && ${images}`,
  appReady: `document.documentElement.dataset.ready`,
  inject: `${CONTEXTS} window.__wheel = 0; addEventListener('wheel', (e) => { window.__wheel += e.deltaY }, { capture: true, passive: true });`,
  scenarios: [
    {
      id: "switchCategory",
      reps: FOLDERS.length,
      step: (rep) => {
        const name = FOLDERS[rep % FOLDERS.length]!;
        const result = `${pressed(name)} && ${cards}.length > 0`;
        return { tap: rect(name), done: { feedback: pressed(name), result, images: `${result} && ${images}` } };
      },
    },
    {
      id: "openItem",
      reps: DANCES.length,
      prepare: [go("in/Motion/Dances", `${pressed("Dances")} && ${label(DANCES[0]!)}`)],
      reset: () => [go("in/Motion/Dances", `!${label("Copy for AI")} && ${label(DANCES[0]!)}`)],
      step: (rep) => {
        const name = DANCES[rep % DANCES.length]!;
        const open = `${pressed(name)} && ${label("Copy for AI")}`;
        return {
          tap: rect(name),
          done: {
            feedback: pressed(name),
            result: open,
            stage: `${open} && $q('#portals canvas')?.offsetWidth > 0 && getComputedStyle($q('#portals [role="status"]')).display === 'none'`,
          },
        };
      },
    },
    {
      id: "leaveStage",
      reps: 1,
      prepare: [go("in/Motion/Dances", `${pressed("Dances")} && ${label(DANCES[0]!)}`), { tap: rect(DANCES[0]!), done: { stage: `window.__contexts() > 0` } }],
      step: () => ({ eval: `document.body.dispatchEvent(new KeyboardEvent('keydown')); location.hash = '#/'`, done: { result: `!${label("Copy for AI")} && ${cards}.length > 0` } }),
      after: { webglContextsLeft: `new Promise((done) => setTimeout(() => done(window.__contexts()), 12_000))` },
    },
    {
      id: "search",
      reps: 3,
      reset: () => [
        go("all", `!${label("Copy for AI")} && ${field}`),
        { tap: `${field}.getBoundingClientRect()` },
        { eval: `(() => { const f = ${field}; f.select(); document.execCommand('delete') })()`, done: { cleared: `${field}.value === '' && ${cards}.length > 30` } },
      ],
      step: () => {
        const found = `${field}.value === 'desk' && ${label("Executive Desk")} && !${label("Top-Down")}`;
        return { type: "desk", done: { result: found, images: `${found} && ${images}` } };
      },
    },
  ],
  scroll: {
    prepare: [
      { eval: `location.hash = '#/in/People'` },
      { eval: `location.hash = '#/all'`, done: { list: `${pressed("Everything")} && ${cards}.length > 30` } },
    ],
    region: `({ x: 700, y: 700, width: 2, height: 2 })`,
    position: `window.__wheel`,
    max: `6000`,
  },
};

export default blood;
