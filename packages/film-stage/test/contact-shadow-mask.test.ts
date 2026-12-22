import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/contact-shadow-mask-page.ts"));
}, 60_000);
afterAll(() => page?.close());

const darkened = (stage: object, fromColumn = 0) =>
  page.run<number>(`darkened(${JSON.stringify(stage)}, ${fromColumn})`);

test("transparencyAware keeps AO and contact shadow off smoke", async () => {
  expect(await darkened({ ao: { transparencyAware: false }, smoke: "across" })).toBeGreaterThan(20);
  expect(await darkened({ ao: { transparencyAware: true }, smoke: "across" })).toBeLessThan(5);
  expect(await darkened({ ao: { transparencyAware: true }, decal: true })).toBeLessThan(5);
}, 120_000);

test("an effect asks only for itself: decals and the ground beside it keep their shade", async () => {
  const decal = await darkened({ decal: true });
  expect(decal).toBeGreaterThan(20);
  expect(await darkened({ decal: true, fx: "shown" })).toBeGreaterThan(decal * 0.9);
  expect(await darkened({ decal: true, fx: "hidden" })).toBeGreaterThan(decal * 0.9);
  expect(await darkened({ smoke: "across" })).toBeLessThan(5);
  const open = await darkened({}, 165);
  expect(open).toBeGreaterThan(10);
  expect(await darkened({ smoke: "left" }, 165)).toBeGreaterThan(open * 0.9);
}, 120_000);
