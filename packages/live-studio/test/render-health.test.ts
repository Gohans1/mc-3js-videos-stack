import { expect, test } from "bun:test";

import { createQuietClock, evaluateWatchdogTick, reportLoads } from "../src/render-health.mjs";

test("phase reports while the scene builds restart the quiet clock and keep the longer limit", () => {
  let t = 0;
  const clock = createQuietClock(() => t);
  const breach = () =>
    evaluateWatchdogTick({
      nowMs: t,
      finalPopsPending: false,
      finalPopsDeadline: 0,
      finalPopsBudgetMs: 0,
      orderPending: false,
      orderDeadline: 0,
      lastAlive: clock.lastAlive,
      quietSince: clock.since,
    });

  t = 200_000;
  clock.phase();
  t += 290_000;
  expect(breach()).toBeNull();

  clock.frame();
  t += 241_000;
  expect(breach()?.label).toBe("4 minutes");

  clock.phase();
  t += 239_000;
  expect(breach()).toBeNull();
});

test("files loading during the build are reported, the page's own posts and repeats are not", () => {
  let arrive: (names: string[]) => void = () => {};
  class Loads {
    constructor(onList: (list: { getEntries: () => { name: string }[] }) => void) {
      arrive = (names) => onList({ getEntries: () => names.map((name) => ({ name })) });
    }
    observe() {}
    disconnect() {}
  }
  const told: string[] = [];
  reportLoads((text: string) => told.push(text), Loads);

  arrive(["http://host/assets/a.glb", "http://host/assets/b.hdr"]);
  arrive(["http://host/phase", "http://host/log", "http://host/alive"]);
  arrive(["http://host/assets/a.glb"]);
  arrive(["http://host/assets/c.jpg"]);

  expect(told).toEqual(["building the scene: 2 files loaded", "building the scene: 3 files loaded"]);
});
