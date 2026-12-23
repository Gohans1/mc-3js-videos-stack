import type { Step, Target } from "./types";

const card = (label: string) => `$q('.showcase-card[aria-label="${label}"]')`;
const segment = (text: string) => `$text('[data-slot="segmented-control-item"]', '${text}')`;
const scaleItem = (prefix: string) =>
  `$all('[aria-label="Asset Scale"] [data-slot="segmented-control-item"]').find((e) => e.textContent.trim().startsWith('${prefix}'))`;
const tab = (text: string) => `$text('[aria-label="Asset Category"] [role="tab"]', '${text}')`;
const count = `$all('.showcase-card').length`;
const flatGrid = `!$q('[role="tabpanel"] section')`;
const images = `$visibleImagesDone('[role="tabpanel"] .showcase-thumb-img')`;
const scroller = `$all('[role="tabpanel"]').find((p) => p.scrollHeight > p.clientHeight)`;

const openAssets: Step = { tap: segment("Assets"), done: { ready: `${count} > 60` } };

const CATEGORIES = ["Office", "Food", "Home", "Tech", "Urban"];
const PROPS = [
  "Executive Desk",
  "Executive Chair",
  "Lounge Sofa",
  "Bookcase",
  "Filing Cabinet",
];

const react: Target = {
  id: "react",
  url: "http://127.0.0.1:4395/",
  distDir: "packages/camera-lab/dist",
  usable: `${count} >= 40 && $visibleImagesDone('.showcase-thumb-img')`,
  appReady: `window.__cameraLab && $q('canvas')`,
  pause: { eval: "window.__cameraLab.setPlaying(false)", done: { paused: "!window.__cameraLab.getState().playing" } },
  scenarios: [
    {
      id: "openLibrary",
      reps: 1,
      step: () => ({
        tap: segment("Assets"),
        done: {
          result: `${count} > 60`,
          images: `${count} > 60 && ${images}`,
          stage: `window.__cameraLab.getState().domain === 'assets' && !window.__cameraLab.getState().assetLoading`,
        },
      }),
    },
    {
      id: "switchCategory",
      reps: CATEGORIES.length,
      step: (rep) => {
        const name = CATEGORIES[rep % CATEGORIES.length];
        const selected = `${tab(name)}?.getAttribute('aria-selected') === 'true' && ${flatGrid} && ${count} > 0`;
        return { tap: tab(name), done: { result: selected, images: `${selected} && ${images}` } };
      },
    },
    {
      id: "openItem",
      reps: PROPS.length,
      prepare: [{ tap: tab("All"), done: { all: `${count} > 60` } }],
      step: (rep) => {
        const label = PROPS[rep % PROPS.length];
        const pressed = `${card(label)}?.getAttribute('aria-pressed') === 'true'`;
        return {
          tap: card(label),
          done: {
            feedback: pressed,
            result: `${pressed} && !window.__cameraLab.getState().assetLoading && $q('h1')?.textContent === '${label}' && !$q('.showcase-card .animate-spin')`,
          },
        };
      },
    },
    {
      id: "search",
      reps: 3,
      reset: () => [
        {
          eval: `$q('[aria-label="Clear Asset Search"]')?.click()`,
          done: { cleared: `$q('[aria-label="Search Assets"]').value === '' && ${count} > 60` },
        },
        { tap: `$q('[aria-label="Search Assets"]')` },
      ],
      step: () => {
        const found = `$q('[aria-label="Search Assets"]').value === 'desk' && ${flatGrid} && ${count} > 0 && ${count} < 30`;
        return { type: "desk", done: { result: found, images: `${found} && ${images}` } };
      },
    },
    {
      id: "toggleScale",
      reps: 4,
      prepare: [
        { eval: `$q('[aria-label="Clear Asset Search"]')?.click()`, done: { cleared: `${count} > 60` } },
      ],
      step: (rep) => {
        const [prefix, total] = rep % 2 === 0 ? ["Sets", "< 30"] : ["Props", "> 60"];
        return {
          tap: scaleItem(prefix),
          done: { result: `${scaleItem(prefix)}?.hasAttribute('data-checked') && ${count} ${total}` },
        };
      },
    },
    {
      id: "toggleCompare",
      reps: 4,
      prepare: [{ tap: segment("Camera"), done: { camera: `window.__cameraLab.getState().domain === 'camera'` } }],
      step: (rep) => ({
        tap: `$q('[aria-label="Compare A/B"]')`,
        done: { result: `$q('[aria-label="Compare A/B"]')?.getAttribute('aria-pressed') === '${rep % 2 === 0}'` },
      }),
    },
  ],
  scroll: {
    prepare: [
      openAssets,
      { eval: `${scaleItem("All")}?.click()` },
      { eval: `${tab("All")}?.click()` },
      { eval: `(${scroller}).scrollTop = 0` },
    ],
    region: scroller,
    position: `(${scroller}).scrollTop`,
    max: `((p) => p.scrollHeight - p.clientHeight)(${scroller})`,
  },
};

export default react;
