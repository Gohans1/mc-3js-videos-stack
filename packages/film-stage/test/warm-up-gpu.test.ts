import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/warm-up-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("warm-up starts every shader together, counts them, and leaves nothing to compile for the first frame", async () => {
  const r = await page.run<Record<string, any>>("compare(6)");
  expect(r.coldStarts.async).toBe(0);
  expect(r.warmStarts).toMatchObject({ sync: 0, async: r.coldStarts.sync });
  expect(r.allStartedFirst).toBe(true);
  expect(r.progress).toHaveLength(r.total);
  expect(r.progress.at(-1)).toBe(`${r.total}/${r.total}`);
  expect(r.afterwards).toBe(0);
  expect(r.again).toBe(0);
  expect(r.differs).toBe(0);
}, 60_000);

test("work that draw does only once is really done during warm-up, compute included", async () => {
  const r = await page.run<Record<string, any>>("onceOnly()");
  expect(r.runs).toBe(1);
  expect(r.started).toMatchObject({ sync: 0, computeSync: 0, computeAsync: 1 });
  expect(r.total).toBe(r.started.async + r.started.computeAsync);
  expect(r.warmed).toEqual([255, 102, 102, 255]);
  expect(r.next).toEqual(r.warmed);
}, 60_000);

test("a broken material makes warmUp throw, and a draw before it ends is refused", async () => {
  const r = await page.run<Record<"early" | "warm", string>>("broken()");
  expect(r.early).toContain("warmUp is still compiling");
  expect(r.warm).toStartWith("WebGpuError: ");
  expect(r.warm).toContain("notThere");
}, 60_000);
