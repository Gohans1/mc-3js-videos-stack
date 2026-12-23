import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/programs-page.ts"));
}, 60_000);
afterAll(() => page?.close());

const order = (events: string[]) => events.map((e) => e.split(" ")[0]);
const together = ["link", "link", "wait", "wait"];

test("an environment probe starts every link before it waits for one, and says how far it is", async () => {
  const r = await page.run<{ events: string[]; waits: string[]; calls: Record<string, number> }>("probe()");
  expect(order(r.events)).toEqual(together);
  expect(r.waits).toEqual(["1/2", "2/2"]);
  expect(r.calls["probe-sky-0"]).toBe(1);
}, 60_000);

test("a bounce bake starts every link before it waits for one", async () => {
  expect(order(await page.run<string[]>("bounce()"))).toEqual(together);
}, 60_000);

test("cascaded shadows keep the area lights in one loop, which Microsoft's compiler builds 7-10 times faster than one copy per light", async () => {
  const r = await page.run<{ calls: Record<string, number> }>("cascades()");
  expect(r.calls["probe-csm-0"]).toBe(1);
}, 60_000);
