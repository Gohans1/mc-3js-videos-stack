import { expect, test } from "bun:test";

import { checkWatchdogQuiet, createQuietClock, reportLoads } from "../src/render-health.mjs";

test("phase reports while the scene builds restart the quiet clock and keep the longer limit", () => {
  let t = 0;
  const clock = createQuietClock(() => t);
  const breach = () => checkWatchdogQuiet({ lastAlive: clock.lastAlive, quietMs: t - clock.since });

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

test("files loading during the build are reported, the report's own request is not", () => {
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
  arrive(["http://host/phase"]);
  arrive(["http://host/assets/c.jpg"]);

  expect(told).toEqual(["building the scene: 2 files loaded", "building the scene: 3 files loaded"]);
});
