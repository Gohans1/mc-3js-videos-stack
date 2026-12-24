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
  expect(r.warmStarts).toEqual({ sync: 0, async: r.coldStarts.sync });
  expect(r.allStartedFirst).toBe(true);
  expect(r.progress).toHaveLength(r.total);
  expect(r.progress.at(-1)).toBe(`${r.total}/${r.total}`);
  expect(r.afterwards).toBe(0);
  expect(r.again).toBe(0);
  expect(r.differs).toBe(0);
}, 60_000);
