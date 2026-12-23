import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/programs-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("cascaded shadows keep the area lights in one loop, which Microsoft's compiler builds 7-10 times faster than one copy per light", async () => {
  const r = await page.run<{ calls: Record<string, number> }>("cascades()");
  expect(r.calls["probe-csm-0"]).toBe(1);
}, 60_000);
