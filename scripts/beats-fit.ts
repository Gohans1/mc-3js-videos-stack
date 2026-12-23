import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parseFileJson } from "../packages/live-studio/src/file-json.ts";
import { compileLayerTiming } from "../packages/live-studio/src/layer-timing.mjs";
import {
  LINKAGE_DEFAULTS,
  LINKAGE_KINDS,
  recordLinkage,
  timingPlan,
} from "../packages/live-studio/src/linkage.mjs";
import { projectClock } from "../packages/live-studio/src/project-clock.mjs";
import { commitToolEdits, openToolEdit } from "../packages/live-studio/src/tool-write.ts";
import { compileTiming, type Timing } from "../packages/live-studio/src/timing.mjs";
import { unheardWarnings } from "./voice/heard.ts";

type Word = [string, number, number, number];
type Anchor = { scene: number; heard: number; pinned?: boolean; label?: string };
type Bed = { from: number; to: number; gainKeys?: { t: number }[]; beats?: number[] };
type Sound = {
  narration?: string;
  beds?: Bed[];
  sfx?: { name?: string; length?: number; _narration?: boolean }[];
};

const MIN_WINDOW = 0.8;
const LANDED = 0.1;
const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
const SPEED = { min: 0.25, max: 4, ramp: 0.15 };

const easedCurve = (p: number): [number, number][] => [
  [0, 1],
  [SPEED.ramp, p],
  [1 - SPEED.ramp, p],
  [1, 1],
];

