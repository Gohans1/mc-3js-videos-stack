import { expect, test } from "bun:test";

import { checkWatchdogQuiet, createQuietClock } from "../src/render-health.mjs";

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
