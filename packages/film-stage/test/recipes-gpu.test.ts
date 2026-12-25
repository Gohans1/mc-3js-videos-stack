import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";
import { decodeRgb } from "./pixels";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/recipes-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("the guide's custom material moves, tints and samples from its uniforms without a new compile", async () => {
  const r = await page.run<
    Record<"first" | "moved" | "tinted" | "back", string> & { compiled: number }
  >("flag()");
  expect(r.compiled).toBe(0);
  expect(r.back).toBe(r.first);
  expect(r.moved).not.toBe(r.first);
  const middle = (rgb: string) => decodeRgb(rgb).meanRgb(150, 85, 170, 95);
  const [red, green, blue] = middle(r.moved);
  expect(red / green).toBeCloseTo(2, 1);
  expect(green / blue).toBeCloseTo(2, 1);
  const [noRed, sameGreen] = middle(r.tinted);
  expect(noRed).toBe(0);
  expect(sameGreen).toBeCloseTo(green, 5);
}, 60_000);

test("the guide's particles are round and take a place, a size and a colour each", async () => {
  const { at, box } = decodeRgb(await page.run<string>("sparks()"));
  const lit = (channel: number) =>
    box(0, 0, 320, 180).filter((pixel) => pixel[channel]! > 128).length;
  [0.2, 0.4, 0.8].forEach((size, channel) => {
    const [x, disc] = [160 + (channel - 1) * 90, Math.PI * (size * 45) ** 2];
    expect(at(x, 90)[channel]).toBe(255);
    expect(lit(channel) / disc).toBeGreaterThan(0.9);
    expect(lit(channel) / disc).toBeLessThan(1.1);
  });
}, 60_000);
