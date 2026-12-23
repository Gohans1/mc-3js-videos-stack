import assert from "node:assert/strict";
import { test } from "node:test";

import { finalReady } from "../src/final-ready.mjs";

const run = { samples: 8, res: 1440 };
const chunk = (more) => ({ samples: 8, res: 1440, old: false, ...more });

test("chunks drawn as this run draws them leave nothing to redraw", () => {
  assert.deepEqual(finalReady([chunk(), chunk()], run).redo, []);
});

test("when the chunks are mostly finer than this run, the coarser one is redrawn at their setting", () => {
  const fine = chunk({ samples: 16, res: 2160 });
  const ready = finalReady([fine, fine, fine, chunk()], run);
  assert.deepEqual([ready.samples, ready.res, ready.redo], [16, 2160, [3]]);
});

test("a run asked to be finer than the rest has the rest redrawn", () => {
  const ready = finalReady([chunk(), chunk(), chunk({ samples: 16 })], { ...run, samples: 16 });
  assert.deepEqual([ready.samples, ready.redo], [16, [0, 1]]);
});

test("a lone finer chunk among chunks like this run is the one redrawn", () => {
  const ready = finalReady([chunk(), chunk({ samples: 16 }), chunk()], run);
  assert.deepEqual([ready.samples, ready.redo], [8, [1]]);
});

test("a chunk of another size is named for its size, not as drawn before a change", () => {
  const ready = finalReady(
    [chunk({ res: 1080, old: true }), chunk({ old: true }), chunk({ old: true, misplaced: true }), chunk()],
    run,
  );
  assert.deepEqual([ready.resized, ready.stale, ready.redo], [[0], [1], [0, 1, 2]]);
});

test("a chunk with no record of how it was drawn is redrawn", () => {
  assert.deepEqual(finalReady([chunk(), chunk({ samples: undefined })], run).redo, [1]);
});
