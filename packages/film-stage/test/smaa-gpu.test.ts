import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/smaa-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("our SMAA draws the picture of three's SMAANode once that node has its tables", async () => {
  const r = await page.run<{
    pixels: number;
    worst: number;
    draws: number;
    smoothed: { ours: number; three: number };
    bright: number;
  }>("sameAsThree()");
  expect(r.smoothed.ours).toBeGreaterThan(1000);
  expect(r.smoothed.three).toBeGreaterThan(1000);
  expect(r.bright).toBeGreaterThan(2);
  expect(r).toMatchObject({ pixels: 0 });
  expect(r.worst).toBeLessThanOrEqual(0.002);
}, 120_000);
