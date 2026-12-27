import * as THREE from "three";

import { DEG, FPS } from "./stage";

const SHORTEST_POSTURE = 0.3;

export type Posture = "stand" | "crouch" | "kneel" | "sitSeat" | "sitFloor" | "allFours" | "lie";

export interface Hand {
  at: THREE.Vector3;
  onFloor: boolean;
  atHead: boolean;
}

export interface Moment {
  posture: Posture;
  root: THREE.Vector3;
  forward: THREE.Vector3;
  yaw: number;
  pitch: number;
  gazeYaw: number;
  chest: THREE.Vector3;
  neck: number;
  crown: number;
  base: number;
  hands: [right: Hand, left: Hand];
  energy: number;
}

interface Run<T> {
  label: T;
  from: number;
  to: number;
}
type Stretch = [from: number, to: number, what: string];

export const wrap = (deg: number) => THREE.MathUtils.euclideanModulo(deg + 180, 360) - 180;

export function runsOf<T>(labels: readonly T[]): Run<T>[] {
  const runs: Run<T>[] = [];
  labels.forEach((label, i) => {
    const last = runs.at(-1);
    if (last && last.label === label) last.to = i;
    else runs.push({ label, from: i, to: i });
  });
  return runs;
}

const lengthOf = (run: Run<unknown>) => run.to - run.from + 1;

function steadyRuns<T>(labels: readonly T[], shortest: number): Run<T>[] {
  let runs = runsOf(labels);
  while (runs.length > 1) {
    const short = runs.reduce((a, b) => (lengthOf(b) < lengthOf(a) ? b : a));
    if (lengthOf(short) >= shortest) break;
    const k = runs.indexOf(short);
    const prev = runs[k - 1];
    const next = runs[k + 1];
    const into = !prev ? next! : !next ? prev : lengthOf(prev) >= lengthOf(next) ? prev : next;
    into.from = Math.min(into.from, short.from);
    into.to = Math.max(into.to, short.to);
    runs.splice(k, 1);
    runs = runs.reduce<Run<T>[]>((out, run) => {
      const last = out.at(-1);
      if (last && last.label === run.label) last.to = run.to;
      else out.push(run);
      return out;
    }, []);
  }
  return runs;
}

const smooth = (values: readonly number[], reach: number) =>
  values.map((_, i) => {
    const near = values.slice(Math.max(0, i - reach), i + reach + 1);
    return near.reduce((a, b) => a + b, 0) / near.length;
  });

const rateOf = <T>(items: readonly T[], change: (now: T, before: T) => number, reach: number) =>
  smooth(
    items.map((now, i) => (i ? change(now, items[i - 1]!) * FPS : 0)),
    reach,
  );

const words = (...said: (string | false)[]) => said.filter(Boolean).join(", ");

function handWords(m: Moment, k: 0 | 1, speed: number): string {
  const hand = m.hands[k];
  const act = speed > 1.5 ? "fast" : speed > 0.35 ? "moving" : "";
  if (m.posture === "lie")
    return words(
      hand.onFloor
        ? "on the floor"
        : hand.at.y - m.chest.y > 0.25
          ? "raised"
          : "resting on his body",
      act,
    );
  const away = hand.at.clone().sub(m.chest);
  const ahead = away.dot(m.forward);
  const side = Math.abs(away.x * m.forward.z - away.z * m.forward.x);
  const height = (hand.at.y - m.base) / Math.max(0.2, m.neck - m.base);
  const where = hand.onFloor
    ? "on the floor"
    : hand.at.y > m.crown
      ? "above his head"
      : hand.atHead
        ? "at his head"
        : height < 0.3
          ? "low"
          : height < 0.62
            ? "at hip height"
            : height < 0.9
              ? "at chest height"
              : "at face height";
  const hangs = (where === "low" || where === "at hip height") && !act;
  if (hangs && m.posture.startsWith("sit") && ahead < 0.55) return "resting on his lap";
  if (hangs && ahead < 0.2 && side < 0.45) return "down at his side";
  return words(where, ahead > 0.3 ? "reaching forward" : side > 0.45 && "out to the side", act);
}

const paceWord = (speed: number) =>
  speed < 0.6 ? "edges" : speed < 1.8 ? "walks" : speed < 4 ? "runs" : "sprints";

