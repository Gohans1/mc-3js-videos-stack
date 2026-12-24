import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { openPage } from "./gpu";
import { decodeRgb } from "./pixels";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/optics-page.ts"));
}, 60_000);
afterAll(() => page?.close());

function apart(one: string, other: string): number {
  const [a, b] = [one, other].map((rgb) => decodeRgb(rgb).px);
  return a!.reduce((sum, value, i) => sum + Math.abs(value - b![i]!), 0) / a!.length;
}

test("NaN and infinite light never leaves its own surface, bloom included", async () => {
  const picture = decodeRgb(await page.run<string>("brokenLight()"));
  expect(picture.meanLuma(131, 51, 194, 129)).toBeGreaterThan(35);
  expect(picture.meanLuma(206, 56, 281, 124)).toBeGreaterThan(60);
}, 40_000);

test("the four AgX looks are different pictures, and golden is the warmest", async () => {
  const looks = await page.run<Record<string, string>>("agxLooks()");
  const all = Object.values(looks);
  expect(all).toHaveLength(4);
  for (const rgb of all) expect(decodeRgb(rgb).meanLuma(20, 20, 300, 160)).toBeGreaterThan(25);
  all.forEach((one, i) => {
    for (const other of all.slice(i + 1)) expect(apart(one, other)).toBeGreaterThan(1);
  });
  const warmth = (rgb: string) => {
    const [r, , b] = decodeRgb(rgb).meanRgb(50, 34, 270, 146);
    return r - b;
  };
  expect(warmth(looks.golden!)).toBeGreaterThan(warmth(looks.base!) + 8);
}, 60_000);

test("every optical effect changes the picture, moves only if it should, and repeats a second exactly", async () => {
  const pairs = await page.run<Record<string, string[]>>("optics()");
  const least: Record<string, [change: number, moves: boolean]> = {
    halation: [1, false],
    contactShadow: [0.3, false],
    lensFlare: [0.8, false],
    anamorphicStreak: [0.8, false],
    sharpen: [0.5, false],
    heatHaze: [2, true],
    rainGlass: [2, true],
    skinSSS: [0.35, false],
    volumetricFog: [3, true],
  };
  expect(Object.keys(pairs).toSorted()).toEqual(Object.keys(least).toSorted());
  for (const [name, [change, moves]] of Object.entries(least)) {
    const [off, on, later, back] = pairs[name]!;
    expect(apart(off!, on!), name).toBeGreaterThan(change);
    expect(back, name).toBe(on!);
    if (moves) expect(apart(on!, later!), name).toBeGreaterThan(0.25);
  }
}, 120_000);

test("film grain and gate weave step at 24 fps; lens, print, table and bokeh effects all show", async () => {
  const r = await page.run<{
    base: string;
    film: string[];
    bent: string;
    jpeg: string[];
    halftone: string[];
    warmed: string;
    bokeh: string[];
  }>("finish()");
  const [first, sameFrame, later, again] = r.film;
  expect(apart(r.base, first!)).toBeGreaterThan(2);
  expect(sameFrame).toBe(first!);
  expect(apart(first!, later!)).toBeGreaterThan(1.5);
  expect(again).toBe(first!);
  expect(apart(r.base, r.bent)).toBeGreaterThan(4);
  for (const [shots, least] of [
    [r.jpeg, 2.5],
    [r.halftone, 6],
  ] as const) {
    expect(apart(r.base, shots[0]!)).toBeGreaterThan(least);
    expect(shots[1]).toBe(shots[0]!);
  }
  expect(apart(r.jpeg[0]!, r.halftone[0]!)).toBeGreaterThan(6);
  expect(apart(r.base, r.warmed)).toBeGreaterThan(4);
  expect(decodeRgb(r.warmed).meanLuma(20, 20, 300, 160)).toBeGreaterThan(20);
  const [plain, closed, open] = r.bokeh;
  expect(closed).toBe(plain!);
  expect(apart(plain!, open!)).toBeGreaterThan(1.2);
}, 90_000);

test("the vignette follows the lens of the camera that draws, and grain depends on time alone", async () => {
  const r = await page.run<{
    shaded: string;
    long: string;
    flat: string;
    grain: string[];
    fov: number[];
  }>("lensFinish()");
  const corner = (rgb: string) => decodeRgb(rgb).meanLuma(4, 4, 32, 32);
  const middle = (rgb: string) => decodeRgb(rgb).meanLuma(130, 62, 190, 118);
  expect(r.fov).toEqual([80, 20]);
  expect(corner(r.shaded)).toBeLessThan(middle(r.shaded) - 25);
  expect(corner(r.flat)).toBeGreaterThan(corner(r.shaded) + 20);
  expect(corner(r.long)).toBeGreaterThan(corner(r.shaded) + 15);
  const [early, late, back] = r.grain;
  expect(apart(early!, late!)).toBeGreaterThan(1);
  expect(back).toBe(early!);
}, 40_000);

test("every debug view is a picture of its own, and raw ones ignore AO, glow and lens effects", async () => {
  const [full, bare] = await page.run<Record<string, string>[]>("rawViews()");
  const { back, ...views } = full!;
  const all = Object.values(views);
  expect(all).toHaveLength(6);
  all.forEach((one, i) => {
    for (const other of all.slice(i + 1)) expect(apart(one, other)).toBeGreaterThan(4);
  });
  for (const mode of ["normals", "albedo", "roughness"]) expect(full![mode]).toBe(bare![mode]!);
  expect(back).toBe(views.off!);
}, 60_000);
