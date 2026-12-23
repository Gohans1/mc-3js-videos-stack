import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/link-ahead-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("the pipeline links what a frame draws before it waits for one, and only that", async () => {
  const r = await page.run<
    Record<"first" | "same" | "relit" | "shown" | "settled" | "unmuted" | "swapped", string[]>
  >("renderThroughChanges()");
  const linkedTogether = ["link link-ahead-a", "link link-ahead-b", "wait link-ahead-a", "wait link-ahead-b"];

  expect(r.first).toEqual(linkedTogether);
  expect(r.same).toEqual([]);
  expect(r.relit).toEqual(linkedTogether);
  expect(r.shown).toEqual(["link link-ahead-later", "wait link-ahead-later"]);
  expect(r.settled).toEqual([]);
  expect(r.unmuted).toEqual(["link link-ahead-muted", "wait link-ahead-muted"]);
  expect(r.swapped).toEqual([
    "link link-ahead-swapped-a",
    "link link-ahead-swapped-b",
    "wait link-ahead-swapped-a",
    "wait link-ahead-swapped-b",
  ]);
}, 60_000);
