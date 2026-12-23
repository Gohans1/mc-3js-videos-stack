import { describe, expect, setSystemTime, test } from "bun:test";

import { createSpent } from "../src/render-spent.mjs";

describe("the closing line of a render says where its time went", () => {
  test("adds up what each attempt reports, keeps the queue apart and leaves out what did not happen", () => {
    const spent = createSpent();
    spent.add({ queued: 493_000, build: 2_300, open: 3_000, scene: 16_200 });
    spent.add({ open: 100, firstFrame: 11_100 });
    spent.add({ frames: 3, draw: 1_200, stream: 0 });
    expect(spent.line()).toBe(
      "time: queued 8m13s; work: build 2.3s, open page 3.1s, scene 16.2s, first frame 11.1s, 3 more frames 1.2s",
    );
  });

  test("gives the time no part claims its own word, so the parts add up to the whole run", () => {
    const spent = createSpent();
    spent.add({ queued: 60_000, build: 2_000, firstFrame: 1_000, stream: 29_500 });
    expect(spent.line({ total: 100_000 })).toBe(
      "time: queued 60s; work: build 2.0s, first frame 1.0s, frames + encode 29.5s, other 7.5s",
    );
  });

  test("counts a piece still running when the line is written, so a wait that failed is not 'other'", () => {
    const spent = createSpent();
    setSystemTime(new Date(1_000));
    spent.start("queued");
    const built = spent.start("build");
    setSystemTime(new Date(3_000));
    built();
    setSystemTime(new Date(61_000));
    expect(spent.line({ total: 62_000 })).toBe("time: queued 60s; work: build 2.0s");
    setSystemTime();
  });

  test("points a lone still at batching only when opening the film was the expensive part", () => {
    const slow = createSpent();
    slow.add({ open: 3_000, scene: 16_000, firstFrame: 900 });
    expect(slow.line({ loneStill: true })).toContain("--at 1,2,3");
    const quick = createSpent();
    quick.add({ open: 800, scene: 900, firstFrame: 200 });
    expect(quick.line({ loneStill: true })).not.toContain("--at 1,2,3");
  });
});
