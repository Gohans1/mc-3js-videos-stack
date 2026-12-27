import { expect, test } from "bun:test";

import { compareLooks, lookLines } from "../review/look.mjs";

const BIN = 0.5;
const quiet = {
  frames: 15,
  camera: { dx: 0, dy: 0, zoom: 1, turn: 0 },
  subject: { dx: 0, dy: 0, share: 0 },
  light: { L: 50, a: 0, b: 0 },
  focus: { centre: 0.8, top: 0.8 },
};
const binAt = (t, over = {}) => ({
  ...quiet,
  t,
  camera: over.camera === null ? null : { ...quiet.camera, ...over.camera },
  subject: over.camera === null ? null : { ...quiet.subject, ...over.subject },
  light: { ...quiet.light, ...over.light },
  focus: over.focus === null ? null : { ...quiet.focus, ...over.focus },
});
const video = (to, overAt = () => ({})) =>
  Array.from({ length: Math.round(to / BIN) }, (_, k) => binAt(k * BIN, overAt(k * BIN)));
const during = (from, to, over) => (t) => (t >= from - 1e-9 && t < to - 1e-9 ? over : {});
const look = (ref, ours, scale = 1) => ({ bin: BIN, scale, ref, ours });
const oneShot = [{ from: 0, to: 4 }];

test("compareLooks names a subject that crosses the other way", () => {
  const crossing = (dx) => video(3, () => ({ subject: { dx, dy: 0, share: 0.05 } }));
  const [shot] = compareLooks([{ from: 0, to: 3 }], look(crossing(0.12), crossing(-0.12)));
  expect(shot.findings.filter((f) => f.kind === "CAMERA")).toEqual([]);
  expect(shot.findings.map((f) => f.say)).toContainEqual(
    expect.stringMatching(/reference goes right .* in ours left .*: mirrored/),
  );
});

test("compareLooks reports camera pan/roll/push reversals and ignores sub-threshold drift, cuts, and null gaps", () => {
  const [roll] = compareLooks(
    oneShot,
    look(video(4, () => ({ camera: { turn: 8 } })), video(4, () => ({ camera: { turn: -8 } }))),
  );
  expect(roll.findings.map((f) => f.say)).toEqual([
    "0.00–4.00 s: reference rolls counterclockwise 64°, ours rolls clockwise 64°: mirrored",
  ]);

  const refSplit = video(4, (t) =>
    t >= 1 && t < 1.5 ? { camera: null } : t >= 0.5 && t < 3 ? { camera: { dx: -0.04 } } : {},
  );
  const [splitShot] = compareLooks(oneShot, look(refSplit, video(4, during(0.5, 3, { camera: { dx: 0.04 } }))));
  expect(splitShot.findings.map((f) => [f.from, f.to])).toEqual([[1.5, 3]]);

  const [shortCut] = compareLooks(
    [{ from: 0, to: 0.6 }, { from: 0.6, to: 1.5 }],
    look(video(1.5, () => ({ camera: { dx: -0.04 } })), video(1.5, () => ({ camera: { dx: 0.04 } }))),
  );
  expect(shortCut.findings).toEqual([]);

  const [push] = compareLooks(
    oneShot,
    look(video(4, during(0, 2, { camera: { zoom: 1.05 } })), video(4)),
  );
  expect(push.findings.map((f) => f.say)).toEqual(["0.00–2.00 s: reference pushes in 20% of the frame, ours holds still"]);
});

test("compareLooks judges mirrored subjects while ignoring tiny or orthogonal motion", () => {
  const [mirrored] = compareLooks(
    oneShot,
    look(
      video(4, during(0, 2, { subject: { dx: 0.05, share: 0.05 } })),
      video(4, during(0, 2, { subject: { dx: -0.04, share: 0.03 } })),
    ),
  );
  expect(mirrored.findings.map((f) => f.say)).toEqual([
    "0.00–2.00 s: what moves in the reference goes right 20% of the frame, in ours left 16%: mirrored",
  ]);

  const [tiny] = compareLooks(
    oneShot,
    look(video(4, () => ({ subject: { dx: 0.05, share: 0.05 } })), video(4, () => ({ subject: { dx: -0.05, share: 0.002 } }))),
  );
  expect(tiny.findings).toEqual([]);
});

test("compareLooks flags large light and shallow-focus gaps while ignoring null focus and brief glare", () => {
  const [light] = compareLooks(
    oneShot,
    look(video(4), video(4, () => ({ light: { L: 64, b: -10 } }))),
  );
  expect(light.findings.map((f) => f.say)).toEqual([
    "ours is brighter by 14 L* (64 against 50)",
    "ours is cooler by 10 b* (-10 against 0)",
  ]);

  const [focus] = compareLooks(
    oneShot,
    look(video(4, () => ({ focus: { centre: 0.8, top: 4 } })), video(4, () => ({ focus: { centre: 0.8, top: 0.9 } }))),
  );
  expect(focus.findings.map((f) => `${f.kind} ${f.say}`)).toEqual([
    "FOCUS the reference's top third is 5.0x blurrier than its centre (shallow focus), ours 1.1x",
  ]);

  const [nullFocus] = compareLooks(
    oneShot,
    look(video(4, () => ({ focus: null })), video(4, () => ({ focus: { top: 4 } }))),
  );
  expect(nullFocus.findings).toEqual([]);
});

test("compareLooks weights scaled fitted bins, marks skipped shots, and formats lookLines", () => {
  const [weighted] = compareLooks(
    [{ from: 0, to: 1 }],
    look(video(1, () => ({ camera: { dx: -0.05 } })), video(1.5, () => ({ camera: { dx: 0.02 } })), 1.5),
  );
  expect(weighted.findings[0].say).toBe(
    "0.00–1.00 s: reference pans right 10% of the frame, ours pans left 6%: mirrored",
  );

  const [skipped] = compareLooks(oneShot, look(video(4), []));
  expect(skipped.skipped).toBe("no frames measured in ours");

  const report = compareLooks(
    [{ from: 0, to: 4 }, { from: 4, to: 8 }],
    look(video(8, during(0, 2, { camera: { dx: -0.04 } })), video(8, during(0, 2, { camera: { dx: 0.04 } }))),
  );
  const lines = lookLines(report);
  expect(lines[0]).toBe("## Look per shot");
  expect(lines.at(-1)).toBe("Look differences flagged in 1 of 2 shots");
});
