import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/contact-shadow-mask-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("transparencyAware keeps AO and contact shadow off smoke but not off solid ground", async () => {
  expect(await page.run<number>("darkened(false)")).toBeGreaterThan(20);
  expect(await page.run<number>("darkened(true)")).toBeLessThan(5);
}, 60_000);
