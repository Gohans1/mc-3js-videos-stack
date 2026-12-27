import { expect, test } from "bun:test";

import { kept, LIMITS, verdicts } from "./limits";
import { metricDef } from "./metrics";
import { summarize } from "./stats";

test("a budget that was missed or never measured is not kept", () => {
  const rows = verdicts([
    { summary: { "load.warm.screenMs": summarize([290, 310, 280]), "input.search.resultMs": summarize([120]) } },
    { summary: { "input.playSound.webglContexts": summarize([0, 0]) } },
  ]);
  const of = (metric: string) => rows.find((row) => row.metric === metric)!;
  expect(kept(of("load.warm.screenMs"))).toBe(true);
  expect(kept(of("input.search.resultMs"))).toBe(false);
  expect(kept(of("input.playSound.webglContexts"))).toBe(true);
  const missing = rows.filter((row) => row.median === null);
  expect(missing.some((row) => /heardMs/.test(row.metric))).toBe(true);
  expect(missing.some(kept)).toBe(false);
});

test("every limited number is one the benchmark defines", () => {
  const names = ["load.warm.screenMs", "load.warm.longestTaskMs", "screen.launch.usableMs", "screen.input.playSound.heardMs", "screen.mem.afterSound.processes", "screen.idle.cpuMsPerS", "idle.default.cpuMsPerS",
    "input.search.resultMs", "input.search.feedbackMs", "input.search.longestTaskMs", "input.playSound.heardMs", "input.playSound.webglContexts", "input.leaveStage.webglContextsLeft"];
  for (const { metric } of LIMITS) {
    const name = names.find((n) => metric.test(n));
    expect(name).toBeDefined();
    expect(metricDef(name!).better).toBe("lower");
  }
});