const endsPhrase = (word: string) => /[.,;:!?…—]["”']?$/.test(word);
const named = (built: Word[], i: number) => {
  const first = built.slice(i, i + 4);
  const end = first.findIndex((w) => endsPhrase(w[0]));
  return `"${first
    .slice(0, end < 0 ? first.length : end + 1)
    .map((w) => w[0])
    .join(" ")}"`;
};

const phraseStarts = (built: Word[], heard: (Word | null)[]): Anchor[] => {
  let opening = false;
  const starts = built.flatMap((w, i) => {
    const prev = built[i - 1];
    opening ||= !prev || endsPhrase(prev[0]) || w[1] - prev[2] >= 0.25;
    if (!opening || !heard[i]) return [];
    opening = false;
    return [{ scene: w[1], heard: heard[i]![1], label: named(built, i) }];
  });
  const last = heard.findLastIndex(Boolean);
  if (last < 0)
    throw new Error(
      "none of the words the picture was timed to is heard on the film's narration clips: bun run voice:assemble --clips lays the take again",
    );
  const tail = { scene: built[last]![2], heard: heard[last]![2] };
  return [...starts, { ...tail, label: `the end of "${built[last]![0]}"` }];
};

const anchorsOf = (built: Word[], heard: (Word | null)[], pins: Anchor[]): Anchor[] => {
  const kept: Anchor[] = [{ scene: 0, heard: 0 }];
  const after = (a: Anchor, b: Anchor, gap: number) =>
    b.scene - a.scene >= gap && b.heard > a.heard;
  const starts = phraseStarts(built, heard);
  const end = starts.at(-1)!;
  for (const a of [...starts, ...pins].toSorted((x, y) => x.scene - y.scene)) {
    const wins = a.pinned || a === end;
    if (wins)
      while (kept.length > 1 && !kept.at(-1)!.pinned && !after(kept.at(-1)!, a, MIN_WINDOW))
        kept.pop();
    if (after(kept.at(-1)!, a, wins ? 1e-3 : MIN_WINDOW)) kept.push(a);
    else if (a.pinned)
      throw new Error(`--pin ${a.scene}=${a.heard} is out of order with the pin before it`);
  }
  return kept;
};

const missedPhrases = (
  outputAt: (scene: number) => number,
  anchors: Anchor[],
  starts: Anchor[],
  pins: Anchor[],
  file: string,
) => {
  const unpinned = starts.filter((a) => !pins.some((p) => Math.abs(p.scene - a.scene) < LANDED));
  return [...unpinned, ...pins]
    .toSorted((a, b) => a.scene - b.scene)
    .flatMap((a) => {
      const off = outputAt(a.scene) - a.heard;
      const before = anchors.findLast((k) => k.scene < a.scene)!;
      const speed = (a.scene - before.scene) / (a.heard - before.heard);
      const inReach = speed >= SPEED.min && speed <= SPEED.max;
      if (Math.abs(off) <= LANDED || (inReach && !anchors.some((k) => k.scene === a.scene)))
        return [];
      const by = Math.abs(off).toFixed(2);
      const fix =
        off < 0
          ? `hold {"at": ${a.scene}, "duration": ${by}} in "freezes" of ${file}, or move its narration clip earlier`
          : "cut there, or move its narration clip later";
      return [
        `${a.label ?? "--pin"} at scene ${a.scene} is ${by} s ${off < 0 ? "early" : "late"}: ${fix}`,
      ];
    });
};

export function parsePins(pins: string[]): Anchor[] {
  return pins.map((pin) => {
    const [scene, heard] = pin.split("=").map((n) => (n.trim() ? Number(n) : Number.NaN));
    if (!(scene! > 0 && heard! > 0))
      throw new Error(`--pin takes scene=heard seconds, like --pin 10.05=9.85 (got "${pin}")`);
    return { scene: scene!, heard: heard!, pinned: true };
  });
}

export function fitTiming(
  film: string,
  built: Word[],
  heard: (Word | null)[],
  pins: Anchor[],
  take: { from: string; onFilm: boolean; words: readonly { w: string; s: number; e: number }[] },
): string {
  const json = (file: string) => parseFileJson(readFileSync(join(film, file), "utf8"));
  const conf = (
    json("package.json") as {
      "live-studio"?: { timingTimeline?: string; soundTimeline?: string };
    }
  )["live-studio"];
  const file = conf?.timingTimeline;
  if (!file)
    throw new Error('beats fit writes speeds: set "timingTimeline" under "live-studio" in package.json');
  const edit = json("src/edit.json") as { end?: number };
  if (edit.end === undefined)
    throw new Error('beats fit needs "end" in src/edit.json: the picture\'s length in scene seconds');
  const source = projectClock(film, conf, "picture", undefined).basis.sourceDuration;
  const past = pins.find((pin) => pin.scene > source);
  if (past)
    throw new Error(
      `--pin ${past.scene}=${past.heard} is past the picture's end (edit.json "end": ${source} s of scene)`,
    );
  const timingEdit = openToolEdit(film, file);
  const timing = timingEdit.data<Timing>() ?? (json(file) as Timing);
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
  const picture = clock();

  const next = structuredClone({ ...timing, speeds });
  recordLinkage(next, timingPlan(timing), timingPlan(next), true, LINKAGE_DEFAULTS);
  for (const kind of LINKAGE_KINDS)
    if (!timing.layerKinds?.[kind] && !timing.layers) delete next.layerKinds?.[kind];
  const cuts = picture.duration < source ? [{ from: picture.duration, to: source }] : [];
  const ownClock = { base: { speeds: [], freezes: [], cuts, gaps: [] }, changes: [] };
  next.layerKinds = { ...next.layerKinds, voice: ownClock, audio: ownClock };

  const soundFile = conf.soundTimeline ?? "src/timeline/audio.json";
  const soundEdit = existsSync(join(film, soundFile))
    ? openToolEdit(film, soundFile)
    : undefined;
  const sound = soundEdit?.data<Sound>();
  const was = compileTiming(timing, source);
  const held = compileLayerTiming(timing, source, "audio");
  const move = (t: number, edge: "before" | "after" = "after") =>
    r6(
      Math.min(
        picture.duration,
        picture.outputAt(was.sourceAt(held.outputAt(t, edge), edge), edge),
      ),
    );
  const beds = (sound?.beds ?? []).map((bed) => {
    const from = move(bed.from);
    const inside = (t: number) => r6(move(bed.from + t) - from);
    return {
      ...bed,
      from,
      to: move(bed.to, "before"),
      ...(bed.gainKeys && { gainKeys: bed.gainKeys.map((k) => ({ ...k, t: inside(k.t) })) }),
      ...(bed.beats && { beats: bed.beats.map(inside) }),
    };
  });
  const moved = beds.filter((bed, i) => JSON.stringify(bed) !== JSON.stringify(sound!.beds![i]));

  if (moved.length) soundEdit!.stage((doc: Sound) => ({ ...doc, beds }));
  timingEdit.stage(() => next);
  commitToolEdits(soundEdit, timingEdit);

  const missed = missedPhrases(picture.outputAt, anchors, phraseStarts(built, heard), pins, file);
  const late = LINKAGE_KINDS.filter(
    (kind) => compileLayerTiming(next, source, kind).duration > picture.duration + 0.05,
  );
  const kept = [
    ...(timing.cuts ?? []).map((c) => `cut ${c.from}-${c.to}`),
    ...(timing.freezes ?? []).map((f) => `freeze at ${f.at}`),
  ];
  const narration = (sound?.sfx ?? []).filter(
    (c) => c._narration || (sound!.narration !== undefined && c.name === sound!.narration),
  );
  const narrated = r6(narration.reduce((sum, c) => sum + (c.length ?? 0), 0));
  const endFor = (lastWord: number) => {
    let end = source;
    while (
      end < source + lastWord &&
      compileTiming({ ...timing, speeds }, end).duration < lastWord + 0.05
    )
      end = Math.ceil(end * 10 + 1) / 10;
    return Math.ceil((edit.end! + end - source) * 10 - 1e-6) / 10;
  };
  const unheard = unheardWarnings(film, take.words, {
    laid: take.onFilm,
    end: {
      at: picture.duration,
      fix: (last) => `raise "end" in src/edit.json to ${endFor(last)}, then run this beats fit again`,
    },
  });
  return [
    `${file}: ${speeds.length} speed windows (the old speeds are replaced), film now ${picture.duration.toFixed(2)} s heard`,
    ...speeds.map(
      (s, i) =>
        `  scene ${s.from}-${s.to}: x${s.curve[1]![1]} -> heard ${anchors[i + 1]!.heard}`,
    ),
    ...(missed.length
      ? [`WARN off their word (speeds go x${SPEED.min}-x${SPEED.max}): ${missed.join("; ")}`]
      : []),
    ...unheard.lines,
    "voice: its own clock, so the new take plays unstretched",
    beds.length
      ? `beds: not stretched; from/to of ${moved.length} of ${beds.length} moved with the picture (${soundFile})`
      : "beds: none",
    ...timingEdit.notes,
    ...(soundEdit?.notes ?? []),
    "sfx, captions, overlays, grades: follow the picture, each row stays on its picture moment (a sound there is stretched with it)",
    ...(late.length ? [`still running past the picture's end, shorten those rows: ${late.join(", ")}`] : []),
    ...(kept.length ? [`picture edits kept (scene seconds): ${kept.join(", ")}`] : []),
    `built to: ${take.from}`,
    ...(take.onFilm
      ? []
      : [
          `by hand: put the new take in (edit.json "takes" + bun run voice:assemble, or swap the narration sound)${narration.length ? `; ${soundFile} has ${narration.length} narration clip${narration.length === 1 ? "" : "s"}, ${narrated} s in all` : ""}`,
        ]),
    "by hand: captions match the words at phrase starts only; bun run voice:cues --text prints word-exact ones",
    "next: bun run check, then render the changed span; do not run beats voice, it would move the rows off the built picture",
  ].join("\n");
}
