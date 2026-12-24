import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";
import { decodeRgb } from "./pixels";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/lookdev-stack-page.ts"));
}, 60_000);
afterAll(() => page?.close());

test("sky, water, particles, lights and post draw together, twice the same, and leave nothing behind", async () => {
  const r = await page.run<{ rgb: string; again: string; lit: boolean; left: number }>(
    "everything()",
  );
  expect(r.lit).toBe(true);
  expect(r.again).toBe(r.rgb);
  const { meanLuma } = decodeRgb(r.rgb);
  expect(meanLuma(40, 8, 280, 45)).toBeGreaterThan(35);
  expect(meanLuma(110, 60, 210, 130)).toBeGreaterThan(25);
  expect(r.left).toBeLessThanOrEqual(2);
}, 90_000);

test("sky, studio and room environments light polished metal and stay out of a black background", async () => {
  const lit = await page.run<Record<string, string>>("environments()");
  expect(Object.keys(lit)).toEqual(["sky", "studio", "room"]);
  for (const rgb of Object.values(lit)) {
    const { meanLuma } = decodeRgb(rgb);
    expect(meanLuma(125, 55, 195, 125)).toBeGreaterThan(25);
    expect(meanLuma(4, 4, 24, 24)).toBe(0);
  }
}, 60_000);

test("a clipping plane cuts the x-ray material on still and skinned meshes", async () => {
  const shots = await page.run<Record<string, string>>("clippedXray()");
  expect(Object.keys(shots)).toEqual(["sphere", "skinned"]);
  for (const rgb of Object.values(shots)) {
    const { meanLuma } = decodeRgb(rgb);
    expect(meanLuma(115, 20, 205, 60)).toBeLessThan(5);
    expect(meanLuma(115, 100, 205, 145)).toBeGreaterThan(18);
  }
}, 60_000);

test("closing one lookdev gives the KTX2 loader back to the one still open", async () => {
  expect(await page.run<boolean[]>("twoLookdevs()")).toEqual([true, true, true]);
}, 60_000);
