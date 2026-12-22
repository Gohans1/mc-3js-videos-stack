import { expect, test } from "bun:test";
import { warningCollapser } from "../src/repeated-warnings.mjs";

const run = (lines) => {
  const printed = [];
  const warnings = warningCollapser((line) => printed.push(line));
  for (const line of lines) warnings.say(line);
  const live = printed.length;
  warnings.flush();
  return { live: printed.slice(0, live), summary: printed.slice(live) };
};

test("a warning said again is printed once and counted at the end", () => {
  const cue = "WARN cue at 3 s: walk stays on the spot";
  const other = "WARN cue at 9 s: idle covers 2.00 m";
  const { live, summary } = run([cue, other, cue, cue]);
  expect(live).toEqual([cue, other]);
  expect(summary).toEqual(["WARN said 3 times, printed once above: cue at 3 s: walk stays on the spot"]);
});

test("driver info logs of programs that linked count as one warning", () => {
  const info = (line) =>
    `WARN [console.warn] THREE.WebGLProgram: Program Info Log: C:\\fakepath(${line}): warning X3595: gradient instruction used in a loop`;
  const { live, summary } = run([info(10), info(20), info(30)]);
  expect(live).toEqual([info(10)]);
  expect(summary).toEqual([
    "WARN 3 shader driver info logs (those programs still linked), only the first printed above",
  ]);
});

test("lines that are not warnings are all printed", () => {
  const { live, summary } = run(["chunk 1 done", "chunk 1 done"]);
  expect(live).toEqual(["chunk 1 done", "chunk 1 done"]);
  expect(summary).toEqual([]);
});
