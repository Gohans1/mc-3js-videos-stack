import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/smaa-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("our SMAA is the one worked out on the CPU, and three's SMAANode never knows better", async () => {
  const r = await page.run<Record<string, number>>("sameAsThree()");
  expect(r.bright).toBeGreaterThan(2);
  expect(r.smoothed).toBeGreaterThan(1000);
  expect(r).toMatchObject({ wrong: 0, onlyThreeRight: 0 });
  expect(r.alike! / r.smoothed!).toBeGreaterThan(0.98);
}, 120_000);
