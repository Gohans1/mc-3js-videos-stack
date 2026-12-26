import { format, type RunFile } from "./report";
import { metricDef } from "./metrics";

export interface Limit {
  metric: RegExp;
  most: number;
  why: string;
}

/**
 * What the app may take, on this PC, as the median of 15 warm starts. "The full Live Studio becomes
 * a part of Blood Studio too" in docs/port/CHARTER.md sets these; loosen one only there, with a reason.
 */
export const LIMITS: Limit[] = [
  { metric: /^load\.warm\.screenMs$/, most: 300, why: "the first screen can be used" },
  { metric: /^screen\.launch\.usableMs$/, most: 500, why: "the native window can be used" },
  { metric: /^input\.(switchCategory|openItem|leaveStage|search|findSound)\.resultMs$/, most: 100, why: "another folder, an opened item, results" },
  { metric: /^screen\.input\.playSound\.heardMs$/, most: 100, why: "a sound is heard after the press, in the native window" },
  { metric: /^input\.playSound\.heardMs$/, most: 100, why: "a sound is heard after the press" },
  { metric: /^input\..*\.(feedbackMs|eventTimingMs)$/, most: 50, why: "every press is answered" },
  // The 3D stage may block longer; everything before an item is opened, and a sound, may not.
  { metric: /^load\.warm\.longestTaskMs$/, most: 50, why: "nothing blocks the page" },
  { metric: /^input\.(switchCategory|search|findSound|playSound)\.longestTaskMs$/, most: 50, why: "nothing blocks the page" },
  // The charter says 0 %. Of twelve threads this is 0.04 %: what no tool shows, not what may be used.
  { metric: /^idle\.default\.cpuMsPerS$/, most: 5, why: "at rest nothing runs" },
  { metric: /^screen\.idle\.cpuMsPerS$/, most: 5, why: "at rest nothing runs" },
  { metric: /^screen\.mem\.afterSound\.processes$/, most: 1, why: "a sound in the native window starts no browser" },
  { metric: /^input\.playSound\.webglContexts$/, most: 0, why: "a sound starts no 3D" },
  { metric: /^input\.leaveStage\.webglContextsLeft$/, most: 0, why: "3D is given back after leaving it" },
];

export interface Verdict {
  limit: Limit;
  metric: string;
  median: number | null;
  sessions: number;
}

/** One row per limited number, and one without a number for a limit nothing was measured for. */
export const verdicts = (files: Pick<RunFile, "summary">[]): Verdict[] =>
  LIMITS.flatMap((limit): Verdict[] => {
    const rows = files.flatMap((file) =>
      Object.entries(file.summary)
        .filter(([id]) => limit.metric.test(id))
        .map(([metric, s]) => ({ limit, metric, median: s.median, sessions: s.n })),
    );
    return rows.length ? rows : [{ limit, metric: limit.metric.source, median: null, sessions: 0 }];
  });

export const kept = ({ median, limit }: Verdict) => median !== null && median <= limit.most;

/** Prints every limit; whether all of them were measured and kept. */
export function checkLimits(files: RunFile[]): boolean {
  const rows = verdicts(files);
  for (const row of rows) {
    const { metric, median, sessions, limit } = row;
    const said = median === null ? "NOT MEASURED" : kept(row) ? "ok    " : "MISSED";
    const unit = median === null ? "" : metricDef(metric).unit;
    console.log(
      `${said} ${metric.padEnd(40)} ${median === null ? "-" : format(median)} of ${format(limit.most)} ${unit}, ${sessions} sessions: ${limit.why}`,
    );
  }
  const noisy = files.flatMap((f) => f.sessions).filter((s) => s.noisy).length;
  if (noisy) console.log(`${noisy} of the sessions ran on a busy computer.`);
  return rows.every(kept);
}
