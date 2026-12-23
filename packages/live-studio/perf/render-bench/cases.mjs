const LIT_SCENE = "scene.add(perspective, parallel);";

export const FILMS = {
  light: { from: "templates/real-film", anchor: LIT_SCENE, template: true, still: 2, six: [0.5, 2, 3.5, 5, 7.5, 9], clip: [3, 5], final: [7, 8] },
  "white-death": { from: "films/white-death", anchor: LIT_SCENE, still: 44, six: [5, 18, 31, 43, 60, 78], clip: [31.5, 33.5], final: [44, 45] },
  "outsmart-boss": { from: "films/outsmart-boss", anchor: LIT_SCENE, still: 10, six: [2, 8, 14, 20, 29, 32], clip: [22, 24], final: [10, 11] },
  "wildlife-crossing": { from: "films/wildlife-crossing", anchor: LIT_SCENE, still: 16, six: [4, 10, 18, 26, 34, 43], clip: [16, 18], final: [30, 31] },
};

export const QUICK_FILMS = {
  tiny: { from: "packages/live-studio/perf/render-bench/tiny", anchor: "scene.add(lamp);", template: true, still: 1, six: [0.2, 0.8, 1.4, 2, 2.6, 3.2], clip: [1, 1.5] },
};

const still = (film) => ["run", "render", "stills", "--at", String(film.still)];
const clip = (film) => ["run", "render", "clip", "--span", film.clip.join(",")];
const STILLS = /^still_.*\.jpg$/;
const SPAN = /^span_.*\.mp4$/;

export const STEPS = {
  "still-cold": { label: "first still, cold shader cache", before: "wipeAll", argv: still, output: STILLS },
  "still-first": { label: "first still, warm shader cache", before: "wipeOutputs", argv: still, output: STILLS },
  "still-repeat": { label: "same still again, nothing changed", before: "keepState", needs: "still-first", argv: still, output: STILLS },
  "still-edit": { label: "still after a one-line edit", before: "editCode", needs: "still-first", argv: still, output: STILLS },
  "six-stills": {
    label: "six stills in one command",
    before: "wipeOutputs",
    argv: (film) => ["run", "render", "stills", "--at", film.six.join(",")],
    output: STILLS,
  },
  "clip-first": { label: "2 s draft clip", before: "wipeOutputs", argv: clip, output: SPAN },
  "clip-edit": { label: "same clip after a one-line edit", before: "editCode", needs: "clip-first", argv: clip, output: SPAN },
  "final-span": {
    label: "1 s final span",
    before: "wipeOutputs",
    argv: (film) => ["run", "render", "final", "--span", film.final.join(",")],
    output: /^final_spans\/span_.*\.mp4$/,
  },
  check: { label: "bun run check", before: "wipeOutputs", argv: () => ["run", "check"], output: null },
};

export const GROUPS = {
  cold: ["still-cold"],
  stills: ["still-first", "still-repeat", "still-edit"],
  six: ["six-stills"],
  clip: ["clip-first", "clip-edit"],
  final: ["final-span"],
  check: ["check"],
};

export const BLOCKING = { film: "tiny", sessions: 4, step: "still-first" };

export const QUICK_GROUPS = ["cold", "stills", "check"];

export const WEEKLY = {
  source:
    "Bash and PowerShell calls in the session digests (scratchpad digests/render/*.txt), 2026-12-16 to 22: " +
    "stills of 1-2 moments 456 (72 identical to the render before), of 3+ moments 358 (23), draft clips full 204 and " +
    "span 110, final 9 full and 10 span, check 213, 76 sessions with a still. First/after-edit and cold/warm splits " +
    "are not in the logs: first = sessions, cold has no weight. A full clip or final is stood in by a 2 s or 1 s span, " +
    "so their hours are understated. stills --check (185) has no case.",
  runs: {
    "still-cold": 0,
    "still-first": 76,
    "still-repeat": 95,
    "still-edit": 384,
    "six-stills": 335,
    "clip-first": 110,
    "clip-edit": 204,
    "final-span": 19,
    check: 213,
  },
};

export const weightsFor = (films) => {
  const weights = {};
  for (const film of films)
    for (const [step, runs] of Object.entries(WEEKLY.runs)) weights[`${film}/${step}`] = runs / films.length;
  return weights;
};