const headingWord = (deg: number) =>
  Math.abs(deg) < 45
    ? "forward"
    : Math.abs(deg) > 135
      ? "backward"
      : deg > 0
        ? "to his left"
        : "to his right";

const gazeWord = ({ pitch, gazeYaw }: Moment) => {
  const height = pitch < -50 ? "far down" : pitch < -20 ? "down" : pitch > 20 ? "up" : "";
  const side = gazeYaw > 35 ? "left" : gazeYaw < -35 ? "right" : "";
  return [height, side].filter(Boolean).join("-") || "ahead";
};

const tempoWord = (energy: number) =>
  energy < 6
    ? "still"
    : energy < 18
      ? "gentle"
      : energy < 45
        ? "moderate"
        : energy < 110
          ? "fast"
          : "violent";

const second = (frame: number) => +(frame / FPS).toFixed(1);

const stretches = (
  labels: readonly string[],
  shortest: number,
  note: (run: Run<string>) => string = () => "",
): Stretch[] =>
  steadyRuns(labels, shortest)
    .filter((run) => run.label)
    .map((run) => [second(run.from), second(run.to + 1), run.label + note(run)]);

export function timelineOf(moments: readonly Moment[]) {
  let turned = 0;
  const yaw = moments.map((m, i) => (turned += i ? wrap(m.yaw - moments[i - 1]!.yaw) : m.yaw));
  const vx = rateOf(moments, (a, b) => a.root.x - b.root.x, 5);
  const vz = rateOf(moments, (a, b) => a.root.z - b.root.z, 5);
  const moves = moments.map(({ forward: f }, i) => {
    const speed = Math.hypot(vx[i]!, vz[i]!);
    if (speed < 0.2) return "";
    const heading = Math.atan2(f.z * vx[i]! - f.x * vz[i]!, f.x * vx[i]! + f.z * vz[i]!) * DEG;
    return `${paceWord(speed)} ${headingWord(heading)}`;
  });
  const walked = ({ from, to }: Run<string>) => {
    let sum = 0;
    for (let i = from + 1; i <= to; i++) {
      const [a, b] = [moments[i - 1]!.root, moments[i]!.root];
      sum += Math.hypot(b.x - a.x, b.z - a.z);
    }
    return ` ${sum.toFixed(1)} m`;
  };
  const turnedIn = ({ from, to }: Run<string>) => Math.abs(yaw[to]! - yaw[from]!);
  const turning = rateOf(yaw, (a, b) => a - b, 5).map((rate) =>
    rate > 30 ? "turns left" : rate < -30 ? "turns right" : "",
  );
  const hand = (k: 0 | 1) => {
    const speed = rateOf(
      moments.map((m) => m.hands[k].at.clone().sub(m.chest)),
      (a, b) => a.distanceTo(b),
      3,
    );
    return stretches(
      moments.map((m, i) => handWords(m, k, speed[i]!)),
      15,
    );
  };
  return {
    body: stretches(
      moments.map((m) => m.posture),
      SHORTEST_POSTURE * FPS,
    ),
    moves: stretches(moves, 15, walked),
    turns: steadyRuns(turning, 8)
      .filter((run) => run.label && turnedIn(run) >= 20)
      .map((run): Stretch => [
        second(run.from),
        second(run.to + 1),
        `${run.label} ${turnedIn(run).toFixed(0)} deg`,
      ]),
    gaze: stretches(moments.map(gazeWord), 15),
    handR: hand(0),
    handL: hand(1),
    tempo: stretches(
      smooth(
        smooth(
          moments.map((m) => m.energy),
          8,
        ),
        15,
      ).map(tempoWord),
      30,
    ),
  };
}

export function posturesOf(moments: readonly Moment[]) {
  const all = moments.map((m) => m.posture);
  const runs = runsOf(all);
  const long = runs.filter((run) => lengthOf(run) / FPS >= SHORTEST_POSTURE);
  const kept = long.length ? long : [runs.reduce((a, b) => (lengthOf(b) > lengthOf(a) ? b : a))];
  const most = (some: readonly Posture[]) =>
    some.reduce((a, b) =>
      some.filter((x) => x === b).length > some.filter((x) => x === a).length ? b : a,
    );
  const edge = Math.max(1, Math.round(0.2 * FPS));
  return {
    start: most(all.slice(0, edge)),
    end: most(all.slice(-edge)),
    seq: runsOf(kept.map((run) => run.label)).map((run) => run.label),
  };
}
