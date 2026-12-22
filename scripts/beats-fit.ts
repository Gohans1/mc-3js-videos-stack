import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseFileJson } from "../packages/live-studio/src/file-json.ts";
import { projectClock } from "../packages/live-studio/src/project-clock.mjs";
import { compileTiming } from "../packages/live-studio/src/timing.mjs";
import { writeAtomicSync } from "../packages/live-studio/src/voice-map.mjs";

type Word = [string, number, number, number];
type Anchor = { scene: number; heard: number; pinned?: boolean };

const MIN_WINDOW = 0.8;
const SPEED = { min: 0.25, max: 4, ramp: 0.15 };

const easedCurve = (p: number): [number, number][] => [
  [0, 1],
  [SPEED.ramp, p],
  [1 - SPEED.ramp, p],
  [1, 1],
];

const phraseStarts = (built: Word[], heard: Word[]): Anchor[] => {
  const starts = built.flatMap((w, i) => {
    const prev = built[i - 1];
    return !prev || /[.,;:!?…—]["”']?$/.test(prev[0]) || w[1] - prev[2] >= 0.25
      ? [{ scene: w[1], heard: heard[i]![1] }]
      : [];
  });
  return [...starts, { scene: built.at(-1)![2], heard: heard.at(-1)![2] }];
};

const anchorsOf = (built: Word[], heard: Word[], pins: Anchor[]): Anchor[] => {
  const kept: Anchor[] = [{ scene: 0, heard: 0 }];
  const after = (a: Anchor, b: Anchor, gap: number) =>
    b.scene - a.scene >= gap && b.heard > a.heard;
  for (const a of [...phraseStarts(built, heard), ...pins].toSorted((x, y) => x.scene - y.scene)) {
    if (a.pinned) {
      while (kept.length > 1 && !kept.at(-1)!.pinned && !after(kept.at(-1)!, a, MIN_WINDOW))
        kept.pop();
      if (!after(kept.at(-1)!, a, 1e-3))
        throw new Error(`--pin ${a.scene}=${a.heard} is out of order with the pin before it`);
      kept.push(a);
    } else if (after(kept.at(-1)!, a, MIN_WINDOW)) kept.push(a);
  }
  return kept;
};

export function parsePins(pins: string[]): Anchor[] {
  return pins.map((pin) => {
    const [scene, heard] = pin.split("=").map((n) => (n.trim() ? Number(n) : Number.NaN));
    if (!(scene! > 0 && heard! > 0))
      throw new Error(`--pin takes scene=heard seconds, like --pin 10.05=9.85 (got "${pin}")`);
    return { scene: scene!, heard: heard!, pinned: true };
  });
}

export function fitTiming(film: string, built: Word[], heard: Word[], pins: Anchor[]): string {
  const json = (file: string) => parseFileJson(readFileSync(join(film, file), "utf8"));
  const conf = (json("package.json") as { "live-studio"?: { timingTimeline?: string } })[
    "live-studio"
  ];
  const file = conf?.timingTimeline;
  if (!file)
    throw new Error('beats fit writes speeds: set "timingTimeline" under "live-studio" in package.json');
  if ((json("src/edit.json") as { end?: number }).end === undefined)
    throw new Error('beats fit needs "end" in src/edit.json: the picture\'s length in scene seconds');
  const source = projectClock(film, conf, "picture", undefined).basis.sourceDuration;
  const timing = json(file) as Record<string, unknown>;
  const anchors = anchorsOf(built, heard, pins);
  const speeds = anchors
    .slice(1)
    .map((a, i) => ({ from: anchors[i]!.scene, to: a.scene, curve: easedCurve(1) }));
  const clock = () => compileTiming({ ...timing, speeds }, source);
  speeds.forEach((window, i) => {
    let [lo, hi] = [SPEED.min, SPEED.max];
    for (let k = 0; k < 40; k++) {
      window.curve = easedCurve((lo + hi) / 2);
      if (clock().outputAt(window.to) > anchors[i + 1]!.heard) lo = (lo + hi) / 2;
      else hi = (lo + hi) / 2;
    }
    window.curve = easedCurve(Number(((lo + hi) / 2).toFixed(4)));
  });
  const fitted = clock();
  const identity = { speeds: [], freezes: [], cuts: [] as object[], gaps: [] };
  if (fitted.duration < source) identity.cuts.push({ from: fitted.duration, to: source });
  writeAtomicSync(
    join(film, file),
    `${JSON.stringify(
      {
        ...timing,
        speeds,
        layerKinds: {
          ...(timing.layerKinds as object | undefined),
          voice: { base: identity, changes: [] },
        },
      },
      null,
      2,
    )}\n`,
  );
  const missed = anchors
    .slice(1)
    .filter((a) => Math.abs(fitted.outputAt(a.scene) - a.heard) > 0.05)
    .map((a) => `scene ${a.scene} lands at ${fitted.outputAt(a.scene).toFixed(2)}, not ${a.heard}`);
  return [
    `${file}: ${speeds.length} speed windows (the old speeds are replaced), film now ${fitted.duration.toFixed(2)} s heard`,
    ...speeds.map(
      (s, i) =>
        `  scene ${s.from}-${s.to}: x${s.curve[1]![1]} -> heard ${anchors[i + 1]!.heard}`,
    ),
    ...(missed.length
      ? [`out of reach at x${SPEED.min}-x${SPEED.max}, --pin or cut there: ${missed.join("; ")}`]
      : []),
    "the voice keeps its own speed (layerKinds.voice); sounds and captions follow the picture",
    "next: bun run check, then render the changed span; do not run beats voice, it would move the rows off the built picture",
  ].join("\n");
}
