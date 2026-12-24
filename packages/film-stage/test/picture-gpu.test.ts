import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";

import { VELOCITY_EFFECTS } from "../src/velocity-meta";
import { openPage } from "./gpu";
import { decodeRgb } from "./pixels";

let page: Awaited<ReturnType<typeof openPage>>;
beforeAll(async () => {
  page = await openPage(join(import.meta.dir, "gpu/picture-page.ts"));
}, 60_000);
afterAll(() => page?.close());

type Shot = { passed: boolean; rgb: string };

test("makeVelocity costs nothing when idle, smears along the camera's move, and treats every beat the same way twice", async () => {
  const r = await page.run<
    Record<"plain" | "idle" | "smear" | "unknown" | "afterRelease" | "wanted" | "patched", Shot> & {
      beats: Record<string, { rgb: string; again: string }>;
      held: number[];
      working: number;
    }
  >("velocity()");
  expect(r.idle).toEqual(r.plain);
  expect(r.idle.passed).toBe(false);
  expect(r.smear.passed).toBe(true);
  const besideStripe = (rgb: string) => decodeRgb(rgb).meanLuma(182, 80, 186, 100);
  expect(besideStripe(r.plain.rgb)).toBeLessThan(30);
  expect(besideStripe(r.smear.rgb)).toBeGreaterThan(besideStripe(r.plain.rgb) + 15);

  expect(Object.keys(r.beats)).toEqual([...VELOCITY_EFFECTS]);
  for (const { rgb, again } of Object.values(r.beats)) {
    expect(rgb).not.toBe(r.plain.rgb);
    expect(again).toBe(rgb);
    expect(decodeRgb(rgb).meanLuma(0, 0, 320, 180)).toBeGreaterThan(5);
  }
  const [start, resting, released] = r.held;
  expect(resting).toBe(start!);
  expect(r.working).toBeGreaterThan(released!);
  expect(r.unknown).toEqual(r.plain);
  expect(r.afterRelease.rgb).toBe(r.beats[VELOCITY_EFFECTS[0]!]!.rgb);
  expect(r.patched.rgb).toBe(r.wanted.rgb);
}, 60_000);

test("contact shade lands under the thing that casts it, skips glass, and leaves the scene as it was", async () => {
  const r = await page.run<{
    shaded: string;
    clean: string;
    spotted: string;
    kept: Record<string, unknown>;
  }>("contactShade()");
  expect(r.kept).toEqual({ target: true, override: true, visible: true, films: 1 });
  const leftTop = [55, 30, 85, 60] as const;
  const rightBottom = [235, 120, 265, 150] as const;
  const rightTop = [235, 30, 265, 60] as const;
  expect(decodeRgb(r.clean).meanLuma(0, 0, 320, 180)).toBeGreaterThan(250);
  const shaded = decodeRgb(r.shaded);
  expect(shaded.meanLuma(...leftTop)).toBeLessThan(150);
  expect(shaded.meanLuma(...rightBottom)).toBeGreaterThan(245);
  expect(shaded.meanLuma(...rightTop)).toBeGreaterThan(245);
  const spotted = decodeRgb(r.spotted);
  expect(spotted.meanLuma(...rightTop)).toBeLessThan(150);
  expect(spotted.meanLuma(...leftTop)).toBeGreaterThan(250);
}, 60_000);

test("photo and soft snapshots come out upright, unmirrored and in their own size, and restore the renderer", async () => {
  const r = await page.run<{ photo: string; soft: string; kept: Record<string, unknown> }>(
    "snapshots()",
  );
  expect(r.kept).toEqual({
    seen: true,
    held: [1, 0],
    target: true,
    shadows: true,
    srgb: true,
    size: [
      [120, 80],
      [120, 80],
    ],
  });
  for (const rgb of [r.photo, r.soft]) {
    const { meanRgb } = decodeRgb(rgb);
    const [topR, , topB] = meanRgb(150, 55, 170, 65);
    const [lowR, , lowB] = meanRgb(150, 115, 170, 125);
    expect(topR).toBeGreaterThan(topB + 120);
    expect(lowB).toBeGreaterThan(lowR + 120);
    const [rightR, rightG] = meanRgb(228, 85, 236, 95);
    expect(rightG).toBeGreaterThan(rightR + 120);
    expect(meanRgb(90, 85, 94, 95)[1]).toBeLessThan(40);
  }
}, 60_000);

test("renderCheckViews photographs a model from six sides, frees its GPU device and leaves shared models alone", async () => {
  const r = await page.run<{
    good: {
      views: { label: string; jpegBase64: string }[];
      runtimeSize: number[];
      runtimeErrors: string[];
    };
    bad: { views: unknown[]; runtimeErrors: string[] };
    lost: string[];
    loadersFreed: number;
    sharedFreed: number;
    consoleKept: boolean;
    loaderCleared: boolean;
  }>("checkViews()");
  expect(r.good.runtimeErrors).toEqual([]);
  expect(r.good.views.map(({ label }) => label)).toEqual([
    "FRONT",
    "RIGHT",
    "BACK",
    "LEFT",
    "TOP 3/4",
    "SCALE vs 1.8m",
  ]);
  expect(r.good.runtimeSize).toEqual([1, 2, 0.5]);
  for (const { jpegBase64 } of r.good.views)
    expect(Buffer.from(jpegBase64, "base64").length).toBeGreaterThan(8000);
  expect(new Set(r.good.views.map(({ jpegBase64 }) => jpegBase64)).size).toBe(6);
  expect(r.bad.views).toEqual([]);
  expect(r.bad.runtimeErrors.length).toBeGreaterThan(0);
  expect(r.lost).toEqual(["destroyed", "destroyed"]);
  expect(r).toMatchObject({
    loadersFreed: 2,
    sharedFreed: 0,
    consoleKept: true,
    loaderCleared: true,
  });
}, 90_000);
