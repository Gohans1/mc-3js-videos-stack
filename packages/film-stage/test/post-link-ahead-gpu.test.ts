import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/link-ahead-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("the pipeline links every material's program before it waits for one, again after a light appears", async () => {
  const r = await page.run<{ first: string[]; same: string[]; relit: string[] }>("renderThenAddLight()");
  const linkedTogether = ["link link-ahead-a", "link link-ahead-b", "wait link-ahead-a", "wait link-ahead-b"];

  expect(r.first).toEqual(linkedTogether);
  expect(r.same).toEqual([]);
  expect(r.relit).toEqual(linkedTogether);
}, 60_000);
