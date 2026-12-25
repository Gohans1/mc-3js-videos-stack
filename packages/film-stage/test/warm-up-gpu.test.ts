import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/warm-up-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("warm-up compiles what the plan names, leaves only shadows to the draw, and changes no pixel", async () => {
  const r = await page.run<Record<string, any>>("compare(6)");
  expect(r.report.ahead + r.report.late).toBe(r.coldPrograms);
  expect(r.report.ahead).toBeGreaterThanOrEqual(7);
  expect(r.report.late).toBeLessThanOrEqual(2);
  const [ready, all] = r.progress.at(-1);
  expect(ready).toBe(all);
  expect(ready).toBeGreaterThanOrEqual(8);
  expect(r.afterwards).toBe(0);
  expect(r.again).toEqual({ ahead: 0, late: 0 });
  expect(r.differs).toBe(0);
}, 60_000);

test("work that draw does only once is really done during warm-up, compute included", async () => {
  const r = await page.run<Record<string, any>>("onceOnly()");
  expect(r.runs).toBe(1);
  expect(r.report.ahead).toBeGreaterThan(0);
  expect(r.report.late).toBe(0);
  expect(r.warmed).toEqual([255, 102, 102, 255]);
  expect(r.next).toEqual(r.warmed);
}, 60_000);

test("a broken material makes warmUp throw before anything is drawn", async () => {
  const r = await page.run<{ warm: string; runs: number }>("broken()");
  expect(r.warm).toStartWith("WebGpuError: ");
  expect(r.warm).toContain("notThere");
  expect(r.runs).toBe(0);
}, 60_000);

test("a scene with an override material is refused, because three.js would compile the wrong shader", async () => {
  expect(await page.run<string>("overridden()")).toContain("override material");
}, 60_000);
